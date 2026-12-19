from __future__ import annotations

import ast
import contextlib
import importlib
import importlib.util
import os
import re
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest
from fastapi.routing import APIRoute
from sqlalchemy.exc import IntegrityError

from app.core.errors import ConflictError, ForbiddenError, NotFoundError, ValidationAppError
from app.core.html import ALLOWED_ATTRIBUTES, MAX_CONTENT_CHARS, sanitize_html
from app.db import locks
from app.main import app
from app.modules.assets import router as assets_router
from app.modules.company_intel import watchlist_service
from app.modules.contracts import router as contracts_router
from app.modules.gateway.contract import DataError, DataResult, SourceStatus
from app.modules.identity import api_tokens, users, users_service
from app.modules.identity.api_token_models import ApiToken
from app.modules.identity.schemas import CurrentUser, RoleCreate, RoleUpdate
from app.modules.opportunities import router as opportunities_router
from app.modules.pricing.engine import money_text, rate_text
from app.modules.pricing.quote import rmb_upper
from app.modules.projects import router as projects_router
from app.modules.system.pricing_settings import validate_cost_model_block

ROOT = Path(__file__).resolve().parents[3]


def _step_coro(coro: Any) -> Any:
    """在不启动 asyncio 事件循环（不触发 socketpair）的情况下推进纯内存/替身协程完成。"""
    try:
        while True:
            coro.send(None)
    except StopIteration as stop:
        return stop.value


def _user(*permissions: str, managed_org_unit_ids: tuple = (), org_capabilities: tuple = ()) -> CurrentUser:
    return CurrentUser(
        id=uuid4(),
        tenant_id=uuid4(),
        email="tester@example.com",
        display_name="Tester",
        roles=["tester"],
        permissions=list(permissions),
        managed_org_unit_ids=managed_org_unit_ids,
        org_capabilities=org_capabilities,
    )


def _route_dependencies(path: str, method: str) -> list[Any]:
    def _walk(routes: Any) -> list[Any] | None:
        for route in routes:
            if isinstance(route, APIRoute) and route.path == path and method in route.methods:
                return [dep.call for dep in route.dependant.dependencies]
            original = getattr(route, "original_router", None)
            if original is not None:
                found = _walk(original.routes)
                if found is not None:
                    return found
            nested = getattr(route, "routes", None)
            if nested:
                found = _walk(nested)
                if found is not None:
                    return found
        return None

    deps = _walk(app.routes)
    if deps is not None:
        return deps
    raise AssertionError(f"route not found: {method} {path}")


def test_role_validation_converts_value_error_to_validation_app_error(monkeypatch) -> None:
    user = _user("role:manage", "knowledge:read")

    with pytest.raises(ValidationAppError, match="unknown capability"):
        users_service._validate_role_permissions(user, ["knowledge:fly"])

    with pytest.raises(ValidationAppError, match="不能为空"):
        users_service._validate_role_permissions(user, [])

    async def fake_update_role(*_args: Any, **_kwargs: Any) -> Any:
        raise ValueError("unknown capability: bad:perm")

    monkeypatch.setattr(users, "update_role", fake_update_role)
    with pytest.raises(ValidationAppError, match="unknown capability: bad:perm"):
        _step_coro(
            users.patch_role(
                uuid4(),
                RoleUpdate(permissions=["bad:perm"]),
                user=user,
                session=SimpleNamespace(),
            )
        )

    with pytest.raises(ValidationAppError, match="角色名称不能为空"):
        _step_coro(
            users_service.create_role(
                SimpleNamespace(),
                user,
                RoleCreate(name="   ", permissions=["knowledge:read"]),
            )
        )


