"""接入未配置导致的同步失败不计入网关调用统计。"""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from app.db.session import SessionLocal
from app.main import app
from app.modules.costs.models import CostLedger
from app.modules.opportunities.models import SourceSyncRun
from tests.support import cleanup_tenants, login, seed_tenant_user


@pytest.mark.integration
async def test_config_missing_calls_excluded_from_gateway_stats() -> None:
    tenant_id, _, email = await seed_tenant_user("data-ops-config")
    try:
        async with SessionLocal() as session:
            # 1) 未配置导致的失败：error_code=config_missing，台账 status=unavailable
            config_run = SourceSyncRun(
                tenant_id=tenant_id,
                source="keeprisk:E_007_1271",
                pcode="E_007_1271",
                query_json={},
                status="failed",
                source_status="unavailable",
                error_code="config_missing",
                error_message="尚未配置 KeepRisk 接入：缺少 API 地址，请联系管理员",
            )
            session.add(config_run)
            await session.flush()
            session.add(
                CostLedger(
                    tenant_id=tenant_id,
                    pcode="E_007_1271",
                    operation="opportunity.list",
                    status="unavailable",
                    charged=False,
                    rows=0,
                    resource_type="source_sync_run",
                    resource_id=str(config_run.id),
                )
            )
            # 2) 正常网关调用：应计入统计
            ok_run = SourceSyncRun(
                tenant_id=tenant_id,
                source="keeprisk:E_007_1271",
                pcode="E_007_1271",
                query_json={},
                status="succeeded",
                source_status="ok",
                rows_fetched=1,
                rows_upserted=1,
                created_at=datetime.now(UTC),
            )
            session.add(ok_run)
            await session.flush()
            session.add(
                CostLedger(
                    tenant_id=tenant_id,
                    pcode="E_007_1271",
                    operation="opportunity.list",
                    status="ok",
                    order_no=f"order-{uuid4().hex[:8]}",
                    charged=True,
                    rows=1,
                    resource_type="source_sync_run",
                    resource_id=str(ok_run.id),
                )
            )
            # 3) 只有未配置记录的来源：成功率没有分母，界面应显示「—」而不是 0%。
            config_only_run = SourceSyncRun(
                tenant_id=tenant_id,
                source="keeprisk:E_007_1272",
                pcode="E_007_1272",
                query_json={},
                status="failed",
                source_status="unavailable",
                error_code="config_missing",
                error_message="尚未配置 KeepRisk 接入：缺少 App Code，请联系管理员",
            )
            session.add(config_only_run)
            await session.flush()
            session.add(
                CostLedger(
                    tenant_id=tenant_id,
                    pcode="E_007_1272",
                    operation="opportunity.list",
                    status="unavailable",
                    charged=False,
                    rows=0,
                    resource_type="source_sync_run",
                    resource_id=str(config_only_run.id),
                )
            )
            await session.commit()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            ops = await client.get("/api/v1/analytics/data-ops?days=30", headers=headers)
            assert ops.status_code == 200, ops.text
            costs = ops.json()["costs"]
            assert costs["total_calls"] == 1
            assert costs["charged_calls"] == 1
            assert costs["failed_calls"] == 0
            assert costs["config_missing_calls"] == 2
            assert [item["pcode"] for item in costs["by_pcode"]] == ["E_007_1271"]
            assert costs["by_pcode"][0]["calls"] == 1
            # 最近调用只列真正打到网关的记录
            assert len(costs["recent"]) == 1
            assert costs["recent"][0]["status"] == "ok"
            source = ops.json()["sources"][0]
            assert source["runs"] == 2
            assert source["succeeded"] == 1
            assert source["failed"] == 0
            assert source["not_started"] == 1
            assert source["attempted"] == 1
            assert source["success_rate"] == 100.0
            assert source["last_failed_error"] is None
            assert source["last_not_started_error"] == (
                "尚未配置 KeepRisk 接入：缺少 API 地址，请联系管理员"
            )
            config_only = next(
                item for item in ops.json()["sources"] if item["pcode"] == "E_007_1272"
            )
            assert config_only["runs"] == 1
            assert config_only["succeeded"] == 0
            assert config_only["failed"] == 0
            assert config_only["not_started"] == 1
            assert config_only["attempted"] == 0
            assert config_only["success_rate"] == 0.0
            assert config_only["last_failed_error"] is None
    finally:
        await cleanup_tenants([tenant_id])
