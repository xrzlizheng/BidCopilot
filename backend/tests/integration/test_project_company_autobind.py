"""从商机立项时的投标企业默认绑定。"""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from app.db.session import SessionLocal
from app.main import app
from app.modules.assets.models import Company
from app.modules.opportunities.models import Opportunity
from app.modules.projects.schemas import ProjectCreate
from app.modules.projects.service import create_project
from tests.support import cleanup_tenants, login, seed_tenant_user


async def _seed_opportunity(tenant_id) -> Opportunity:
    async with SessionLocal() as session:
        row = Opportunity(
            tenant_id=tenant_id,
            source="demo",
            source_id=uuid4().hex,
            dedup_key=uuid4().hex,
            title="某市数据中台建设项目",
            buyer="某市交通运输局",
            industry=["IT信息化"],
            info_type="tender",
            detail_status="list_only",
            confidence="high",
            fetched_at=datetime.now(UTC),
        )
        session.add(row)
        await session.commit()
        await session.refresh(row)
        return row


async def _add_company(tenant_id, name: str) -> Company:
    async with SessionLocal() as session:
        company = Company(tenant_id=tenant_id, name=name)
        session.add(company)
        await session.commit()
        await session.refresh(company)
        return company


@pytest.mark.integration
async def test_conversion_does_not_consume_another_project_without_confirmation() -> None:
    tenant_id, _, email = await seed_tenant_user("convert-once")
    try:
        row = await _seed_opportunity(tenant_id)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            payload = {"opportunity_id": str(row.id)}
            first = await client.post("/api/v1/projects", headers=headers, json=payload)
            assert first.status_code == 201, first.text
            repeat = await client.post("/api/v1/projects", headers=headers, json=payload)
            assert repeat.status_code == 409
            assert repeat.json()["code"] == "opportunity_already_converted"
            detail = await client.get(f"/api/v1/opportunities/{row.id}", headers=headers)
            assert detail.json()["linked_project_id"] == first.json()["id"]
            assert detail.json()["detail_error"] is None
            again = await client.post("/api/v1/projects", headers=headers, json={
                **payload, "separate_project": True, "name": "独立第二包",
            })
            assert again.status_code == 201 and again.json()["id"] != first.json()["id"]
    finally:
        await cleanup_tenants([tenant_id])


@pytest.mark.integration
async def test_single_company_tenant_auto_binds_bidder() -> None:
    tenant_id, user_id, _ = await seed_tenant_user("auto-bind-one")
    try:
        company = await _add_company(tenant_id, "唯一投标企业")
        opportunity = await _seed_opportunity(tenant_id)
        async with SessionLocal() as session:
            project = await create_project(
                session,
                tenant_id=tenant_id,
                user_id=user_id,
                body=ProjectCreate(opportunity_id=opportunity.id, name=""),
            )
        assert project.company_id == company.id
    finally:
        await cleanup_tenants([tenant_id])


@pytest.mark.integration
async def test_multi_company_tenant_does_not_guess() -> None:
    tenant_id, user_id, _ = await seed_tenant_user("auto-bind-two")
    try:
        await _add_company(tenant_id, "甲公司")
        await _add_company(tenant_id, "乙公司")
        opportunity = await _seed_opportunity(tenant_id)
        async with SessionLocal() as session:
            project = await create_project(
                session,
                tenant_id=tenant_id,
                user_id=user_id,
                body=ProjectCreate(opportunity_id=opportunity.id, name=""),
            )
        # 多企业租户不猜：保持为空，由用户显式选择。
        assert project.company_id is None
    finally:
        await cleanup_tenants([tenant_id])