def test_post_policy_qa_checks_project_ownership_and_commits_once(monkeypatch) -> None:
    user = _user("project:read", "knowledge:use")
    project_id = uuid4()

    async def missing_project(*_args: Any, **_kwargs: Any) -> Any:
        raise NotFoundError()

    monkeypatch.setattr(projects_router, "get_project", missing_project)
    with pytest.raises(NotFoundError):
        _step_coro(
            projects_router.post_policy_qa(
                project_id,
                projects_router.PolicyQaRequest(question="差旅报销标准？"),
                user=user,
                session=SimpleNamespace(),
                llm_client=SimpleNamespace(),
            )
        )

    commits = 0

    class FakeSession:
        async def commit(self) -> None:
            nonlocal commits
            commits += 1

    async def ok_project(*_args: Any, **_kwargs: Any) -> Any:
        return SimpleNamespace(id=project_id)

    async def fake_kb_search(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        return {
            "chunks": [
                {"title": "制度A", "chunk": "出差30日内报销", "document_id": uuid4()},
            ]
        }

    async def fake_audit(*_args: Any, **_kwargs: Any) -> None:
        nonlocal commits
        commits += 1

    class FakeLLM:
        async def complete(self, **_kwargs: Any) -> str:
            return "30日内报销 [1]"

    import app.modules.knowledge.kb as kb_mod

    monkeypatch.setattr(projects_router, "get_project", ok_project)
    monkeypatch.setattr(projects_router, "_audit", fake_audit)
    monkeypatch.setattr(kb_mod, "search", fake_kb_search)

    result = _step_coro(
        projects_router.post_policy_qa(
            project_id,
            projects_router.PolicyQaRequest(question="差旅报销标准？"),
            user=user,
            session=FakeSession(),
            llm_client=FakeLLM(),
        )
    )
    assert result["answer"] == "30日内报销 [1]"
    assert commits == 1


def test_watchlist_write_and_run_require_asset_write_permission() -> None:
    read_only = _user("asset:read")
    writer = _user("asset:write")

    for method, path in (
        ("POST", "/api/v1/company-intel/watchlist"),
        ("PATCH", "/api/v1/company-intel/watchlist/{item_id}"),
        ("DELETE", "/api/v1/company-intel/watchlist/{item_id}"),
        ("POST", "/api/v1/company-intel/watchlist/{item_id}/run"),
    ):
        deps = _route_dependencies(path, method)
        perm_dep = next(d for d in deps if d.__name__ == "dependency")
        with pytest.raises(ForbiddenError):
            _step_coro(perm_dep(user=read_only))
        assert _step_coro(perm_dep(user=writer)) is writer

    get_deps = _route_dependencies("/api/v1/company-intel/watchlist", "GET")
    get_perm = next(d for d in get_deps if d.__name__ == "dependency")
    assert _step_coro(get_perm(user=read_only)) is read_only


def test_contract_ledger_export_requires_project_export_permission() -> None:
    deps = _route_dependencies("/api/v1/contract-records/{record_id}/export", "GET")
    perm_dep = next(d for d in deps if d.__name__ == "dependency")
    with pytest.raises(ForbiddenError):
        _step_coro(perm_dep(user=_user("project:read", "project:write")))
    with pytest.raises(ForbiddenError):
        _step_coro(perm_dep(user=_user("project:read", "compliance:export")))
    manager = _user("project:*")
    assert _step_coro(perm_dep(user=manager)) is manager


def test_assets_write_routes_enforce_write_while_preserving_org_manager_and_404() -> None:
    reader_only = _user("asset:read")
    org_id = uuid4()
    dept_manager = _user("asset:read", managed_org_unit_ids=(org_id,))
    org_writer = _user(org_capabilities=((org_id, ("asset:write",)),))

    with pytest.raises(ForbiddenError):
        _step_coro(assets_router._require_asset_write(user=reader_only))
    assert _step_coro(assets_router._require_asset_write(user=dept_manager)) is dept_manager
    assert _step_coro(assets_router._require_asset_write(user=org_writer)) is org_writer

    # PATCH/DELETE 放行 asset:read（以保持跨部门 404 不泄露存在性）与 org asset:write
    assert _step_coro(assets_router._require_asset_read_or_write(user=reader_only)) is reader_only
    assert _step_coro(assets_router._require_asset_read_or_write(user=org_writer)) is org_writer
    with pytest.raises(ForbiddenError):
        _step_coro(assets_router._require_asset_read_or_write(user=_user("project:read")))


def test_watchlist_service_handles_integrity_error_reactivation_limit_and_batch_rollback(
    monkeypatch,
) -> None:
    user = _user("asset:write")

    # 1) create_item 并发唯一约束冲突应 rollback 并转 409 ConflictError
    class ConflictSession:
        def __init__(self) -> None:
            self.calls = 0
            self.rolled_back = False

        async def execute(self, _stmt: Any) -> Any:
            self.calls += 1
            val = 0 if self.calls == 1 else None
            return SimpleNamespace(scalar_one=lambda: val, scalar_one_or_none=lambda: val)

        def add(self, _row: Any) -> None:
            return None

        async def commit(self) -> None:
            raise IntegrityError("stmt", {}, Exception("duplicate"))

        async def rollback(self) -> None:
            self.rolled_back = True

    conflict_session = ConflictSession()
    with pytest.raises(ConflictError):
        _step_coro(
            watchlist_service.create_item(
                conflict_session,
                user,
                ent_name="测试企业",
                label=None,
                sections=None,
            )
        )
    assert conflict_session.rolled_back is True

    # 2) update_item 重新启用 active=True 必须校验上限
    monkeypatch.setattr(
        watchlist_service,
        "get_settings",
        lambda: SimpleNamespace(
            INTEL_WATCHLIST_MAX_ITEMS=1,
            INTEL_WATCHLIST_ENABLED=True,
            INTEL_WATCHLIST_BATCH_SIZE=10,
        ),
    )

    class ReactivateSession:
        async def execute(self, _stmt: Any) -> Any:
            return SimpleNamespace(scalar_one=lambda: 1)

    async def fake_get_item(*_args: Any, **_kwargs: Any) -> Any:
        return SimpleNamespace(id=uuid4(), tenant_id=user.tenant_id, active=False, label=None, sections="enforced")

    monkeypatch.setattr(watchlist_service, "get_item", fake_get_item)
    with pytest.raises(ValidationAppError, match="上限 1 个"):
        _step_coro(
            watchlist_service.update_item(
                ReactivateSession(),
                user,
                uuid4(),
                label=None,
                sections=None,
                active=True,
            )
        )

    # 3) run_due_watchlist 异常分支先 rollback 再持久化 failed 状态
    item_id = uuid4()
    item_row = SimpleNamespace(
        id=item_id,
        active=True,
        last_status=None,
        last_error=None,
        last_checked_at=None,
    )
    events: list[str] = []

    class BatchSession:
        async def __aenter__(self) -> BatchSession:
            return self

        async def __aexit__(self, *_args: Any) -> bool:
            return False

        async def execute(self, _stmt: Any) -> Any:
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [item_id]))

        async def get(self, _model: Any, target_id: Any) -> Any:
            assert target_id == item_id
            return item_row

        async def rollback(self) -> None:
            events.append("rollback")

        async def commit(self) -> None:
            events.append("commit")

    async def failing_run_item(*_args: Any, **_kwargs: Any) -> Any:
        events.append("run_item_fail")
        raise RuntimeError("db error during commit")

    monkeypatch.setattr(watchlist_service, "SessionLocal", lambda: BatchSession())
    monkeypatch.setattr(watchlist_service, "run_item", failing_run_item)
    import app.modules.gateway.deps as gw_deps

    monkeypatch.setattr(gw_deps, "get_enterprise_intel_adapter", lambda: SimpleNamespace())

    executed = _step_coro(watchlist_service.run_due_watchlist())
    assert executed == 0
    assert events == ["run_item_fail", "rollback", "commit"]
    assert item_row.last_status == "failed"
    assert item_row.last_error == "check failed"
    assert item_row.last_checked_at is not None


