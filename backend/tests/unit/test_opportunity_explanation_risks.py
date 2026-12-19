"""商机解释里的风险提示：中标类公告不该报「预算金额缺失」。"""

from datetime import UTC, datetime
from uuid import uuid4

from app.modules.opportunities.matching import explain_opportunity
from app.modules.opportunities.models import Opportunity


def _opportunity(**overrides) -> Opportunity:
    payload = {
        "tenant_id": uuid4(),
        "source": "demo",
        "source_id": "s1",
        "dedup_key": "k1",
        "title": "某单位设备采购项目",
        "info_type": "tender",
        "detail_status": "list_only",
        "confidence": "high",
        "fetched_at": datetime.now(UTC),
        "industry": [],
    }
    payload.update(overrides)
    return Opportunity(**payload)


def test_tender_without_budget_reports_missing_budget() -> None:
    result = explain_opportunity([], _opportunity())
    assert "预算金额缺失" in result["risks"]


def test_award_without_budget_does_not_report_missing_budget() -> None:
    result = explain_opportunity([], _opportunity(info_type="award"))
    assert "预算金额缺失" not in result["risks"]
