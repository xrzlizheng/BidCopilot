from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.core.errors import ConflictError, ValidationAppError
from app.modules.generation import service
from app.modules.generation.factcheck import COMMITMENT_RULE_VERSION, extract_claims, find_source
from app.modules.generation.models import BidSection

CONTINUITY = "迁移期间保持原档案系统正常运行，不因迁移操作影响原系统的正常使用"


def _commitments(text: str) -> list[str]:
    return [c["claim"] for c in extract_claims(text) if c["claim_type"] == "commitment"]


@pytest.mark.parametrize(
    "statement",
    [
        CONTINUITY,
        "批次实施不影响原档案系统正常运行",
        "不因迁移操作影响原系统的正常使用",
        "切换期间确保业务不中断",
        "完成风险评估后，保证原系统正常运行",
        "评估是否存在风险，确保迁移期间原系统不中断",
        "不要求免费培训，原系统不中断",
        "系统切换期间业务不会中断",
        "升级期间原系统服务不间断",
        "迁移过程中保证数据零丢失",
        "我方提供终身免费维护",
        "提供7×24小时技术支持",
        "接到通知后2小时内到场",
        "接到通知后30分钟内响应",
    ],
)
def test_commitment_keeps_context_and_deduplicates(statement: str) -> None:
    assert _commitments(f"迁移步骤如下。{statement}。\n{statement}；记录操作结果。") == [statement]


@pytest.mark.parametrize(
    "text",
    [
        "我方承诺按照招标文件及合同约定完成交付、培训与售后服务。",
        "我方将逐批迁移、核对和回退，确保每一步迁移操作均可追溯。",
        "迁移期间如出现影响原系统正常运行的情况，则按预案回退。",
        "回退后核对原系统数据与功能是否恢复正常。",
        "评估是否能保持原系统正常运行，尽量不影响正常业务。",
        "讨论能否保持原系统正常运行。",
        "方案能保持原系统正常运行吗？",
        "无法保持原系统正常运行时，启动回退。",
        "不承诺业务不中断，不保证数据零丢失。",
        "如需提供终身免费维护，双方另行协商。",
        "服务承诺\n应急响应流程见本章第二节。",
    ],
)
def test_routine_plans_and_non_assertions_are_not_commitments(text: str) -> None:
    assert _commitments(text) == []


def test_numeric_claim_limit_does_not_hide_commitment() -> None:
    prices = "，".join(f"{n}元" for n in range(210))
    assert _commitments(f"{prices}。{CONTINUITY}。") == [CONTINUITY]


def test_response_minutes_are_not_a_scoring_claim() -> None:
    text = "接到通知后30分钟内响应"
    assert extract_claims(text) == [{"claim": text, "claim_type": "commitment"}]


@pytest.mark.parametrize("clock", ["9点30分", "9时30分", "09 时 30 分", "9:30分"])
def test_clock_minutes_are_not_scores(clock: str) -> None:
    assert extract_claims(f"开标时间：{clock}，技术方案30分。") == [
        {"claim": "30分", "claim_type": "score"}
    ]
    assert extract_claims(clock) == []


@pytest.mark.parametrize(
    ("claim", "quote"),
    [
        ("2小时内响应", "技术要求：12小时内响应。"),
        ("2小时内响应", "技术要求：1.2小时内响应。"),
        ("2小时内响应", "技术要求：2小时内响应仅作示例。"),
        ("原系统不中断", "提供免费培训，不要求原系统不中断。"),
        ("原系统不中断", "不要求原系统不中断，提供免费培训。"),
        ("免费培训，原系统不中断", "免费培训，不要求原系统不中断。"),
    ],
)
async def test_each_obligation_needs_a_complete_affirmative_source(draft, claim, quote) -> None:
    draft.content_text = claim
    session = AsyncMock(add=MagicMock())
    await service._factcheck(
        session, tenant_id=draft.tenant_id, section=draft,
        corpus=[{"source_type": "tender", "quote": quote}],
    )
    assert draft.factcheck_status == "needs_review" and draft.unsourced_count == 1
    assert session.add.call_args.args[0].claim == claim
    with pytest.raises(ValidationAppError, match="人工确认"):
        await _approve(session, draft, False)


def test_affirmative_tender_clause_survives_unrelated_negation() -> None:
    source = {"source_type": "tender", "quote": "不要求原系统不中断，技术要求：2 小时内响应。"}
    assert find_source("2小时内响应", [source], claim_type="commitment") == source