def test_advisory_lock_invalidates_connection_when_unlock_fails(monkeypatch) -> None:
    events: list[str] = []

    class FakeConnection:
        async def execution_options(self, **_kwargs: Any) -> FakeConnection:
            return self

        async def scalar(self, *_args: Any, **_kwargs: Any) -> bool:
            return True

        async def execute(self, *_args: Any, **_kwargs: Any) -> None:
            raise RuntimeError("unlock failed")

        async def close(self) -> None:
            events.append("close")

        async def invalidate(self) -> None:
            events.append("invalidate")

    class FakeConnectCtx:
        async def __aenter__(self) -> FakeConnection:
            return FakeConnection()

        async def __aexit__(self, *_args: Any) -> bool:
            return False

    monkeypatch.setattr(locks, "engine", SimpleNamespace(connect=lambda: FakeConnectCtx()))

    async def _run() -> None:
        async with locks.advisory_lock("job:test") as acquired:
            assert acquired is True

    _step_coro(_run())
    assert events == ["invalidate"]


def test_file_check_read_is_bounded() -> None:
    from app.modules.file_check import router as file_check_router

    seen_sizes: list[int | None] = []

    class FakeUpload:
        filename = "big.pdf"

        async def read(self, size: int = -1) -> bytes:
            seen_sizes.append(size)
            return b"x" * (file_check_router.MAX_BYTES + 1)

    with pytest.raises(ValidationAppError, match="超过 20MB"):
        _step_coro(file_check_router._read(FakeUpload()))
    assert seen_sizes == [file_check_router.MAX_BYTES + 1]


