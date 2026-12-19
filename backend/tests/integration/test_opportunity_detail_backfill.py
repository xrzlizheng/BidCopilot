"""正文回填项目编号：确定性集成测试。"""

from datetime import UTC, datetime

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.db.session import SessionLocal
from app.main import app
from app.modules.audit.models import AuditEvent
from app.modules.gateway.contract import DataResult, SourceStatus
from app.modules.gateway.deps import get_keeprisk_adapter
from app.modules.gateway.normalize import normalize_page
from tests.support import cleanup_tenants, login, seed_tenant_user

CONTENT = (
    "一、合同编号：BF-2026-0001-001\n"
    "三、项目编号（或政府采购计划编号、采购计划备案文号等，如有）：BF-2026-0001\n"
    "四、项目名称：某单位设备采购项目\n"
)


def _row(uid: str = "bf-uid-1") -> dict:
    return {
        "uid": uid,
        "title": "某单位设备采购项目合同公告",
        "infoType": "3",
        "projectNo": "",
        "projectName": "某单位设备采购项目",
        "tenderEntNameInfos": [{"entName": "某单位"}],
        "publishDate": "2026-12-10 10:00:00",
        "content": CONTENT,
    }


class _BackfillAdapter:
    async def fetch_page(self, query, *, page_no: int = 1) -> DataResult:
        items, warnings = normalize_page(
            {"total": 1, "pageNo": 1, "pageSize": 20, "list": [_row()]},
            fetched_at=datetime.now(UTC),
        )
        return DataResult(
            status=SourceStatus.OK,
            data=items,
            source="keeprisk:E_007_1271",
            fetched_at=datetime.now(UTC),
            raw_ref="test://list",
            order_no="order-list",
            charged=True,
            warnings=warnings,
        )

    async def fetch_detail(self, ids: list[str]) -> DataResult:
        items, warnings = normalize_page(
            {"total": 1, "pageNo": 1, "pageSize": 20, "list": [_row()]},
            fetched_at=datetime.now(UTC),
            include_content=True,
        )
        return DataResult(
            status=SourceStatus.OK,
            data=items,
            source="keeprisk:E_007_1271",
            fetched_at=datetime.now(UTC),
            raw_ref="test://detail",
            order_no="order-detail",
            charged=True,
            warnings=warnings,
        )


@pytest.mark.integration
async def test_detail_backfills_project_code_from_content_with_audit() -> None:
    tenant_id, _, email = await seed_tenant_user("code-backfill")
    app.dependency_overrides[get_keeprisk_adapter] = lambda: _BackfillAdapter()
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            sync = await client.post(
                "/api/v1/opportunities/sync",
                json={"keywords": ["设备采购"], "info_types": ["3"]},
                headers=headers,
            )
            assert sync.status_code == 200, sync.text
            listing = await client.get("/api/v1/opportunities", headers=headers)
            assert listing.status_code == 200, listing.text
            item = listing.json()["items"][0]
            # 列表口径没有编号（projectNo 为空）
            assert item["project_code"] in (None, "")

            detail = await client.get(f"/api/v1/opportunities/{item['id']}", headers=headers)
            assert detail.status_code == 200, detail.text
            body = detail.json()
            assert body["detail_status"] == "full"
            assert body["project_code"] == "BF-2026-0001"

            async with SessionLocal() as session:
                audits = (
                    await session.execute(
                        select(AuditEvent).where(
                            AuditEvent.tenant_id == tenant_id,
                            AuditEvent.action == "opportunity.project_code_backfilled",
                        )
                    )
                ).scalars().all()
            assert len(audits) == 1
            assert audits[0].data["value"] == "BF-2026-0001"
            assert audits[0].data["source"] == "content_text"
    finally:
        app.dependency_overrides.clear()
        await cleanup_tenants([tenant_id])
