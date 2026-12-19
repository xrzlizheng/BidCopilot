from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select

from app.core.security import hash_password
from app.db.session import SessionLocal
from app.main import app
from app.modules.audit.models import AuditEvent
from app.modules.audit.service import AuditService
from app.modules.identity.models import Role, Tenant, User, UserRole
from app.modules.identity.roles import SYSTEM_ROLES


async def _seed_tenant(label: str) -> tuple[UUID, str, UUID]:
    async with SessionLocal() as session:
        role = (
            await session.execute(
                select(Role).where(Role.tenant_id.is_(None), Role.code == "tenant_admin")
            )
        ).scalar_one_or_none()
        if role is None:
            role = Role(
                tenant_id=None,
                code="tenant_admin",
                name="企业管理员",
                permissions=list(SYSTEM_ROLES["tenant_admin"]["permissions"]),
                is_system=True,
            )
            session.add(role)
            await session.flush()
        slug = f"{label}-{uuid4().hex[:10]}"
        tenant = Tenant(name=label, slug=slug, kind="customer")
        session.add(tenant)
        await session.flush()
        email = f"{slug}@example.com"
        user = User(
            tenant_id=tenant.id,
            email=email,
            password_hash=hash_password("Password123!"),
            display_name=label,
        )
        session.add(user)
        await session.flush()
        session.add(UserRole(tenant_id=tenant.id, user_id=user.id, role_id=role.id, scope_type="tenant", scope_id=tenant.id))
        await session.commit()
        return tenant.id, email, user.id


async def _cleanup(tenant_id: UUID) -> None:
    async with SessionLocal() as session:
        await session.execute(delete(AuditEvent).where(AuditEvent.tenant_id == tenant_id))
        await session.execute(delete(Tenant).where(Tenant.id == tenant_id))
        await session.commit()


@pytest.mark.integration
async def test_audit_events_filters_and_chain_verification() -> None:
    tenant_id, email, user_id = await _seed_tenant("audit-a")
    try:
        async with SessionLocal() as session:
            service = AuditService(session)
            for index in range(3):
                await service.append(
                    tenant_id=tenant_id,
                    actor_id=user_id,
                    action="test.append",
                    resource_type="test",
                    resource_id=str(index),
                    data={"index": index},
                )
            await session.commit()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login", json={"email": email, "password": "Password123!"}
            )
            assert login.status_code == 200, login.text
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

            events = await client.get("/api/v1/audit/events", headers=headers)
            assert events.status_code == 200, events.text
            assert events.json()["total"] == 4
            assert events.json()["items"][0]["action"] == "auth.login"

            filtered = await client.get(
                "/api/v1/audit/events?action=test.append&resource_type=test",
                headers=headers,
            )
            assert filtered.status_code == 200, filtered.text
            assert filtered.json()["total"] == 3
            assert {item["action"] for item in filtered.json()["items"]} == {"test.append"}
            # 未筛选总量随响应返回，前端不必再打一次库
            assert filtered.json()["unfiltered_total"] == 4

            # 按操作人筛选：只保留该 actor 的事件，且不会把 auth.login 混进来。
            by_actor = await client.get(
                f"/api/v1/audit/events?actor_id={user_id}", headers=headers
            )
            assert by_actor.status_code == 200, by_actor.text
            assert by_actor.json()["total"] == 4
            # 未知 actor 返回 0 而不是报错
            unknown_actor = await client.get(
                "/api/v1/audit/events?actor_id=00000000-0000-0000-0000-000000000000",
                headers=headers,
            )
            assert unknown_actor.status_code == 200, unknown_actor.text
            assert unknown_actor.json()["total"] == 0
            # 操作人映射随响应返回：前端据此把 UUID 显示成人名
            actors = by_actor.json()["actors"]
            assert str(user_id) in actors
            assert actors[str(user_id)]["email"] == email

            verified = await client.get("/api/v1/audit/verify", headers=headers)
            assert verified.status_code == 200, verified.text
            assert verified.json() == {
                "valid": True,
                "events": 4,
                "first_bad_seq": None,
                "missing_seq_ranges": [],
                "missing_seqs": [],
                "missing_seqs_truncated": False,
            }

        async with SessionLocal() as session:
            event = (
                await session.execute(
                    select(AuditEvent)
                    .where(AuditEvent.tenant_id == tenant_id)
                    .order_by(AuditEvent.seq.desc())
                    .limit(1)
                )
            ).scalar_one()
            event.data = {"tampered": True}
            await session.commit()
            bad_seq = event.seq

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login", json={"email": email, "password": "Password123!"}
            )
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
            tampered = await client.get("/api/v1/audit/verify", headers=headers)
            assert tampered.status_code == 200, tampered.text
            assert tampered.json()["valid"] is False
            assert tampered.json()["first_bad_seq"] == bad_seq
            assert tampered.json()["missing_seq_ranges"] == []
            assert tampered.json()["missing_seqs"] == []
            assert tampered.json()["missing_seqs_truncated"] is False
    finally:
        await _cleanup(tenant_id)


@pytest.mark.integration
async def test_audit_verify_reports_missing_seq_after_event_deletion() -> None:
    tenant_id, email, user_id = await _seed_tenant("audit-gap")
    try:
        async with SessionLocal() as session:
            service = AuditService(session)
            appended = []
            for index in range(3):
                appended.append(
                    await service.append(
                        tenant_id=tenant_id,
                        actor_id=user_id,
                        action="test.append",
                        resource_type="test",
                        resource_id=str(index),
                    )
                )
            await session.commit()
            missing_seq = appended[1].seq
            next_seq = appended[2].seq
            await session.execute(delete(AuditEvent).where(AuditEvent.seq == missing_seq))
            await session.commit()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login", json={"email": email, "password": "Password123!"}
            )
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
            verified = await client.get("/api/v1/audit/verify", headers=headers)
            assert verified.status_code == 200, verified.text
            body = verified.json()
            assert body["valid"] is False
            assert body["first_bad_seq"] == next_seq
            assert body["missing_seq_ranges"] == [[missing_seq, missing_seq]]
            assert body["missing_seqs"] == [missing_seq]
            assert body["missing_seqs_truncated"] is False
    finally:
        await _cleanup(tenant_id)


@pytest.mark.integration
async def test_audit_verify_compacts_large_missing_seq_gap() -> None:
    tenant_id, email, user_id = await _seed_tenant("audit-large-gap")
    try:
        async with SessionLocal() as session:
            service = AuditService(session)
            appended = []
            for index in range(125):
                appended.append(
                    await service.append(
                        tenant_id=tenant_id,
                        actor_id=user_id,
                        action="test.append",
                        resource_type="test",
                        resource_id=str(index),
                    )
                )
            await session.commit()
            range_start = appended[1].seq
            range_end = appended[120].seq
            next_seq = appended[121].seq
            await session.execute(
                delete(AuditEvent).where(
                    AuditEvent.seq >= range_start,
                    AuditEvent.seq <= range_end,
                )
            )
            await session.commit()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login", json={"email": email, "password": "Password123!"}
            )
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
            verified = await client.get("/api/v1/audit/verify", headers=headers)
            assert verified.status_code == 200, verified.text
            body = verified.json()
            assert body["valid"] is False
            assert body["first_bad_seq"] == next_seq
            assert body["missing_seq_ranges"] == [[range_start, range_end]]
            assert len(body["missing_seqs"]) == 100
            assert body["missing_seqs"][0] == range_start
            assert body["missing_seqs"][-1] == range_start + 99
            assert body["missing_seqs_truncated"] is True
    finally:
        await _cleanup(tenant_id)