def test_contract_supplement_checks_ownership_and_suffix_before_reading_upload(
    monkeypatch,
) -> None:
    read_called = False

    class SpyUpload:
        filename = "evidence.png"

        async def read(self, _size: int = -1) -> bytes:
            nonlocal read_called
            read_called = True
            return b"png"

    async def no_review(*_args: Any, **_kwargs: Any) -> None:
        return None

    monkeypatch.setattr(contracts_router, "get_review", no_review)
    with pytest.raises(NotFoundError):
        _step_coro(
            contracts_router.post_contract_supplement(
                uuid4(),
                uuid4(),
                file=SpyUpload(),
                user=_user("project:write"),
                session=SimpleNamespace(),
            )
        )
    assert read_called is False

    project_id = uuid4()

    async def ok_review(*_args: Any, **_kwargs: Any) -> Any:
        return SimpleNamespace(project_id=project_id)

    monkeypatch.setattr(contracts_router, "get_review", ok_review)
    with pytest.raises(ValidationAppError, match="仅支持"):
        _step_coro(
            contracts_router.post_contract_supplement(
                project_id,
                uuid4(),
                file=SpyUpload(),
                user=_user("project:write"),
                session=SimpleNamespace(),
            )
        )
    assert read_called is False


def test_api_token_debounces_last_used_at_updates(monkeypatch) -> None:
    now = datetime.now(UTC)
    tenant_id = uuid4()
    creator = CurrentUser(
        id=uuid4(),
        tenant_id=tenant_id,
        email="creator@example.com",
        display_name="Creator",
        roles=["tenant_admin"],
        permissions=["project:read"],
    )

    async def fake_load_user(_session: Any, _user_id: Any) -> CurrentUser:
        return creator

    monkeypatch.setattr(api_tokens, "load_user_context", fake_load_user)

    class FakeSession:
        def __init__(self, token: ApiToken) -> None:
            self.token = token
            self.writes = 0
            self.commits = 0

        async def execute(self, statement: Any) -> Any:
            if statement.is_select:
                return SimpleNamespace(scalar_one_or_none=lambda: self.token)
            self.writes += 1
            return SimpleNamespace()

        async def commit(self) -> None:
            self.commits += 1

    fresh_token = ApiToken(
        id=uuid4(),
        tenant_id=tenant_id,
        name="t",
        token_prefix="btc_12345678",
        token_hash="0" * 64,
        scopes=["project:read"],
        created_by=creator.id,
        last_used_at=None,
    )
    s1 = FakeSession(fresh_token)
    assert _step_coro(api_tokens.authenticate_api_token(s1, "btc_test")) is not None
    assert s1.writes == 1
    assert s1.commits == 1

    recent_token = ApiToken(
        id=uuid4(),
        tenant_id=tenant_id,
        name="t",
        token_prefix="btc_12345678",
        token_hash="0" * 64,
        scopes=["project:read"],
        created_by=creator.id,
        last_used_at=now - timedelta(seconds=30),
    )
    s2 = FakeSession(recent_token)
    assert _step_coro(api_tokens.authenticate_api_token(s2, "btc_test")) is not None
    assert s2.writes == 0
    assert s2.commits == 0


