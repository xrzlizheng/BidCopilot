from types import SimpleNamespace
from uuid import uuid4

from app.modules.generation.factcheck import extract_claims, find_source, normalize_claim
from app.modules.generation.service import _asset_corpus, _constraint_corpus, _corpus


def test_budget_wan_claim_matches_original_quote() -> None:
    payload = {
        "budget": {
            "amount": "4500000",
            "source_span": {"quote": "采购预算：人民币 450 万元。"},
        }
    }
    corpus = _constraint_corpus(payload)

    assert find_source("450万元", corpus) is not None
    assert find_source("4500000 元", corpus) is not None


def test_extract_claims() -> None:
    claims = extract_claims("报价 1,200,000 元，工期 12 个月，2026年11月10日，40分，PMP-001。")

    types = {claim["claim_type"] for claim in claims}
    assert {"amount", "duration", "date", "score", "standard"} <= types
    assert any(claim["claim"] == "1,200,000 元" for claim in claims)


def test_find_source_normalizes_spacing_and_commas() -> None:
    corpus = [
        {
            "source_type": "tender",
            "source_ref": "budget",
            "quote": "预算金额 1200000 元",
        }
    ]

    source = find_source("1,200,000 元", corpus)

    assert source is not None
    assert source["source_ref"] == "budget"


def test_unsourced_claim_returns_none() -> None:
    assert find_source("999999 元", [{"quote": "预算金额 1200000 元"}]) is None
    assert normalize_claim("1,200,000 元") == "1200000元"


def test_asset_corpus_uses_readable_source_ref() -> None:
    qualification_id = uuid4()
    performance_id = uuid4()
    corpus = _asset_corpus(
        {
            "qualifications": [
                {"id": str(qualification_id), "name": "建筑业企业资质证书", "level": "二级"}
            ],
            "performances": [
                {"id": str(performance_id), "name": "某市政务云运维项目", "amount": "1200000"}
            ],
        }
    )

    refs = {item["source_type"]: item["source_ref"] for item in corpus}
    assert refs["qualifications"] == "建筑业企业资质证书"
    assert refs["performances"] == "某市政务云运维项目"
    assert str(qualification_id) not in {item["source_ref"] for item in corpus}


def test_project_corpus_uses_readable_source_ref() -> None:
    project = SimpleNamespace(
        id=uuid4(),
        name="某市智慧交通数据中台建设项目",
        code="SZJT-2026-0815",
        buyer="某市交通运输局",
    )

    corpus = _corpus(project, {}, {})

    assert corpus[0]["source_type"] == "project"
    assert corpus[0]["source_ref"] == "某市智慧交通数据中台建设项目"
