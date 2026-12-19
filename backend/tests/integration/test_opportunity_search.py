from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from app.db.session import SessionLocal
from app.main import app
from app.modules.gateway.deps import get_keeprisk_adapter
from app.modules.opportunities.models import Opportunity
from tests.support import cleanup_tenants, login, seed_tenant_user


def _notice(tenant_id: UUID, title: str, text: str | None = None) -> Opportunity:
    return Opportunity(
        tenant_id=tenant_id,
        source="keeprisk:E_007_1271",
        source_id=uuid4().hex,
        dedup_key=uuid4().hex,
        title=title,
        content_text=text,
        detail_status="full" if text else "list_only",
        fetched_at=datetime.now(UTC),
    )


@pytest.mark.integration
async def test_local_search_finds_cached_body_without_fetching_missing_details(monkeypatch) -> None:
    def forbid_gateway():
        pytest.fail("本地筛选不应请求外部适配器")

    monkeypatch.setitem(app.dependency_overrides, get_keeprisk_adapter, forbid_gateway)
    tenant, _, email = await seed_tenant_user("local-search")
    other, _, _ = await seed_tenant_user("other-search")
    try:
        async with SessionLocal() as session:
            session.add_all([
                _notice(tenant, "设备采购", "包含信息化建设，覆盖率 50%"),
                _notice(tenant, "信息化采购"),
                _notice(tenant, "未缓存公告"),
                _notice(tenant, "其他采购", "数量 500"),
                _notice(other, "其他租户", "信息化建设"),
            ])
            await session.commit()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            for q, expected in [("信息化", {"设备采购", "信息化采购"}), ("50%", {"设备采购"})]:
                response = await client.get("/api/v1/opportunities", headers=headers, params={"q": q})
                assert response.status_code == 200, response.text
                data = response.json()
                assert data["total"] == len(expected)
                assert {row["title"] for row in data["items"]} == expected
                assert all("content_text" not in row for row in data["items"])
    finally:
        await cleanup_tenants([tenant, other])
