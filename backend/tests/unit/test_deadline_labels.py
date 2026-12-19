from datetime import datetime

import pytest

from app.modules.tender.parser import CST, build_constraint_set, parse_document, parsed_bid_deadline


def parse(text: str) -> dict:
    return build_constraint_set(parse_document(text.encode(), "test.txt"), {})


@pytest.mark.parametrize("label", [
    "投标截止时间、开标时间：", "投标截止及开标时间为", "投标文件递交截止时间和开标时间均为",
    "提交投标文件截止时间、开标时间:", "开标时间与投标截止时间：", "投标截止时间（开标时间）：",
    "递交投标文件截止时间及开标时间（北京时间）：",
])
def test_only_explicit_shared_clock_maps_to_both_nodes(label: str) -> None:
    text = label + "2026年12月17日9点30分（北京时间）。"
    result = parse(text)
    events = result["timeline"]
    assert parsed_bid_deadline(events) == datetime(2026, 12, 17, 9, 30, tzinfo=CST)
    assert [e["event"] for e in events] == ["投标截止", "开标"]
    assert all(e["source_span"]["quote"] == text for e in events)
    assert not result["scoring_items"]


@pytest.mark.parametrize("text", [
    "获取招标文件、开标时间：2026年12月17日9点30分。",
    "投标截止时间另行通知，开标时间为2026年12月17日09:30。",
    "投标截止时间、开标时间分别为2026年12月17日09:30和2026年12月18日10:00。",
    "投标截止时间为2026年12月17日，开标时间9点30分。",
    "投标截止时间为2026年12月17日，保证金截止时间9点30分。",
    "投标截止时间：2026年12月17日；开标时间为09:30。",
    "投标截止时间、开标时间：2026年12月17日。",
    "投标截止时间不变，公告发布时间：2026年12月17日10:30。",
    "投标截止时间：2026年12月17日，业务办理时间09:30至12:00。",
    "投标截止时间、开标时间：2026年12月17日9点90分。",
    "投标截止时间为2026年12月17日09:。",
    "投标截止时间、开标时间为自发布之日起7日内。",
    "投标保证金递交截止时间、开标时间：2026年12月17日9点30分。",
    "投标截止时间、开标时间：2026年12月17日9点三十分。",
    "投标截止时间、开标时间：2026年12月17日9点半。",
])
def test_no_clock_inference(text: str) -> None:
    assert parsed_bid_deadline(parse(text)["timeline"]) is None


def test_separate_deadline_and_opening_do_not_share_times() -> None:
    rows = parse("投标截止时间：2026年12月17日 09:00，开标时间：2026年12月17日 09:30。")
    assert [e.get("deadline_at") for e in rows["timeline"]] == [
        "2026-12-17T09:00:00+08:00", "2026-12-17T09:30:00+08:00",
    ]


def test_amended_shared_time_replaces_old_deadline() -> None:
    result = parse("投标截止时间、开标时间由2027年2月10日9点调整为2027年2月8日10点。")
    assert parsed_bid_deadline(result["timeline"]) == datetime(2027, 2, 8, 10, tzinfo=CST)
    assert [r.get("deadline_at") for r in result["timeline"] if r["event"] == "开标"] == [
        "2027-02-08T10:00:00+08:00"
    ]


def test_unrelated_dates_are_not_inherited_from_prior_clause() -> None:
    result = parse("投标截止时间待定，文件发售期从2027年2月8日09:30开始。")
    assert parsed_bid_deadline(result["timeline"]) is None


@pytest.mark.parametrize("label", ["投标截止时间：北京时间", "投标文件递交的截止时间为", "投标截止时间（北京时间）："])
def test_chinese_submission_labels(label: str) -> None:
    result = parse(label + "2026年12月17日09:30分。")
    assert parsed_bid_deadline(result["timeline"]) == datetime(2026, 12, 17, 9, 30, tzinfo=CST)
    assert not result["scoring_items"]


