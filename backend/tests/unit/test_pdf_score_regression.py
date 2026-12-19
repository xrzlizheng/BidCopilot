"""真实 PDF 网格：分值只来自有表头证据的列，续页仍能定位到原始行。"""

from io import BytesIO

import pytest
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Table

from app.modules.tender.parser import build_constraint_set, parse_document
from tests.gold_corpus import _pdf_style


def _pdf(pages, *, shaded=False, merged=False, change_width=False):
    output = BytesIO()
    canvas = Canvas(output, pagesize=A4)
    for index, rows in enumerate(pages):
        if shaded:
            canvas.setFillColorRGB(1, 1, 1)
            for y in (0, A4[1] / 2):
                canvas.rect(0, y, A4[0], A4[1] / 2, fill=1, stroke=0)
        widths = [80, 220, 90] if change_width and index else [100, 240, 110]
        table = Table(rows, colWidths=widths if len(rows[0]) == 3 else None)
        style = _pdf_style()
        if merged and index == 0:
            style.add("SPAN", (0, 1), (0, 2))
        table.setStyle(style)
        _, height = table.wrapOn(canvas, *A4)
        table.drawOn(canvas, 65, 65 if not index else A4[1] - height - 65)
        canvas.showPage()
    canvas.save()
    return parse_document(output.getvalue(), "评分表.pdf")


def test_wrapped_header_and_merged_items_retain_each_row_and_cross_page_evidence():
    parsed = _pdf([
        [
            ["评审\n因素", "评标要点及说明", "分\n值"],
            ["服务\n团队（7分）", "1、经理满足要求，得2分", "2"],
            ["", "2、工程师满足 GB/T 12345-2030 要求", "5"],
            ["运营\n方案", "提供技术方案，须涵盖", "8"],
        ],
        [
            ["（8分）", "运营与应急计划。", ""],
            ["投标报价", "价格按基准值计算，得分保留两位小数", "6.5分"],
        ],
        [["售后服务", "按服务期限评定", "13"]],
    ], shaded=True, merged=True)
    assert not parsed.warnings
    items = build_constraint_set(parsed, {})["scoring_items"]
    assert [i["score"] for i in items] == [2, 5, 8, 6.5, 13]
    assert all(i["item"].startswith("服务团队｜") for i in items[:2])
    assert items[0]["item"] != items[1]["item"]
    assert [i["item"] for i in items[2:]] == ["运营方案", "投标报价", "售后服务"]
    assert "12345-2030" in items[1]["criteria"]
    assert items[2]["criteria"] == "提供技术方案，须涵盖运营与应急计划。"
    assert [i["source_span"]["page"] for i in items] == [1, 1, 1, 2, 3]
    for item in items:
        span = item["source_span"]
        assert span["quote"] == parsed.blocks[span["block_index"]].text
        assert span["quote"] in item["criteria"]
    assert len({i["source_span"]["block_index"] for i in items}) == len(items)
    assert not any("\n" in b.text and "12345" in b.text for b in parsed.blocks)


def test_score_cell_is_not_an_arbitrary_first_number():
    parsed = _pdf([[
        ["评分项", "评分标准", "分值"],
        ["技术指标", "符合技术规范", "GB/T 12"],
        ["评定方法", "见第3章", "3.2条"],
        ["价格分", "按公式计算", "7.5 分"],
    ]])
    assert [(i["item"], i["score"]) for i in build_constraint_set(parsed, {})["scoring_items"]] == [
        ("价格分", 7.5),
    ]


def test_merged_labels_identify_distinct_standards_after_shared_intro():
    parsed = _pdf([[
        ["评分项", "评审标准", "分值"],
        ["质量评价", "产品要求，按照《检测规范》通过鉴定", "1"],
        ["", "产品要求，按照《交付要求》通过鉴定", "2"],
    ]], merged=True)
    items = build_constraint_set(parsed, {})["scoring_items"]
    assert [i["score"] for i in items] == [1, 2]
    assert "检测规范" in items[0]["item"] and "交付要求" in items[1]["item"]


def test_total_in_criteria_is_not_a_subitem_of_previous_factor():
    parsed = _pdf([[
        ["评分项", "评分标准", "分值"],
        ["技术方案", "按方案", "60"],
        ["价格", "报价", "40"],
        ["", "合计", "100"],
    ]])
    items = build_constraint_set(parsed, {})["scoring_items"]
    assert [(i["item"], i["score"]) for i in items] == [("技术方案", 60), ("价格", 40)]


def test_score_column_with_maximum_in_header():
    parsed = _pdf([[
        ["评分项", "评分标准", "分值（满分100分）"],
        ["技术方案", "按方案", "60"],
        ["价格", "报价", "40"],
    ]])
    assert [i["score"] for i in build_constraint_set(parsed, {})["scoring_items"]] == [60, 40]


def test_same_standard_does_not_collapse_distinct_criteria():
    parsed = _pdf([[
        ["评分项", "评分标准", "分值"],
        ["服务能力", "企业具有《质量管理规范》甲级", "10"],
        ["", "团队具有《质量管理规范》乙级", "5"],
    ]], merged=True)
    items = build_constraint_set(parsed, {})["scoring_items"]
    assert [i["score"] for i in items] == [10, 5]
    assert "企业" in items[0]["item"] and "团队" in items[1]["item"]


def test_repeated_identical_row_is_not_renamed_as_a_new_subitem():
    parsed = _pdf([[
        ["评分项", "评分标准", "分值"],
        ["服务能力", "企业具有《质量管理规范》甲级", "10"],
        ["服务能力", "企业具有《质量管理规范》甲级", "10"],
    ]])
    assert [i["score"] for i in build_constraint_set(parsed, {})["scoring_items"]] == [10]


def test_one_column_and_headerless_table_cannot_supply_a_score_column():
    parsed = _pdf([
        [["本项目得分按标准计算"], ["22239-2019 环境标准"]],
        [["说明", "本次分值另行评定", "序号"], ["补充说明", "第4.5条", "1"]],
    ])
    assert not build_constraint_set(parsed, {})["scoring_items"]


@pytest.mark.parametrize("changed", [False, True])
def test_new_header_or_changed_geometry_ends_continuation(changed):
    other = [["租赁费用", "按月结算", "20"]]
    if not changed:
        other.insert(0, ["项目", "说明", "单价"])
    parsed = _pdf([
        [["评分项", "评分标准", "分值"], ["技术评价", "看方案", "12"]],
        other,
    ], change_width=changed)
    assert [i["score"] for i in build_constraint_set(parsed, {})["scoring_items"]] == [12]
