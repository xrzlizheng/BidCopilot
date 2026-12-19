"""风险画像只认已选或明确陈述的项目条件，不把问题、模板当答案。"""

import pytest

from app.modules.tender.bid_risks import extract_bid_risks
from app.modules.tender.ocr import OcrPage, OcrResult, OcrTable, parsed_from_ocr
from app.modules.tender.parser import Block, build_constraint_set, parse_document


def _risks(*texts: str) -> dict:
    return extract_bid_risks([Block(index=i, text=text) for i, text in enumerate(texts)])


@pytest.mark.parametrize(
    ("text", "answer"),
    [
        ("本项目是否接受联合体投标：□是 ☑否。", False),
        ("是否接受联合体投标？□是 ☑否", False),
        ("是否接受联合体投标?☑是 □否", True),
        ("是否接受联合体投标？\n□是\n☑否", False),
        ("是否接受联合体投标？是", True),
        ("是否接受联合体投标？", None),
        ("本项目是否接受联合体投标：□是 □否，允许分包：☑否 □是。", None),
        ("本项目是否接受联合体投标：□是 □否，允许分包：☑是 □否。", None),
        ("是否接受联合体：□是，允许分包：☑否 □是。", None),
        ("是否接受联合体：☑是 □否，允许分包：□是 ☑否。", True),
        ("是否接受联合体：□是 ☑否，允许分包：☑是 □否。", False),
        ("是否接受联合体：□是\n□否，允许分包：☑是 □否。", None),
        ("是否接受联合体？\n□是 □否，允许分包：☑否 □是。", None),
        ("本项目不接受联合体投标（详见招标文件）。", False),
        ("本项目接受联合体投标(具体要求见第三章)。", True),
        ("本项目不接受联合体投标（如适用）。", None),
        ("本项目不接受联合体投标（详见附件）时，投标人不得为联合体。", None),
        ("是否接受联合体投标（详见前附表）。", None),
        ("□本项目接受联合体投标（详见文件）。", None),
        ("是否接受联合体投标: \uf052否 □是", False),
        ("是否接受联合体：☑是 □否", True),
        ("是否接受联合体：□否 ☑是。☑否", True),
        ("本项目是否接受联合体投标：☑是 □否\n☑否", True),
        ("本项目是否接受联合体投标：□是\n☑否", False),
        ("是否接受联合体：□是 ☑否\n☑是", False),
        ("是否接受联合体：□是 ☑否；☑是", False),
        ("本项目（☑接受 □不接受）联合体投标。", True),
        ("本项目（□接受 ☑不接受）联合体投标。", False),
        ("本项目（接受/不接受）联合体投标。", None),
        ("本项目（不接受）联合体投标。", False),
        ("本项目是否接受联合体投标：□是，须签订协议 ☑否。", False),
        ("本项目是否接受联合体投标：☑是 □否（详见附件）", True),
        ("是否不接受联合体投标：☑是 □否", False),
        ("是否接受联合体投标：□是，□否", None),
        ("本项目专门面向中小企业，本项目不接受联合体投标。", False),
        ("是否接受联合体：☑是 □否，是否允许分包：□是 ☑否。", True),
        ("是否允许联合体投标：□否 √是", True),
        ("本项目是否接受联合体投标：否", False),
        ("是否接受联合体：是", True),
        ("是否接受联合体：□是 □否", None),
        ("是否接受联合体：☑是 ☑否", None),
        ("是否接受联合体：是/否", None),
        ("本项目是否接受联合体投标，详见前附表。", None),
        ("是否接受联合体：待确定", None),
        ("□本项目接受联合体投标", None),
        ("□本项目不接受联合体投标", None),
        ("□不接受联合体投标 ☑接受联合体投标", True),
        ("☑不接受联合体投标 □接受联合体投标", False),
        ("本项目不得以联合体形式投标。", False),
        ("本项目允许供应商以联合体形式参加采购。", True),
        ("如本项目接受联合体投标，需提供协议。", None),
        ("本项目不接受联合体投标时，投标人不得为联合体。", None),
        ("若本项目（包）不接受联合体，则无需提交协议。", None),
        ("接受联合体投标的项目应提供联合协议。", None),
    ],
)
def test_consortium_requires_a_definite_choice(text: str, answer: bool | None) -> None:
    risks = _risks(text)
    assert risks["flags"]["consortium_allowed"] is (answer is True)
    assert ("consortium_rejected" in {i["code"] for i in risks["items"]}) is (answer is False)


