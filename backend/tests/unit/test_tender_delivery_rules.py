import pytest

from app.modules.tender.parser import build_constraint_set, parse_document

# 原交付复验上传的 TXT，保留行序和同段的两条履约义务。
UPLOAD = """智慧交通系统采购项目招标文件
项目编号：BC-QA-1219
采购人：某市交通运输局
预算金额：人民币480万元
投标截止时间：2027年1月15日 09:30
第一章 资格条件
1. 投标人必须提供有效的营业执照复印件，否则投标无效。
2. 本项目不接受联合体投标。
第二章 评标办法
技术方案（40分）：系统架构完整性。
商务部分（20分）：类似业绩。
价格（40分）：低价优先。
第三章 交付要求
中标人须在合同签订后90日内完成部署。质保期不得少于3年。"""


def _constraints(text: str) -> dict:
    return build_constraint_set(parse_document(text.encode(), "验收招标文件.txt"), {})


def test_upload_keeps_license_for_both_qualification_and_rejection_review() -> None:
    result = _constraints(UPLOAD)
    license_line = UPLOAD.splitlines()[6]
    assert [row["text"] for row in result["reject_clauses"]] == [license_line]
    assert [row["text"] for row in result["substantive_requirements"]] == [
        "中标人须在合同签订后90日内完成部署",
        "质保期不得少于3年",
    ]
    assert [(row["category"], row["text"]) for row in result["qualification_requirements"]] == [
        ("QUALIFICATION", license_line),
    ]
    assert result["qualification_requirements"][0]["source_span"] == result["reject_clauses"][0][
        "source_span"
    ]


def test_upload_scores_keep_original_evidence_but_no_unmatched_parentheses() -> None:
    scores = _constraints(UPLOAD)["scoring_items"]
    assert [(row["item"], row["score"]) for row in scores] == [
        ("技术方案", 40), ("商务部分", 20), ("价格", 40),
    ]
    assert scores[1]["criteria"] == scores[1]["source_span"]["quote"] == "商务部分（20分）：类似业绩。"


def test_text_headings_set_section_context_without_swallowing_inline_requirements() -> None:
    text = """第一章 资格条件
第二章评标办法
类似项目业绩
投标人须具备有效的道路运输经营许可证。
第3章 资格要求
资格要求：投标人须提供近三年不少于2项同类项目合同。
第一节 投标人须具备乙级资质。"""
    parsed = parse_document(text.encode(), "投标人.txt")
    assert [b.text for b in parsed.blocks if b.kind == "heading"] == [
        "第一章 资格条件", "第二章评标办法", "第3章 资格要求",
    ]
    rows = build_constraint_set(parsed, {})["qualification_requirements"]
    assert [(r["category"], r["quantity"], r["level"]) for r in rows] == [
        ("QUALIFICATION", None, None), ("PERFORMANCE", 2, None), ("QUALIFICATION", None, "乙级"),
    ]


@pytest.mark.parametrize(
    "line",
    [
        "商务部分（20分）：类似业绩。",
        "1. 企业资质 ( 12.5 分 )：须提供认证证书。",
        "每提供一份类似项目合同得2分，最高得10分。",
        "具有类似项目业绩可加分。",
        "具有相关业绩，每项加2分。",
        "企业业绩（20分）：每提供一份类似合同得2分。须提供合同复印件。",
        "中标人须在合同签订后90日内完成部署。质保期不得少于3年。",
        "自合同生效之日起30日内完成交付。",
        "投标人须承诺遵守合同约定的质保期。",
        "未提供有效营业执照的投标将被否决。",
        "投标文件应包括营业执照、报价表、技术方案。",
    ],
)
def test_non_qualification_even_without_heading(line: str) -> None:
    assert _constraints(line)["qualification_requirements"] == []


@pytest.mark.parametrize(
    ("line", "category"),
    [
        ("投标人须提交营业执照副本，否则按废标处理。", "QUALIFICATION"),
        ("供应商须提供安全生产许可证。", "QUALIFICATION"),
        ("项目经理须持有注册工程师证书。", "PERSONNEL"),
        ("投标人近五年应完成不少于2项合同金额不低于300万元的类似工程。", "PERFORMANCE"),
        ("投标人须具备类似业绩，以合同签订时间为准。", "PERFORMANCE"),
        ("须提供类似项目合同关键页。", "PERFORMANCE"),
        ("资格审查：投标人须提供不少于2份已履行的承包合同。", "PERFORMANCE"),
        ("投标人信用评分不低于80分。", "CREDIT"),
        ("投标人信用得分不低于80分。", "CREDIT"),
        ("投标人资格要求：资产负债率不得高于70%。", "FINANCE"),
        ("资格审查：投标人须提供近三年营收证明。", "FINANCE"),
        ("资格要求：投标人须提供裁判文书网查询结果。", "CREDIT"),
    ],
)
def test_explicit_qualification_is_retained(line: str, category: str) -> None:
    rows = _constraints(line)["qualification_requirements"]
    assert [(r["category"], r["text"]) for r in rows] == [(category, line)]