def test_opportunities_buyer_watch_false_includes_null_buyers_and_detail_rolls_back(
    monkeypatch,
) -> None:
    watched = {"某市财政局"}
    from sqlalchemy import or_

    from app.modules.opportunities.models import Opportunity

    clause = or_(Opportunity.buyer.is_(None), Opportunity.buyer.not_in(watched))
    sql = str(clause.compile(compile_kwargs={"literal_binds": True}))
    assert "buyer IS NULL" in sql
    assert "NOT IN" in sql

    opp_id = uuid4()
    opp = SimpleNamespace(
        id=opp_id,
        source_id="src-1",
        dedup_key="src-1",
        detail_status="list_only",
        content_html=None,
        content_text=None,
        content_fetched_at=None,
        awards=[],
        title="公告",
        source="keeprisk:E_007_1271",
        info_type="tender",
        industry=[],
        region=None,
        buyer=None,
        agency=None,
        budget_amount=None,
        project_code=None,
        project_name=None,
        winner=None,
        win_bid_amount=None,
        publish_at=None,
        bid_deadline=None,
        source_url=None,
        fetched_at=datetime.now(UTC),
    )
    events: list[str] = []

    class FakeSession:
        async def refresh(self, _obj: Any) -> None:
            events.append("refresh")

        async def rollback(self) -> None:
            events.append("rollback")

        async def commit(self) -> None:
            events.append("commit")

        async def execute(self, _stmt: Any) -> Any:
            return SimpleNamespace(
                scalars=lambda: SimpleNamespace(all=lambda: []),
                scalar_one=lambda: False,
            )

    class FakeRepo:
        def __init__(self, *_args: Any) -> None:
            pass

        async def get_or_404(self, _oid: Any) -> Any:
            return opp

    @contextlib.asynccontextmanager
    async def fake_lock(_key: str):
        yield True

    async def fake_reserve(_tid: Any) -> Any:
        return SimpleNamespace()

    async def fake_release(_res: Any) -> None:
        return None

    async def broken_record(*_args: Any, **_kwargs: Any) -> None:
        raise RuntimeError("ledger write error")

    class FakeAdapter:
        async def fetch_detail(self, _ids: list[str]) -> DataResult[list[Any]]:
            return DataResult(
                status=SourceStatus.CONTRACT_ERROR,
                data=None,
                source="keeprisk",
                fetched_at=datetime.now(UTC),
                error=DataError(code="err", message="fail"),
                charged=False,
            )

    class FakeAudit:
        def __init__(self, _s: Any) -> None:
            pass

        async def append(self, **_kwargs: Any) -> None:
            events.append("audit")

    monkeypatch.setattr(opportunities_router, "OpportunityRepository", FakeRepo)
    monkeypatch.setattr(opportunities_router, "advisory_lock", fake_lock)
    monkeypatch.setattr(opportunities_router, "reserve_paid_call", fake_reserve)
    monkeypatch.setattr(opportunities_router, "release_paid_call", fake_release)
    monkeypatch.setattr(opportunities_router, "record_gateway_call", broken_record)
    monkeypatch.setattr(opportunities_router, "AuditService", FakeAudit)

    detail = _step_coro(
        opportunities_router.get_opportunity(
            opp_id,
            refresh=False,
            user=_user("opportunity:read"),
            session=FakeSession(),
            adapter=FakeAdapter(),
        )
    )
    assert detail.detail_error == {"code": "err", "message": "fail"}
    assert "rollback" in events
    assert events.index("rollback") < events.index("audit") < events.index("commit")