@pytest.mark.parametrize(
    ("text", "answer"),
    [
        ("本项目非专门面向中小企业采购。", False),
        ("是否专门面向中小企业？☑是 □否，允许分包：☑否 □是", True),
        ("是否专门面向中小企业？□是 □否，允许分包：☑是 □否", None),
        ("是否专门面向中小企业：□是 □否，其他条件：☑否 □是", None),
        ("本项目专门面向中小企业采购（详见招标文件）。", True),
        ("本项目非专门面向中小企业采购（参见前附表）。", False),
        ("本项目专门面向中小企业采购（待确定）。", None),
        ("如本项目专门面向中小企业采购（详见附件），须提供声明函。", None),
        ("本项目是否专门面向中小企业采购（详见附件）：□是 ☑否。", False),
        ("☑本项目不专门面向中小企业预留采购份额。", False),
        ("本项目不是专门面向中小企业的项目。", False),
        ("☑专门面向中小企业采购 □非专门面向中小企业采购", True),
        ("☑本项目专门面向 ☑中小 □小微企业 采购。", True),
        ("☑本项目专门面向 □小微企业 ☑中小企业 采购。", True),
        ("☑本项目专门面向 ☑中小企业 ☑小微企业 采购。", None),
        ("□本项目专门面向 ☑中小 □小微企业 采购。", None),
        ("☑本项目专门面向 □中小 □小微企业 采购。", None),
        ("是否非专门面向中小企业：☑是 □否", False),
        ("是否专门面向中小企业：□是 □否", None),
        ("是否专门面向中小企业：☑是 ☑否", None),
        ("□本项目不专门面向中小企业采购。☑本项目仅面向中小企业。", True),
        ("本项目是否专门面向中小企业：□是 ☑否。", False),
        ("是否专门面向中小企业采购：☑是 □否", True),
        ("是否专门面向中小企业预留采购份额见第一章。", None),
        ("□专门面向中小企业采购", None),
        ("□本项目不专门面向中小企业", None),
        ("□本项目专门面向 □中小□小微企业 采购。即：相关要求。其中，专门面向中小企业且需预留份额的（如有）", None),
        ("☑本项目预留部分预算专门面向中小企业采购。", None),
        ("如本项目（包）专门面向中小企业采购，须提供《中小企业声明函》。", None),
        ("对于未预留份额专门面向中小企业采购的项目，给予价格扣除。", None),
        ("专门面向中小企业采购的项目，应按要求填写声明函。", None),
    ],
)
def test_sme_negation_scope_and_templates(text: str, answer: bool | None) -> None:
    risks = _risks(text)
    assert risks["flags"]["sme_only"] is (answer is True)
    assert risks["flags"]["sme_unrestricted"] is (answer is False)
    for section in ("items", "must_bring"):
        assert ("sme_only_scope" in {i["code"] for i in risks[section]}) is (answer is True)
        assert "sme_declaration" not in {i["code"] for i in risks[section]}


def test_conflicting_decisions_are_not_project_wide_facts() -> None:
    risks = _risks(
        "☑本项目专门面向中小企业。", "☑本项目不专门面向中小企业。",
        "本项目不接受联合体投标。", "本项目接受联合体投标。",
    )
    assert not risks["flags"]["sme_only"] and not risks["flags"]["sme_unrestricted"]
    assert not risks["flags"]["consortium_allowed"]
    assert not risks["items"] and not risks["must_bring"]


def test_parenthetical_source_ref_keeps_evidence_and_following_requirements() -> None:
    risks = _risks("本项目专门面向中小企业采购（详见附件），须提供《中小企业声明函》。")
    assert {i["code"] for i in risks["items"]} == {"sme_only_scope", "sme_declaration"}
    assert all("（详见附件）" in i["source_span"]["quote"] for i in risks["items"])


