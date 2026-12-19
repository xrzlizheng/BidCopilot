"""创建入口必须先用写事务进入配额守卫，再检查余额。"""

from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, QuotaExceededError
from app.modules.identity import users_service
from app.modules.identity.schemas import UserCreateRequest, UserUpdateRequest
from app.modules.opportunities import auto_match
from app.modules.projects import service
from app.modules.projects.schemas import ProjectCreate
from app.modules.quota import policy


@pytest.mark.parametrize("guard", [policy.project_creation_guard, policy.seat_creation_guard])
async def test_guard_accepts_write_session_without_ending_transaction(guard):
    session = AsyncMock(spec=AsyncSession)
    async with guard(session, uuid4()):
        await session.flush()
    session.commit.assert_not_awaited()
    session.rollback.assert_not_awaited()


@pytest.fixture
def quota_request(monkeypatch):
    session = AsyncMock(spec=AsyncSession)
    actor = SimpleNamespace(tenant_id=uuid4(), id=uuid4())
    entered = False

    @asynccontextmanager
    async def guard(write_session, tenant_id):
        nonlocal entered
        assert (write_session, tenant_id) == (session, actor.tenant_id)
        entered = True
        yield
        entered = False

    async def full(write_session, tenant_id):
        assert (write_session, tenant_id) == (session, actor.tenant_id)
        assert entered
        raise QuotaExceededError()

    monkeypatch.setattr(policy, "project_creation_guard", guard)
    monkeypatch.setattr(policy, "seat_creation_guard", guard)
    monkeypatch.setattr(policy, "enforce_seat_limit", full)
    monkeypatch.setattr(policy, "enforce_project_limit", full)
    monkeypatch.setattr(service, "enforce_project_limit", full)
    yield session, actor
    session.add.assert_not_called()
    session.commit.assert_not_awaited()


async def test_manual_project_quota(quota_request):
    session, actor = quota_request
    with pytest.raises(QuotaExceededError):
        await service.create_project(
            session, tenant_id=actor.tenant_id, user_id=actor.id, body=ProjectCreate(name="立项")
        )


@asynccontextmanager
async def _acquired(key):
    yield True


async def test_auto_project_quota(quota_request, monkeypatch):
    session, actor = quota_request
    monkeypatch.setattr(auto_match, "advisory_lock", _acquired)
    session.scalar.return_value = None
    with pytest.raises(QuotaExceededError):
        await auto_match.ensure_project_for_match(
            session,
            tenant_id=actor.tenant_id,
            user_id=actor.id,
            opportunity=SimpleNamespace(id=uuid4()),
            match=SimpleNamespace(project_id=None, decision="recommend"),
            settings={"auto_create_project": True},
        )


async def test_duplicate_opportunity_remains_conflict_before_quota(quota_request, monkeypatch):
    session, actor = quota_request
    monkeypatch.setattr(service, "advisory_lock", _acquired)
    opportunity = SimpleNamespace(id=uuid4())
    session.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: opportunity)
    session.scalar.return_value = SimpleNamespace(id=uuid4())
    with pytest.raises(ConflictError) as error:
        await service.create_project(
            session,
            tenant_id=actor.tenant_id,
            user_id=actor.id,
            body=ProjectCreate(opportunity_id=opportunity.id),
        )
    assert error.value.code == "opportunity_already_converted"


@pytest.mark.parametrize("activate", [False, True])
async def test_seat_quota(quota_request, monkeypatch, activate):
    session, actor = quota_request
    roles = {"bid_engineer": SimpleNamespace(permissions=[])}
    monkeypatch.setattr(users_service, "_assignable_roles", AsyncMock(return_value=roles))
    monkeypatch.setattr(users_service, "_role_map", AsyncMock(return_value={}))
    user = SimpleNamespace(id=uuid4(), status="disabled")
    session.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: user)
    with pytest.raises(QuotaExceededError):
        if activate:
            await users_service.update_user(session, actor, user.id, UserUpdateRequest(status="active"))
        else:
            body = UserCreateRequest(
                email="new@example.com", password=uuid4().hex, display_name="成员", role_codes=list(roles)
            )
            await users_service.create_user(session, actor, body)
    assert user.status == "disabled"