def test_explicit_postponement_supersedes_both_original_events() -> None:
    result = parse("投标截止时间和开标时间：2026年12月17日9点30分，现延期至2026年12月28日9点30分。")
    assert parsed_bid_deadline(result["timeline"]) == datetime(2026, 12, 28, 9, 30, tzinfo=CST)
    assert [r["deadline_at"] for r in result["timeline"] if r["event"] == "开标"] == [
        "2026-12-28T09:30:00+08:00"
    ]


def test_minutes_and_detail_caps_are_not_scoring_items() -> None:
    rows = parse("投标截止时间：2026年12月17日上午9 时 05 分。\n技术方案（30分）。此项最高10分。\n项最高2分。")
    assert [(r["item"], r["score"]) for r in rows["scoring_items"]] == [("技术方案", 30)]


def test_numbered_scoring_titles_are_not_clocks() -> None:
    sample = parse("评分标准\n技术方案 1（10分）\n技术方案 2（20分）\n商务部分 30分\n报价 40分")
    assert [r["score"] for r in sample["scoring_items"]] == [10, 20, 30, 40]


def test_date_only_cannot_turn_into_a_midnight_deadline() -> None:
    assert parsed_bid_deadline([{"event": "投标截止", "deadline_at": "2026-12-21"}]) is None


def test_unrelated_amendment_retains_prior_qualification_decisions() -> None:
    from app.modules.projects.service import _merge_amendment

    earlier = parse("本项目不接受联合体投标。\n本项目专门面向中小企业采购。")
    patch = parse("投标截止时间、开标时间现延期至2099年2月8日10点。")
    updated = _merge_amendment(patch, earlier)
    assert updated["bid_risks"] == earlier["bid_risks"]
    assert parsed_bid_deadline(updated["timeline"]) == datetime(2099, 2, 8, 10, tzinfo=CST)


def test_ocr_heading_noise_and_operating_licence_are_not_personnel() -> None:
    text = """二、申请人的资格要求（须同时满足）
2.落实政府采购政策需满足的资格要求:
2.2其它落实政府采购政策的资格要求（如有）: C
3.本项目的特定资格要求:
3.2 其他特定资格要求:
根据《关于督促互联网网络接入服务企业依法持证经营的通知》，投标人须提供增值电信业务经营许可证复印件。
资格要求：投标人须配备持证工程师。"""
    rows = parse(text)["qualification_requirements"]
    assert [r["category"] for r in rows] == ["QUALIFICATION", "PERSONNEL"]


@pytest.mark.parametrize("line", [
    "第三章 资格审查........................................22",
    "二、资格审查要求", "第六条 主要人员要求", "3.项目主要人员要求",
    "19.1 见第三章《资格审查》。", "供应商使用CA数字证书或电子营业执照登录交易平台。",
    "电子营业执照服务热线", "评审专家须符合财政部关于信用记录的规定。",
    "投标人应制定人员培训方案。", "4.乙方应保证为甲方提供具备相应资质的人员。",
    "在工作人员范围内，对乙方其他人员严格保密。", "如联合体中有同类资质的供应商按照协议执行。",
    "资格审查合格的投标人不足3家的，不进行评标。", "1. 开标结束后，采购人将按资格审查要求审查。",
])
def test_headings_platform_instructions_and_contracts_are_not_gates(line: str) -> None:
    assert not parse(line)["qualification_requirements"]


def test_access_instructions_do_not_suppress_real_licence_requirements() -> None:
    result = parse("供应商须提交有效的电子营业执照复印件至采购平台。\n投标人应配备具有专业资质的工作人员。")
    assert [i["category"] for i in result["qualification_requirements"]] == ["QUALIFICATION", "PERSONNEL"]


def test_annotated_clock_and_verification_note_preserve_effective_requirements() -> None:
    sample = parse(
        "投标文件递交的截止时间（投标截止时间，下同）为2026年12月17日09时30分。\n"
        "投标人须具有建筑工程施工总承包资质，采购人将核验原件。"
    )
    assert parsed_bid_deadline(sample["timeline"]) == datetime(2026, 12, 17, 9, 30, tzinfo=CST)
    assert [item["category"] for item in sample["qualification_requirements"]] == ["QUALIFICATION"]
