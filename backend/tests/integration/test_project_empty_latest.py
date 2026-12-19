"""项目级“最新记录”接口的空态与租户隔离契约。"""

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app
from tests.support import cleanup_tenants, login, seed_tenant_user


@pytest.mark.integration
async def test_empty_latest_decision_and_evaluation_return_null_but_foreign_project_is_404() -> None:
    tenant_id, _, email = await seed_tenant_user("empty-latest-a")
    other_tenant_id, _, other_email = await seed_tenant_user("empty-latest-b")
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            created = await client.post(
                "/api/v1/projects", json={"name": "尚无决策与评标的项目"}, headers=headers
            )
            assert created.status_code == 201, created.text
            project_id = created.json()["id"]

            decision = await client.get(
                f"/api/v1/projects/{project_id}/decision", headers=headers
            )
            assert decision.status_code == 200, decision.text
            assert decision.json() is None

            evaluation = await client.get(
                f"/api/v1/projects/{project_id}/evaluations/latest", headers=headers
            )
            assert evaluation.status_code == 200, evaluation.text
            assert evaluation.json() is None

            compliance = await client.get(
                f"/api/v1/projects/{project_id}/compliance/latest", headers=headers
            )
            assert compliance.status_code == 200, compliance.text
            assert compliance.json() is None

            other_headers = await login(client, other_email)
            foreign_decision = await client.get(
                f"/api/v1/projects/{project_id}/decision", headers=other_headers
            )
            assert foreign_decision.status_code == 404
            foreign_evaluation = await client.get(
                f"/api/v1/projects/{project_id}/evaluations/latest", headers=other_headers
            )
            assert foreign_evaluation.status_code == 404
            foreign_compliance = await client.get(
                f"/api/v1/projects/{project_id}/compliance/latest", headers=other_headers
            )
            assert foreign_compliance.status_code == 404
    finally:
        await cleanup_tenants([tenant_id, other_tenant_id])