def test_independent_clauses_on_one_line_keep_thresholds_and_block_evidence() -> None:
    line = (
        "投标人须持有营业执照。中标人须在合同签订后30日内上线。"
        "投标人须具备至少2项类似项目业绩；每多一项加2分。"
    )
    rows = _constraints(line)["qualification_requirements"]
    assert [(r["category"], r["quantity"], r["text"]) for r in rows] == [
        ("QUALIFICATION", None, "投标人须持有营业执照。"),
        ("PERFORMANCE", 2, "投标人须具备至少2项类似项目业绩；"),
    ]
    assert all(r["source_span"]["quote"] == line for r in rows)


def test_score_parentheses_are_distinct_from_title_and_list_prefix() -> None:
    text = "1. 项目经理（PMP） ( 12.5 分 )：须提供证书。\n技术方案(集成)（30分）；报价：42分。"
    scores = _constraints(text)["scoring_items"]
    assert [(r["item"], r["score"]) for r in scores] == [
        ("项目经理（PMP）", 12.5), ("技术方案(集成)", 30), ("报价", 42),
    ]


def test_score_details_are_not_additional_items_or_qualifications() -> None:
    result = _constraints("企业业绩（20分）：每提供一份类似合同得2分，最高得10分。\n网络架构设计（分值：30分）")
    assert result["qualification_requirements"] == []
    assert [(r["item"], r["score"]) for r in result["scoring_items"]] == [
        ("企业业绩", 20), ("网络架构设计", 30),
    ]


@pytest.mark.parametrize(
    "line",
    [
        "投标人须提交近三年不少于2份同类合同，每增加一份加2分。",
        "投标人须提供至少2份已验收的采购合同。",
        "投标人须提供不少于2份已签署的销售合同。",
        "投标人须具备至少2项类似业绩，超出部分每项加2分。",
        "投标人须具备至少2项类似业绩，其余每项加2分。",
        "投标人须提供至少2项类似项目业绩，中标后提交原件。",
    ],
)
def test_performance_minimum_survives_subsequent_conditions(line: str) -> None:
    result = _constraints(line)
    assert [(r["category"], r["quantity"]) for r in result["qualification_requirements"]] == [
        ("PERFORMANCE", 2),
    ]
    assert result["qualification_requirements"][0]["source_span"]["quote"] == line


def test_qualification_and_its_failure_consequence_are_not_mutually_exclusive() -> None:
    line = "投标人须具备有效营业执照，未提供的投标无效。"
    result = _constraints(line)
    assert [r["text"] for r in result["reject_clauses"]] == [line]
    assert [(r["category"], r["text"]) for r in result["qualification_requirements"]] == [
        ("QUALIFICATION", line),
    ]


def test_scoring_evidence_is_not_a_threshold_even_when_required() -> None:
    result = _constraints("企业业绩（20分）：每提供一份类似合同得2分。须提供合同复印件作为评分依据。")
    assert result["qualification_requirements"] == []
    assert result["substantive_requirements"] == []


def test_explicit_consequence_ends_scoring_context() -> None:
    clause = "必须提供营业执照复印件，否则投标无效。"
    result = _constraints(f"价格（40分）。{clause}")
    assert [r["text"] for r in result["qualification_requirements"]] == [clause]


@pytest.mark.parametrize("prefix", ["", "交付时，"])
def test_delivery_obligation_after_score_in_same_block_is_not_lost(prefix: str) -> None:
    obligation = prefix + "中标人须在合同签订后90日内完成部署"
    line = f"价格（40分）。{obligation}。"
    result = _constraints(line)
    assert result["qualification_requirements"] == []
    assert [r["text"] for r in result["substantive_requirements"]] == [obligation]
    assert result["substantive_requirements"][0]["source_span"]["quote"] == line


def test_total_score_prefix_stays_inside_score_parentheses() -> None:
    result = _constraints("技术方案（共40分）")
    assert [(r["item"], r["score"]) for r in result["scoring_items"]] == [("技术方案", 40)]


def test_independent_award_obligation_after_comma() -> None:
    line = "投标人须具备营业执照，中标人须在合同签订后90日内完成部署。"
    result = _constraints(line)
    assert [r["category"] for r in result["qualification_requirements"]] == ["QUALIFICATION"]
    assert [r["text"] for r in result["substantive_requirements"]] == [
        "投标人须具备营业执照", "中标人须在合同签订后90日内完成部署",
    ]
    assert all(r["source_span"]["quote"] == line for r in result["substantive_requirements"])


@pytest.mark.parametrize("separator", ["", "\n"])
def test_score_evidence_across_text_blocks(separator: str) -> None:
    line = "第二章 评标办法\n企业业绩（20分）：每提供一份类似合同得2分。"
    result = _constraints(line + separator + "须提供合同复印件。")
    assert result["qualification_requirements"] == []
    assert result["substantive_requirements"] == []


def test_separate_score_criteria_keep_original_block_quote() -> None:
    criteria = ["技术方案（40分）：架构", "商务部分（20分）：业绩", "价格（40分）：报价。"]
    line = "；".join(criteria)
    rows = _constraints(line)["scoring_items"]
    assert [r["criteria"] for r in rows] == criteria
    assert all(r["source_span"]["quote"] == line for r in rows)
