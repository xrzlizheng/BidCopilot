"""格式检查文案：未设置字体/字号时要说明「未选格式模板」的成因，而不是笼统说不一致。"""

from docx import Document

from app.modules.compliance.engine import _check_format_font, _check_format_size
from app.modules.compliance.registry import Rule


def _rule(rule_id: str) -> Rule:
    return Rule(
        rule_id=rule_id,
        name="格式检查",
        category="format",
        type="format",
        severity="soft",
        expect="",
        basis="",
        auto_fixable=False,
        needs_review=False,
    )


def _context(document: Document, expect_text: str) -> object:
    class _Ctx:
        docx_document = document
        payload = {"format_rules": [{"expect": {"text": expect_text}}]}
        identities: list[str] = []

    return _Ctx()


def _docx() -> Document:
    document = Document()
    document.add_paragraph("正文内容")
    return document


def test_font_missing_reports_template_cause() -> None:
    findings = _check_format_font(
        _rule("FORMAT-FONT-001"), _context(_docx(), "正文字体使用宋体")
    )
    assert len(findings) == 1
    assert "未设置字体" in findings[0]["message"]
    assert "格式模板" in findings[0]["message"]


def test_size_missing_reports_template_cause() -> None:
    findings = _check_format_size(
        _rule("FORMAT-SIZE-001"), _context(_docx(), "正文字号小四")
    )
    assert len(findings) == 1
    assert "未设置字号" in findings[0]["message"]
    assert "格式模板" in findings[0]["message"]
