"""项目详情的只读派生字段 source_industry。"""

from app.modules.projects.schemas import ProjectResponse


def _payload(**overrides) -> dict:
    base = {
        "id": "11111111-1111-1111-1111-111111111111",
        "opportunity_id": None,
        "company_id": None,
        "name": "某项目",
        "code": "P-1",
        "buyer": "某局",
        "status": "active",
        "bid_deadline": None,
        "decision_status": None,
        "decision_json": {},
        "created_at": "2026-12-12T00:00:00Z",
    }
    base.update(overrides)
    return base


def test_source_industry_defaults_to_empty() -> None:
    """没有来源商机时必须是空列表，不能编造行业。"""
    response = ProjectResponse.model_validate(
        type("Row", (), {**_payload(), "id": "11111111-1111-1111-1111-111111111111"})()
    )
    assert response.source_industry == []


def test_source_industry_accepts_derived_values() -> None:
    row = type(
        "Row",
        (),
        {
            **_payload(),
            "id": "11111111-1111-1111-1111-111111111111",
            "source_industry": ["IT信息化", "交通"],
        },
    )()
    response = ProjectResponse.model_validate(row)
    assert response.source_industry == ["IT信息化", "交通"]
