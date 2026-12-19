from io import BytesIO

import pytest
from httpx import ASGITransport, AsyncClient
from openpyxl import load_workbook  # type: ignore[import-untyped]

from app.main import app
from tests.support import cleanup_tenants, login, seed_tenant_user


@pytest.mark.integration
async def test_readiness_checklist_init_confirm_export_and_template_guard() -> None:
    tenant_id, _, email = await seed_tenant_user("readiness")
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            project = await client.post(
                "/api/v1/projects", json={"name": "交标清单项目"}, headers=headers
            )
            project_id = project.json()["id"]

            created = await client.get(
                f"/api/v1/projects/{project_id}/readiness", headers=headers
            )
            assert created.status_code == 200, created.text
            body = created.json()
            assert body["template"]["code"] == "it_integration"
            assert body["summary"]["total"] >= 30
            assert body["summary"]["blocking_open"] >= 1
            assert any(item["source_type"] == "auto" for item in body["items"])
            assert any(item["source_type"] == "manual" for item in body["items"])

            manual_blocking = next(
                item
                for item in body["items"]
                if item["source_type"] == "manual" and item["is_blocking"]
            )
            missing_evidence = await client.patch(
                f"/api/v1/projects/{project_id}/readiness/{manual_blocking['id']}",
                json={"status": "done"},
                headers=headers,
            )
            assert missing_evidence.status_code == 422, missing_evidence.text

            done = await client.patch(
                f"/api/v1/projects/{project_id}/readiness/{manual_blocking['id']}",
                json={
                    "status": "done",
                    "evidence_refs": ["营业执照-2026.pdf"],
                    "note": "已核对原件",
                },
                headers=headers,
            )
            assert done.status_code == 200, done.text
            assert done.json()["status"] == "done"
            assert done.json()["confirmed_at"]

            auto_item = next(item for item in body["items"] if item["source_type"] == "auto")
            auto_edit = await client.patch(
                f"/api/v1/projects/{project_id}/readiness/{auto_item['id']}",
                json={"status": "done"},
                headers=headers,
            )
            assert auto_edit.status_code == 422, auto_edit.text

            optional = next(
                item
                for item in body["items"]
                if item["source_type"] == "manual" and not item["is_blocking"]
            )
            no_reason = await client.patch(
                f"/api/v1/projects/{project_id}/readiness/{optional['id']}",
                json={"status": "not_applicable"},
                headers=headers,
            )
            assert no_reason.status_code == 422, no_reason.text
            na = await client.patch(
                f"/api/v1/projects/{project_id}/readiness/{optional['id']}",
                json={"status": "not_applicable", "waived_reason": "本项目不适用"},
                headers=headers,
            )
            assert na.status_code == 200, na.text
            assert na.json()["status"] == "not_applicable"

            refreshed = await client.post(
                f"/api/v1/projects/{project_id}/readiness/refresh", headers=headers
            )
            assert refreshed.status_code == 200, refreshed.text
            assert refreshed.json()["summary"]["done"] >= 1

            exported = await client.get(
                f"/api/v1/projects/{project_id}/readiness/export", headers=headers
            )
            assert exported.status_code == 200, exported.text
            assert exported.content.startswith(b"PK")
            workbook = load_workbook(BytesIO(exported.content))
            assert workbook["Readiness"].max_row >= 2

            other = await client.post(
                "/api/v1/projects", json={"name": "政采清单项目"}, headers=headers
            )
            other_id = other.json()["id"]
            workspace = await client.get(f"/api/v1/projects/{other_id}/workspace", headers=headers)
            assert workspace.status_code == 200, workspace.text
            assert workspace.json()["readiness"] is None
            gov = await client.get(
                f"/api/v1/projects/{other_id}/readiness",
                params={"template_code": "gov_procurement_services"},
                headers=headers,
            )
            assert gov.status_code == 200, gov.text
            overview = await client.get(f"/api/v1/projects/{other_id}/workspace", headers=headers)
            assert overview.json()["readiness"] == gov.json()["summary"]
            stable = await client.get(f"/api/v1/projects/{other_id}/readiness?refresh=false", headers=headers)
            assert [i["synced_at"] for i in stable.json()["items"]] == [i["synced_at"] for i in gov.json()["items"]]
            assert gov.json()["template"]["code"] == "gov_procurement_services"

            conflict = await client.get(
                f"/api/v1/projects/{project_id}/readiness",
                params={"template_code": "engineering"},
                headers=headers,
            )
            assert conflict.status_code == 409, conflict.text
    finally:
        await cleanup_tenants([tenant_id])


@pytest.mark.integration
async def test_readiness_due_dates_sync_when_bid_deadline_updates_preserving_manual_edits() -> None:
    """回归：上传招标文件或编辑项目修改截止时间后，交标自查未手改项的 due_at 须同步重算。"""
    tenant_id, _, email = await seed_tenant_user("readiness-deadline-sync")
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            created = await client.post(
                "/api/v1/projects",
                json={"name": "截止联动测试项目", "bid_deadline": "2099-01-10T09:00:00Z"},
                headers=headers,
            )
            assert created.status_code == 201, created.text
            project_id = created.json()["id"]

            # 首次加载初始化自查清单（qual_license 默认 offset=-7 => 2099-01-03）
            initial = await client.get(
                f"/api/v1/projects/{project_id}/readiness", headers=headers
            )
            assert initial.status_code == 200, initial.text
            items = initial.json()["items"]
            assert items[0]["due_at"].startswith("2099-01-03")
            second_id = items[1]["id"]

            # 人工覆盖第 2 项的截止时间
            manual = await client.patch(
                f"/api/v1/projects/{project_id}/readiness/{second_id}",
                json={"due_at": "2098-12-01T00:00:00Z"},
                headers=headers,
            )
            assert manual.status_code == 200, manual.text

            # 上传招标文件将投标截止改为 2099-02-20 09:00（+08:00 => 01:00Z）
            tender = "某信息化项目招标文件\n投标截止时间为 2099年2月20日 09:00。\n预算 100 万元。\n"
            uploaded = await client.post(
                f"/api/v1/projects/{project_id}/documents",
                files={"file": ("tender.txt", tender.encode("utf-8"), "text/plain")},
                headers=headers,
            )
            assert uploaded.status_code == 200, uploaded.text

            after_upload = await client.get(
                f"/api/v1/projects/{project_id}/readiness", headers=headers
            )
            assert after_upload.status_code == 200, after_upload.text
            after_items = after_upload.json()["items"]
            assert after_items[0]["due_at"].startswith("2099-02-13"), after_items[0]["due_at"]
            assert after_items[1]["due_at"].startswith("2098-12-01"), "手工改过的截止时间不得被覆盖"

            # 再通过项目编辑设置内部截止 2099-02-15，基准切换为 internal_deadline
            patched = await client.patch(
                f"/api/v1/projects/{project_id}",
                json={"internal_deadline": "2099-02-15T09:00:00Z"},
                headers=headers,
            )
            assert patched.status_code == 200, patched.text

            after_patch = await client.get(
                f"/api/v1/projects/{project_id}/readiness", headers=headers
            )
            assert after_patch.status_code == 200, after_patch.text
            patch_items = after_patch.json()["items"]
            assert patch_items[0]["due_at"].startswith("2099-02-08"), patch_items[0]["due_at"]
            assert patch_items[1]["due_at"].startswith("2098-12-01")
    finally:
        await cleanup_tenants([tenant_id])
