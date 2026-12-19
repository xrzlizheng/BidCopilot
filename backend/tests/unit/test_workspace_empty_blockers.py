"""工作区阻断项：空章节必须计入「生成与核查」阻断。"""

from datetime import UTC, datetime
from uuid import uuid4

from app.modules.generation.models import BidSection
from app.modules.knowledge.service import build_produce_blockers


def _section(content: str, status: str = "draft", order: int = 1) -> BidSection:
    return BidSection(
        id=uuid4(),
        tenant_id=uuid4(),
        project_id=uuid4(),
        title=f"章节{order}",
        content_text=content,
        content_json=[],
        status=status,
        factcheck_status="pending",
        generation_mode="rules",
        order_index=order,
        created_at=datetime.now(UTC),
    )


def test_no_sections_reports_missing_outline_first() -> None:
    assert build_produce_blockers([]) == ["尚未生成章节"]


def test_empty_sections_surface_as_blocker() -> None:
    blockers = build_produce_blockers([_section(""), _section("正文", order=2)])
    assert any("章节还没有正文" in item for item in blockers), blockers


def test_all_written_and_approved_has_no_blockers() -> None:
    blockers = build_produce_blockers(
        [_section("正文", status="approved"), _section("正文", "approved", 2)]
    )
    assert blockers == []


def test_written_but_unapproved_reports_approval_gap() -> None:
    blockers = build_produce_blockers([_section("正文")])
    assert blockers == ["尚无审批通过的章节"]