def test_html_sanitizer_drops_unused_img_attrs_and_preserves_valid_tags_at_limit() -> None:
    assert "img" not in ALLOWED_ATTRIBUTES
    cleaned, _ = sanitize_html('<img src="https://evil.test/a.png" alt="x" /><p>正文</p>')
    assert "<img" not in cleaned
    assert cleaned == "<p>正文</p>"

    # 连续超长 <a> 标签展开 rel="noopener noreferrer" 后仍不超过上限且不截断在标签中间
    chunk = '<a href="https://example.com">x</a>'
    huge = chunk * (MAX_CONTENT_CHARS // len(chunk) + 5)
    cleaned_huge, _ = sanitize_html(huge)
    assert len(cleaned_huge) <= MAX_CONTENT_CHARS
    assert cleaned_huge.endswith("</a>")

    # 边界前导纯文本 + <a> 标签被 nh3 展开后也不得超出 MAX_CONTENT_CHARS
    for prefix_len in range(MAX_CONTENT_CHARS - 55, MAX_CONTENT_CHARS - 10):
        s = ("a" * prefix_len) + '<a href="https://x.com">b</a>' + ("z" * 100)
        c, _ = sanitize_html(s)
        assert len(c) <= MAX_CONTENT_CHARS
        assert "<a " not in c or c.endswith("</a>") or "</a>" in c


def test_alembic_env_registers_all_orm_model_tables() -> None:
    env_text = (ROOT / "backend" / "alembic" / "env.py").read_text(encoding="utf-8")
    assert "pg_advisory_xact_lock" in env_text

    tree = ast.parse(env_text)
    imported_modules: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("app.modules."):
            for alias in node.names:
                imported_modules.add(f"{node.module}.{alias.name}")

    for mod_name in sorted(imported_modules):
        importlib.import_module(mod_name)

    from app.db.base import Base

    expected = {
        "api_tokens",
        "bid_evaluations",
        "contract_records",
        "intel_watchlist",
        "knowledge_bases",
        "model_configs",
        "notifications",
        "price_quotes",
        "resource_acl",
        "submission_receipt_attachments",
        "webhook_endpoints",
    }
    assert expected <= set(Base.metadata.tables.keys())
    # 确保 alembic/env.py 导入了全部 21 个 ORM 模型模块
    assert len(imported_modules) == 21


def test_pricing_helpers_and_check_licenses_fix() -> None:
    assert money_text(Decimal("12.3")) == "12.30"
    assert money_text(None) is None
    assert rate_text(Decimal("0.12")) == "0.120000"
    assert rate_text(None) is None
    assert rmb_upper(Decimal("10203040.50")) == "壹仟零贰拾万叁仟零肆拾元伍角整"
    assert validate_cost_model_block(
        {
            "direct_rate": "0.5",
            "indirect_rate": "0.1",
            "tax_rate": "0.06",
            "labor_rates": {"开发": "1000"},
        }
    )["labor_rates"] == {"开发": "1000.00"}

    spec = importlib.util.spec_from_file_location(
        "check_licenses", ROOT / "scripts" / "check_licenses.py"
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    violations = mod.check(
        [("pkg-a", "GPL-3.0"), ("pkg-b", "GPL-3.0"), ("pkg-a", "GPL-3.0"), ("pkg-c", "MIT")],
        "backend",
    )
    assert len(violations) == 2
    assert any("pkg-a" in v for v in violations)
    assert any("pkg-b" in v for v in violations)


def test_deploy_manifests_and_shell_scripts_consistency() -> None:
    ext_compose = (ROOT / "deploy" / "external" / "docker-compose.yml").read_text(encoding="utf-8")
    for var in (
        "JWT_SECRET_KEY",
        "MODEL_SECRET_MASTER_KEY",
        "KEEPRISK_API_BASE_URL",
        "KEEPRISK_APP_CODE",
        "LLM_BASE_URL",
        "LLM_API_KEY",
        "LLM_MODEL",
        "JUDGE_BASE_URL",
        "MINIMAX_API_KEY",
        "DEEPSEEK_SEARCH_API_KEY",
        "TRUSTED_PROXY_CIDRS",
    ):
        assert var in ext_compose

    migration_job = (ROOT / "deploy" / "helm" / "bidcopilot" / "templates" / "migration-job.yaml").read_text(encoding="utf-8")
    deployment_yaml = (ROOT / "deploy" / "helm" / "bidcopilot" / "templates" / "deployment.yaml").read_text(encoding="utf-8")
    values_yaml = (ROOT / "deploy" / "helm" / "bidcopilot" / "values.yaml").read_text(encoding="utf-8")
    assert "JWT_SECRET_KEY" in migration_job
    assert "pre-upgrade" in migration_job
    assert "initContainers:" in deployment_yaml
    assert "JWT_SECRET_KEY" in deployment_yaml
    assert "memory: 4Gi" in values_yaml
    assert "proxy-read-timeout" in values_yaml

    backup_sh = (ROOT / "scripts" / "backup.sh").read_text(encoding="utf-8")
    restore_sh = (ROOT / "scripts" / "restore.sh").read_text(encoding="utf-8")
    verify_sh = (ROOT / "scripts" / "verify_restore.sh").read_text(encoding="utf-8")
    for key_name in ("jwt.key", "model-master.key", "minio-root.key"):
        assert key_name in backup_sh
        assert key_name in restore_sh
    assert "POSTGRES_USER:-bidcopilot" in verify_sh
    assert "|| true" not in restore_sh.split("keys.tgz", 1)[1]
    assert 'done &&\n  if [ -n "$keys" ]' not in backup_sh

    for rel in (
        "deploy/allin1/entrypoint.sh",
        "scripts/backup.sh",
        "scripts/restore.sh",
        "scripts/verify_restore.sh",
    ):
        assert b"\r" not in (ROOT / rel).read_bytes()


def test_entrypoint_trusted_proxy_fail_fast_and_validation(tmp_path: Path) -> None:
    entrypoint_path = ROOT / "deploy" / "allin1" / "entrypoint.sh"
    raw_bytes = entrypoint_path.read_bytes()
    assert b"\r" not in raw_bytes
    script = raw_bytes.decode("utf-8")

    # TRUSTED_PROXY_CIDRS 校验与 realip.conf 生成必须早于所有服务启动、迁移与密钥初始化
    realip_pos = script.index("TRUSTED_PROXY_CIDRS")
    demo_guard_pos = script.index("BIDCOPILOT_SEED_DEMO=1 requires BIDCOPILOT_DEMO_PASSWORD")
    for later_marker in (
        "minio-root.key",
        "pg_ctl",
        "redis-server",
        "minio server",
        "alembic upgrade head",
        "uvicorn app.main:app",
        "next start",
        "nginx -g",
    ):
        later_pos = script.index(later_marker)
        assert realip_pos < later_pos, f"TRUSTED_PROXY_CIDRS must precede {later_marker}"
        assert demo_guard_pos < later_pos, f"demo password check must precede {later_marker}"

    match = re.search(r"<<'PYEOF'\n(.*?)\nPYEOF", script, re.DOTALL)
    assert match is not None
    validator_code = match.group(1)

    conf_path = tmp_path / "realip.conf"

    def run_validator(cidrs: str) -> subprocess.CompletedProcess[str]:
        env = dict(os.environ)
        env["TRUSTED_PROXY_CIDRS"] = cidrs
        return subprocess.run(
            [sys.executable, "-c", validator_code, str(conf_path)],
            env=env,
            capture_output=True,
            text=True,
        )

    res_multi = run_validator("10.0.0.0/8, 172.16.0.0/12")
    assert res_multi.returncode == 0, res_multi.stderr
    assert conf_path.read_text(encoding="utf-8") == (
        "set_real_ip_from 10.0.0.0/8;\n"
        "set_real_ip_from 172.16.0.0/12;\n"
        "real_ip_header X-Forwarded-For;\n"
        "real_ip_recursive on;\n"
    )

    res_v6 = run_validator("::1, 2001:db8::/32,")
    assert res_v6.returncode == 0, res_v6.stderr
    assert conf_path.read_text(encoding="utf-8") == (
        "set_real_ip_from ::1;\n"
        "set_real_ip_from 2001:db8::/32;\n"
        "real_ip_header X-Forwarded-For;\n"
        "real_ip_recursive on;\n"
    )

    res_empty = run_validator(" ,  , ")
    assert res_empty.returncode == 0, res_empty.stderr
    assert conf_path.read_text(encoding="utf-8") == ""

    conf_path.write_text("sentinel\n", encoding="utf-8")
    for bad in (
        "deadbeef",
        "999.999.999.999",
        "10.0.0.1/33",
        "::1/129",
        "10.0.0.0/255.255.255.0",
        "10.0.0.1 24",
        "10.0.0.1\nevil",
        "10.0.0.1;allow_all",
        "fe80::1%eth0",
    ):
        res_bad = run_validator(bad)
        assert res_bad.returncode != 0, f"expected rejection for {bad!r}"
        assert "invalid TRUSTED_PROXY_CIDRS entry" in res_bad.stderr
        assert conf_path.read_text(encoding="utf-8") == "sentinel\n"


def test_round3_audit_hardening(monkeypatch) -> None:
    from pydantic import ValidationError

    from app.modules.assets.access import can_read_org, visibility_filter
    from app.modules.assets.models import Qualification
    from app.modules.company_intel.intel_router import DueDiligenceRequest
    from app.modules.identity.schemas import UserCreateRequest

    # 1) DueDiligenceRequest.sections 上限校验
    with pytest.raises(ValidationError):
        DueDiligenceRequest(ent_name="测试企业", sections="a" * 401)

    # 2) visibility_filter 与 can_read_org 对部门 asset:write 与 managed_org_unit_ids 对称
    org_id = uuid4()
    org_writer = _user(org_capabilities=((org_id, ("asset:write",)),))
    assert can_read_org(org_writer, org_id) is True
    sql = str(visibility_filter(org_writer, Qualification).compile(compile_kwargs={"literal_binds": True}))
    assert org_id.hex in sql or str(org_id) in sql

    # 3) create_user 拒绝空白 display_name 且并发 IntegrityError 转 ConflictError
    creator = _user("user:manage", "role:read", "role:assign")
    with pytest.raises(ValidationAppError, match="姓名不能为空"):
        _step_coro(
            users_service.create_user(
                SimpleNamespace(),
                creator,
                UserCreateRequest(
                    email="a@example.com",
                    password="Password123!",
                    display_name="   ",
                    role_codes=["bid_engineer"],
                ),
            )
        )

    from contextlib import asynccontextmanager

    import app.modules.quota.policy as quota_policy

    async def no_seat_limit(*_args: Any, **_kwargs: Any) -> None:
        return None

    @asynccontextmanager
    async def no_seat_guard(*_args: Any, **_kwargs: Any):
        yield

    async def fake_assignable(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        return {"bid_engineer": SimpleNamespace(id=uuid4(), permissions=["project:read"])}

    monkeypatch.setattr(quota_policy, "enforce_seat_limit", no_seat_limit)
    monkeypatch.setattr(quota_policy, "seat_creation_guard", no_seat_guard)
    monkeypatch.setattr(users_service, "_assignable_roles", fake_assignable)
    monkeypatch.setattr(users_service, "_ensure_role_ceiling", lambda *_a, **_kw: None)

    class UserConflictSession:
        def __init__(self) -> None:
            self.rolled_back = False

        async def execute(self, _stmt: Any) -> Any:
            return SimpleNamespace(scalar_one_or_none=lambda: None)

        def add(self, _row: Any) -> None:
            return None

        async def flush(self) -> None:
            raise IntegrityError("stmt", {}, Exception("duplicate email"))

        async def rollback(self) -> None:
            self.rolled_back = True

    ucs = UserConflictSession()
    with pytest.raises(ConflictError, match="邮箱已被使用"):
        _step_coro(
            users_service.create_user(
                ucs,
                creator,
                UserCreateRequest(
                    email="a@example.com",
                    password="Password123!",
                    display_name="张三",
                    role_codes=["bid_engineer"],
                ),
            )
        )
    assert ucs.rolled_back is True

    # 4) watchlist_service.run_item 在 notify 异常时隔离回滚，不覆盖已提交基线
    item = SimpleNamespace(
        id=uuid4(),
        tenant_id=uuid4(),
        ent_name="测试企业",
        label="测试",
        sections="enforced",
        last_digest={"_risk": "green"},
        last_status=None,
        last_error=None,
        last_checked_at=None,
        created_by=uuid4(),
    )
    session_events: list[str] = []

    class NotifyFailSession:
        async def commit(self) -> None:
            session_events.append("commit")

        async def rollback(self) -> None:
            session_events.append("rollback")

        async def refresh(self, _obj: Any) -> None:
            session_events.append("refresh")

    class FakeAdapter:
        def estimate_units(self, _tool: str, *, sections: str | None = None) -> int:
            return 1

        async def due_diligence(self, *_args: Any, **_kwargs: Any) -> DataResult[dict[str, Any]]:
            return DataResult(
                status=SourceStatus.OK,
                data={
                    "risk_summary": {"overall_level": "red"},
                    "sections": [
                        {
                            "key": "enforced",
                            "status": "ok",
                            "digest": {"has_records": True, "risk_level": "red", "count": 2, "summary": "有被执行"},
                        }
                    ],
                },
                source="keeprisk-mcp",
                fetched_at=datetime.now(UTC),
                charged=True,
                api_calls=1,
                billing_units=1,
            )

    async def fake_reserve(*_args: Any, **_kwargs: Any) -> Any:
        return SimpleNamespace(tenant_id=item.tenant_id, periods=(), amount=1)

    async def fake_release(*_args: Any, **_kwargs: Any) -> None:
        return None

    async def fake_record(*_args: Any, **_kwargs: Any) -> None:
        return None

    class BrokenNotify:
        def __init__(self, _s: Any) -> None:
            pass

        async def notify(self, **_kwargs: Any) -> None:
            raise RuntimeError("smtp down")

    monkeypatch.setattr(watchlist_service, "reserve_paid_call", fake_reserve)
    monkeypatch.setattr(watchlist_service, "release_paid_call", fake_release)
    monkeypatch.setattr(watchlist_service, "record_gateway_call", fake_record)
    monkeypatch.setattr(watchlist_service, "NotificationService", BrokenNotify)

    updated_item, _ = _step_coro(
        watchlist_service.run_item(NotifyFailSession(), item, FakeAdapter())
    )
    assert updated_item.last_status == "ok"
    assert updated_item.last_digest["_risk"] == "red"
    assert session_events == ["commit", "rollback", "refresh"]

    # 5) check_licenses.py 正确把 pnpm error JSON 识别为未扫描 (None)
    spec = importlib.util.spec_from_file_location(
        "check_licenses", ROOT / "scripts" / "check_licenses.py"
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setattr(mod.shutil, "which", lambda _cmd: "pnpm")
    monkeypatch.setattr(
        mod.subprocess,
        "run",
        lambda *_a, **_kw: SimpleNamespace(
            stdout='{"error":{"code":"ERR_SQLITE_ERROR","message":"unable to open"}}'
        ),
    )
    assert mod.frontend_licenses() is None