@pytest.fixture
def draft(monkeypatch):
    section = BidSection(
        id=uuid4(), tenant_id=uuid4(), project_id=uuid4(), content_text=CONTINUITY,
        status="draft", factcheck_status="passed", unsourced_count=0, ai_meta={"model": "test"},
    )
    monkeypatch.setattr(service, "get_section", AsyncMock(return_value=section))
    monkeypatch.setattr(service, "get_project", AsyncMock(return_value=SimpleNamespace(status="active")))
    return section


async def _approve(session, section: BidSection, acknowledge: bool) -> None:
    await service.approve_section(
        session, tenant_id=section.tenant_id, section_id=section.id,
        user_id=uuid4(), acknowledge_unsourced=acknowledge,
    )


async def test_unsourced_commitment_requires_acknowledgement_even_with_past_example(draft) -> None:
    session = AsyncMock(add=MagicMock())
    corpus = [
        {"source_type": "knowledge", "quote": CONTINUITY},
        {"source_type": "tender", "quote": "迁移前清点、分批迁移、校验和回退"},
        {"source_type": "tender", "quote": f"不要求{CONTINUITY}。"},
    ]
    await service._factcheck(session, tenant_id=draft.tenant_id, section=draft, corpus=corpus)
    assert draft.factcheck_status == "needs_review" and draft.unsourced_count == 1
    assert draft.traceability_rate == 0
    assert draft.ai_meta["model"] == "test"
    link = session.add.call_args.args[0]
    assert (link.claim_type, link.claim, link.status) == ("commitment", CONTINUITY, "unsourced")
    with pytest.raises(ValidationAppError, match="人工确认"):
        await _approve(session, draft, False)
    session.commit.assert_not_awaited()
    await _approve(session, draft, True)
    assert draft.status == "approved"


async def test_exact_tender_requirement_is_sourced_and_approvable(draft) -> None:
    session = AsyncMock(add=MagicMock())
    corpus = service._constraint_corpus({"scoring_items": [{"text": f"技术要求：{CONTINUITY}。"}]})
    await service._factcheck(session, tenant_id=draft.tenant_id, section=draft, corpus=corpus)
    assert draft.factcheck_status == "passed" and draft.unsourced_count == 0
    session.add.assert_called_once()
    link = session.add.call_args.args[0]
    assert (link.claim_type, link.status, link.source_type) == ("commitment", "sourced", "tender")
    await _approve(session, draft, False)
    assert draft.status == "approved"


async def test_legacy_passed_draft_cannot_skip_recheck_by_acknowledging(draft) -> None:
    session = AsyncMock()
    with pytest.raises(ValidationAppError, match="重新.*事实核查"):
        await _approve(session, draft, True)
    session.commit.assert_not_awaited()
    assert draft.status == "draft"
    draft.content_text = "逐批迁移并记录操作日志。"
    await _approve(session, draft, False)
    assert draft.status == "approved"


@pytest.mark.parametrize(
    ("previous", "keep_approval"),
    [
        ([], False),
        ([("commitment", "sourced", CONTINUITY)], False),
        ([("commitment", "unsourced", "终身免费维护")], False),
        ([("commitment", "unsourced", CONTINUITY)], True),
    ],
)
async def test_recheck_only_keeps_approval_for_reviewed_obligations(draft, previous, keep_approval) -> None:
    draft.status = "approved"
    approved_by = draft.approved_by = uuid4()
    approved_at = draft.approved_at = datetime.now(UTC)
    if previous:
        draft.ai_meta["commitment_rule_version"] = COMMITMENT_RULE_VERSION
        draft.unsourced_count = sum(status == "unsourced" for _, status, _ in previous)
    session = AsyncMock(add=MagicMock(), execute=AsyncMock(return_value=previous))
    await service._factcheck(session, tenant_id=draft.tenant_id, section=draft, corpus=[])
    assert draft.factcheck_status == "needs_review"
    if keep_approval:
        assert (draft.status, draft.approved_by, draft.approved_at) == ("approved", approved_by, approved_at)
    else:
        assert (draft.status, draft.approved_by, draft.approved_at) == ("draft", None, None)
        with pytest.raises(ValidationAppError, match="人工确认"):
            await _approve(session, draft, False)


async def test_recheck_on_frozen_project_preserves_approval_and_evidence(draft, monkeypatch) -> None:
    draft.status = "approved"
    monkeypatch.setattr(service, "get_project", AsyncMock(return_value=SimpleNamespace(status="won")))
    session = AsyncMock()
    with pytest.raises(ConflictError, match="冻结"):
        await service.factcheck_section(session, draft.tenant_id, draft.id)
    session.execute.assert_not_awaited()
    session.commit.assert_not_awaited()
    assert draft.status == "approved"
