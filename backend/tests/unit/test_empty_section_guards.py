"""空章节的事实核查与审批必须被拒绝（否则空白章节能一路走到导出）。"""

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.errors import ValidationAppError
from app.modules.generation.models import BidSection
from app.modules.generation.service import approve_section, factcheck_section


class _NoopSession:
    """只覆盖 approve 前置校验所需的最小接口；不应真的写库。"""

    async def commit(self):  # pragma: no cover - 校验失败不会走到这里
        raise AssertionError("should not commit")

    async def refresh(self, _obj):  # pragma: no cover
        raise AssertionError("should not refresh")


def _section(content: str) -> BidSection:
    return BidSection(
        id=uuid4(),
        tenant_id=uuid4(),
        project_id=uuid4(),
        title="技术方案响应",
        content_text=content,
        content_json=[],
        status="draft",
        factcheck_status="pending",
        generation_mode="rules",
        order_index=1,
        created_at=datetime.now(UTC),
    )


@pytest.mark.asyncio
async def test_approve_rejects_empty_section(monkeypatch) -> None:
    section = _section("   ")

    async def fake_get_section(*_args, **_kwargs):
        return section

    async def fake_get_project(*_args, **_kwargs):
        return SimpleNamespace(id=section.project_id, status="active")

    monkeypatch.setattr(
        "app.modules.generation.service.get_section", fake_get_section
    )
    monkeypatch.setattr(
        "app.modules.generation.service.get_project", fake_get_project
    )
    with pytest.raises(ValidationAppError) as excinfo:
        await approve_section(
            _NoopSession(),
            tenant_id=section.tenant_id,
            section_id=section.id,
            user_id=uuid4(),
            acknowledge_unsourced=True,
        )
    assert "还没有正文" in str(excinfo.value)


@pytest.mark.asyncio
async def test_factcheck_rejects_empty_section(monkeypatch) -> None:
    section = _section("")

    async def fake_get_section(*_args, **_kwargs):
        return section

    monkeypatch.setattr(
        "app.modules.generation.service.get_section", fake_get_section
    )
    with pytest.raises(ValidationAppError) as excinfo:
        await factcheck_section(_NoopSession(), section.tenant_id, section.id)
    assert "还没有正文" in str(excinfo.value)
