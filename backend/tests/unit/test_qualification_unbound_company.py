"""未绑定投标企业的资格预审必须说明「未比对」，而不是「资产库未找到」。"""

from datetime import date

from app.modules.projects.matching import qualification_matches

REQS = [
    {"category": "QUALIFICATION", "text": "具备信息系统集成及服务资质二级及以上", "level": "二级"},
    {"category": "PERSONNEL", "text": "项目经理须具备 PMP 证书", "quantity": 1},
    {"category": "PERFORMANCE", "text": "近三年至少 1 个同类项目", "quantity": 1},
    {"category": "CREDIT", "text": "未被列入失信被执行人", "quantity": 0},
]


def test_unbound_company_reports_not_compared() -> None:
    results = qualification_matches(REQS, {}, date(2026, 12, 18), assets_bound=False)
    reasons = [row["reason"] for row in results]
    assert all("未绑定投标企业" in reason for reason in reasons), reasons
    assert all("未找到" not in reason for reason in reasons), reasons
    assert {row["status"] for row in results} == {"UNKNOWN"}


def test_bound_company_keeps_original_wording() -> None:
    results = qualification_matches(REQS, {}, date(2026, 12, 18))
    reasons = [row["reason"] for row in results]
    assert any("资产库未找到匹配资质" in reason for reason in reasons), reasons
    assert all("未绑定投标企业" not in reason for reason in reasons), reasons
