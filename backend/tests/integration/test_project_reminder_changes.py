from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.db.session import SessionLocal
from app.modules.notifications.service import NotificationService
from app.modules.projects.models import BidProject, ProjectReadinessItem, ProjectReminder
from app.modules.projects.reminders import ReminderRepository, scan_due_project_reminders
from app.modules.projects.repository import ProjectRepository
from tests.support import cleanup_tenants, seed_tenant_user


@pytest.mark.integration
async def test_corrections_keep_read_history_isolated_and_preserve_future_windows() -> None:
    tenant, owner, _ = await seed_tenant_user("reminder-changes")
    other, other_owner, _ = await seed_tenant_user("reminder-other")
    try:
        start = datetime(2026, 12, 19, 13, 30, tzinfo=UTC)
        original = start + timedelta(days=6, hours=23)
        async with SessionLocal() as session:
            for tenant_id, user_id in ((tenant, owner), (other, other_owner)):
                project = BidProject(
                    tenant_id=tenant_id,
                    owner_id=user_id,
                    name="同名项目",
                    bid_deadline=original,
                    internal_deadline=start - timedelta(days=1),
                )
                session.add(project)
                await session.flush()
                if tenant_id == tenant:
                    session.add(ProjectReadinessItem(
                        tenant_id=tenant, project_id=project.id, template_code="test",
                        template_version=1, item_key="check", label="交标检查",
                        collaborator_ids=[str(owner), str(other_owner)],
                    ))
            await session.commit()

        async def tick(at: datetime, due: datetime) -> None:
            async with SessionLocal() as session:
                statement = ProjectRepository(session, tenant).scoped(select(BidProject))
                project = (await session.execute(statement)).scalar_one()
                project.bid_deadline = due
                await session.commit()
                assert await scan_due_project_reminders(session, now=at, tenant_id=tenant) == 1
            # 新会话验证实际提交的去重状态，而不是 ORM 缓存。
            async with SessionLocal() as session:
                assert await scan_due_project_reminders(session, now=at, tenant_id=tenant) == 0

        await tick(start, original)
        async with SessionLocal() as session:
            inbox = NotificationService(session)
            (first,) = await inbox.list_for_user(tenant, owner)
            assert "还有 6 天 23 小时" in first.title
            assert await inbox.mark_read(tenant, owner, mark_all=True) == 1

        earlier = datetime(2026, 12, 25, 9, 40, tzinfo=UTC)
        await tick(start + timedelta(hours=1), earlier)
        await tick(start + timedelta(hours=2), original)
        extended = start + timedelta(days=12)
        await tick(start + timedelta(hours=3), extended)
        async with SessionLocal() as session:
            inbox = NotificationService(session)
            unread = await inbox.list_for_user(tenant, owner, unread_only=True)
            assert len(unread) == 3
            assert all("更正" in n.title for n in unread)
            assert any("2026-12-25 17:40" in (n.body or "") for n in unread)

        for offset in (7, 3, 1):
            await tick(extended - timedelta(days=offset), extended)

        async with SessionLocal() as session:
            inbox = NotificationService(session)
            messages = await inbox.list_for_user(tenant, owner)
            assert len(messages) == 7
            assert any(n.id == first.id and n.read_at and n.body == first.body for n in messages)
            assert not await inbox.list_for_user(other, other_owner)
            assert not await inbox.list_for_user(tenant, other_owner)
            statement = ReminderRepository(session, tenant).scoped(select(ProjectReminder))
            rows = list((await session.execute(statement)).scalars())
            assert {row.offset_days for row in rows} == {7, 3, 1}
            assert all(row.status == "sent" for row in rows)
            assert all(row.scheduled_at == extended - timedelta(days=row.offset_days) for row in rows)
    finally:
        await cleanup_tenants([tenant, other])