@pytest.mark.parametrize("as_single_cell", [False, True])
def test_full_document_uses_answers_not_later_instructions(as_single_cell: bool) -> None:
    lines = [
        "采购事项。" * 60,
        "6.本项目是否接受联合体投标：□是 \uf052否。",
        "☑本项目不专门面向中小企业预留采购份额。",
        "□本项目预留部分采购项目预算专门面向中小企业采购。",
        "5.3.4 本项目是否专门面向中小企业预留采购份额见第一章。",
        "1、如本项目接受联合体投标，且投标人为联合体，应提交协议。",
        "7、本项目不接受联合体投标时，投标人不得为联合体。",
        "（2）如本项目（包）专门面向中小企业采购，须提供《中小企业声明函》。",
        "中小企业声明函（货物）格式",
    ]
    text = "\n".join(lines)
    if as_single_cell:
        risks = _risks(text)
    else:
        risks = build_constraint_set(parse_document(text.encode(), "notice.txt"), {})["bid_risks"]
    assert not risks["flags"]["sme_only"] and risks["flags"]["sme_unrestricted"]
    assert not risks["flags"]["consortium_allowed"]
    assert [i["code"] for i in risks["items"]] == ["consortium_rejected"]
    item = risks["items"][0]
    assert "\uf052否" in item["quote"] == item["source_span"]["quote"]
    assert item["source_span"]["block_index"] == (0 if as_single_cell else 1)
    assert not risks["must_bring"]


def test_selected_positive_terms_survive_unchecked_negatives_and_conditions() -> None:
    risks = _risks(
        "是否接受联合体投标：☑是 □否", "□本项目不接受联合体投标。",
        "本项目不接受联合体投标时，投标人不得为联合体。",
        "☑本项目专门面向中小企业采购，须提供《中小企业声明函》。",
        "如本项目不专门面向中小企业，无需提供《中小企业声明函》。",
    )
    assert risks["flags"]["consortium_allowed"] and risks["flags"]["sme_only"]
    assert not risks["flags"]["sme_unrestricted"]
    assert {i["code"] for i in risks["items"]} == {"sme_only_scope", "sme_declaration"}


def test_ocr_question_answers_stay_in_their_own_row_or_paragraph() -> None:
    parsed = parsed_from_ocr(OcrResult(
        pages=[OcrPage(1, "是否专门面向中小企业：\n□是\n☑否\n其他要求：\n☑是")],
        tables=[OcrTable(1, [["是否接受联合体投标", "□是", "☑否"], ["选项", "☑是"]])],
        provider="mineru", structure_used=True,
    ))
    risks = build_constraint_set(parsed, {})["bid_risks"]
    assert risks["flags"]["sme_unrestricted"] and not risks["flags"]["sme_only"]
    assert not risks["flags"]["consortium_allowed"]
    item = next(i for i in risks["items"] if i["code"] == "consortium_rejected")
    assert item["source_span"]["row"] == 0 and item["source_span"]["col"] == 2


def test_unanswered_question_does_not_use_different_table_row() -> None:
    risks = extract_bid_risks([
        Block(0, "是否接受联合体投标：", "table_cell", table_index=0, row=0, col=0),
        Block(1, "☑是", "table_cell", table_index=0, row=1, col=0),
    ])
    assert not risks["flags"]["consortium_allowed"]
    assert not risks["items"]


def test_negated_question_keeps_polarity_across_ocr_lines() -> None:
    risks = _risks("本项目是否不接受联合体投标：", "☑是", "□否")
    assert not risks["flags"]["consortium_allowed"]
    assert [i["code"] for i in risks["items"]] == ["consortium_rejected"]


def test_ocr_separate_unchecked_box_and_question_cannot_borrow_answer() -> None:
    risks = _risks("是否接受联合体投标：", "□是", "□否", "☑是")
    assert not risks["flags"]["consortium_allowed"]
    assert not risks["items"]


def test_sme_form_or_waiver_alone_is_not_a_blocker() -> None:
    risks = _risks("中小企业声明函（服务）格式", "无需提供《中小企业声明函》。", "□须提交中小企业声明函。")
    assert not risks["items"] and not risks["must_bring"]
