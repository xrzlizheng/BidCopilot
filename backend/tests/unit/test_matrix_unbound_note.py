"""评分矩阵风险提示：只在真的需要比对资产、且未绑定企业时才加前缀。"""

from app.modules.projects.matching import match_scoring_item, matrix_risk_note


def test_bound_project_keeps_missing_evidence_note() -> None:
    matched = match_scoring_item("项目业绩", "近三年同类项目", {})
    assert matched["coverage_status"] == "missing"
    note = matrix_risk_note(matched["risk_note"], assets_bound=True)
    assert "缺少证据" in note
    assert "未绑定投标企业" not in note


def test_unbound_project_prefixes_real_reason_when_assets_needed() -> None:
    matched = match_scoring_item("项目业绩", "近三年同类项目", {})
    note = matrix_risk_note(
        matched["risk_note"], assets_bound=False, needs_assets=True
    )
    assert note.startswith("项目未绑定投标企业，未比对资产库")
    assert "缺少证据" in note


def test_unbound_project_without_asset_need_keeps_note_clean() -> None:
    # 「技术方案」这类项本来就不需要企业资产证据，不该挂未绑定企业的提示。
    matched = match_scoring_item("技术方案", "总体架构", {})
    assert matched["coverage_status"] == "covered"
    note = matrix_risk_note(
        matched["risk_note"], assets_bound=False, needs_assets=False
    )
    assert "未绑定投标企业" not in (note or "")


def test_unbound_project_without_detail_note() -> None:
    assert (
        matrix_risk_note(None, assets_bound=False, needs_assets=True)
        == "项目未绑定投标企业，未比对资产库"
    )
    assert matrix_risk_note(None, assets_bound=True, needs_assets=True) is None
