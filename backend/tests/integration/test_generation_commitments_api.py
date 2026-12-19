import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app
from tests.support import cleanup_tenants, login, seed_tenant_user


@pytest.mark.integration
async def test_extra_obligation_requires_manual_review_before_approval() -> None:
    tenant_id, _, email = await seed_tenant_user("extra-obligation")
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            client.headers.update(await login(client, email))
            company = await client.post("/api/v1/companies", json={"name": "迁移服务公司"})
            assert company.status_code == 201, company.text
            project = await client.post(
                "/api/v1/projects",
                json={"name": "档案迁移项目", "company_id": company.json()["id"]},
            )
            assert project.status_code == 201, project.text
            project_path = f"/api/v1/projects/{project.json()['id']}"
            tender = "档案迁移招标文件\n技术方案（40分）：迁移前清点、分批迁移、校验和回退。"
            upload = await client.post(
                f"{project_path}/documents",
                files={"file": ("tender.txt", tender.encode(), "text/plain")},
            )
            assert upload.status_code == 200, upload.text
            outline = await client.post(f"{project_path}/outline")
            assert outline.status_code == 200, outline.text
            path = f"/api/v1/sections/{outline.json()[0]['id']}"
            claim = "迁移期间保持原档案系统正常运行，不因迁移操作影响原系统的正常使用"
            edit = await client.patch(path, json={"content_text": f"按批次实施迁移。{claim}。"})
            assert edit.status_code == 200, edit.text
            checked = await client.post(f"{path}/factcheck")
            assert checked.status_code == 200, checked.text
            section = checked.json()["section"]
            assert section["factcheck_status"] == "needs_review" and section["unsourced_count"] == 1
            [link] = checked.json()["evidence"]
            assert (link["claim_type"], link["claim"], link["status"]) == ("commitment", claim, "unsourced")
            evidence = await client.get(f"{path}/evidence")
            assert evidence.status_code == 200 and evidence.json() == [link]
            blocked = await client.post(f"{path}/approve", json={"acknowledge_unsourced": False})
            assert blocked.status_code == 422 and "人工确认" in blocked.json()["message"]
            approved = await client.post(f"{path}/approve", json={"acknowledge_unsourced": True})
            assert approved.status_code == 200 and approved.json()["status"] == "approved"
            rechecked = await client.post(f"{path}/factcheck")
            assert rechecked.status_code == 200, rechecked.text
            assert rechecked.json()["section"]["status"] == "approved"
            assert rechecked.json()["section"]["approved_at"] == approved.json()["approved_at"]
    finally:
        await cleanup_tenants([tenant_id])
