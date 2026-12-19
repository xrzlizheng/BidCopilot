"""网关记账幂等：同步服务提前记账后，路由层再记同一次调用不能产生第二行。"""

import pytest
from sqlalchemy import func, select

from app.db.session import SessionLocal
from app.modules.costs.models import CostLedger
from app.modules.costs.service import record_gateway_call
from tests.support import cleanup_tenants, seed_tenant_user


async def _ledger_count(tenant_id) -> int:
    async with SessionLocal() as session:
        return (
            await session.execute(
                select(func.count())
                .select_from(CostLedger)
                .where(CostLedger.tenant_id == tenant_id)
            )
        ).scalar_one()


@pytest.mark.integration
async def test_record_gateway_call_is_idempotent_by_order_no() -> None:
    tenant_id, _user_id, _ = await seed_tenant_user("cost-idempotent")
    try:
        async with SessionLocal() as session:
            first = await record_gateway_call(
                session,
                tenant_id=tenant_id,
                pcode="E_007_1271",
                operation="opportunity.list",
                status="ok",
                order_no="ORDER-DUP-1",
                charged=True,
                rows=20,
            )
            second = await record_gateway_call(
                session,
                tenant_id=tenant_id,
                pcode="E_007_1271",
                operation="opportunity.list",
                status="ok",
                order_no="ORDER-DUP-1",
                charged=True,
                rows=20,
            )
        assert first.id == second.id
        assert await _ledger_count(tenant_id) == 1
    finally:
        await cleanup_tenants([tenant_id])


@pytest.mark.integration
async def test_record_gateway_call_dedupes_by_resource_without_order_no() -> None:
    """失败调用没有订单号：唯一索引不生效，改按 sync run 去重。"""
    tenant_id, _user_id, _ = await seed_tenant_user("cost-idempotent-res")
    try:
        async with SessionLocal() as session:
            first = await record_gateway_call(
                session,
                tenant_id=tenant_id,
                pcode="E_007_1271",
                operation="opportunity.list",
                status="unavailable",
                order_no=None,
                charged=False,
                rows=0,
                resource_type="source_sync_run",
                resource_id="run-abc",
            )
            second = await record_gateway_call(
                session,
                tenant_id=tenant_id,
                pcode="E_007_1271",
                operation="opportunity.list",
                status="unavailable",
                order_no=None,
                charged=False,
                rows=0,
                resource_type="source_sync_run",
                resource_id="run-abc",
            )
        assert first.id == second.id
        assert await _ledger_count(tenant_id) == 1
    finally:
        await cleanup_tenants([tenant_id])
