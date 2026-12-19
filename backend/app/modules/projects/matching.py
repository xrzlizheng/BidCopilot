import re
from datetime import date
from typing import Any

from app.core.time import business_today

LEVEL_RANK = {
    "甲级": 5,
    "一级": 5,
    "A级": 5,
    "乙级": 4,
    "二级": 4,
    "B级": 4,
    "丙级": 3,
    "三级": 3,
    "C级": 3,
    "四级": 2,
}
ASSET_LABELS = {
    "qualifications": "资质",
    "personnel": "人员",
    "performances": "业绩",
    "credits": "信用",
}


def _norm(value: str | None) -> str:
    return re.sub(r"\s+", "", value or "").lower()


def _asset_text(asset: dict[str, Any]) -> str:
    return " ".join(str(asset.get(key) or "") for key in ("name", "cert_type", "level", "status"))


def shares_keyword(left: str | None, right: str | None) -> bool:
    left_norm = _norm(left)
    right_norm = _norm(right)
    if not left_norm or not right_norm:
        return False
    if left_norm in right_norm or right_norm in left_norm:
        return True
    for token in re.findall(r"[a-z0-9]{2,}", left_norm):
        if token in right_norm:
            return True
    for index in range(max(0, len(left_norm) - 2)):
        if left_norm[index : index + 3] in right_norm:
            return True
    return False


def evidence_kinds(item: str, criteria: str | None) -> list[str]:
    text = f"{item} {criteria or ''}"
    kinds: list[str] = []
    if any(keyword in text for keyword in ("资质", "认证", "证书", "等级")):
        kinds.append("qualifications")
    if any(keyword in text for keyword in ("人员", "项目经理", "团队", "工程师", "持证")):
        kinds.append("personnel")
    if any(keyword in text for keyword in ("业绩", "案例", "合同", "项目经验")):
        kinds.append("performances")
    if any(keyword in text for keyword in ("信用", "失信", "违法")):
        kinds.append("credits")
    return kinds


def matrix_risk_note(
    note: str | None, *, assets_bound: bool, needs_assets: bool = True
) -> str | None:
    """评分矩阵的风险提示：未绑定投标企业且该项确实需要资产证据时，先说明「未比对」。"""
    if assets_bound or not needs_assets:
        return note
    prefix = "项目未绑定投标企业，未比对资产库"
    return f"{prefix}；{note}" if note else prefix


def match_scoring_item(item: str, criteria: str | None, assets: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    kinds = evidence_kinds(item, criteria)
    matched: list[dict[str, Any]] = []
    missing: list[str] = []
    text = f"{item} {criteria or ''}"
    for kind in kinds:
        if kind == "performances":
            candidates = list(assets.get(kind, []))
        else:
            candidates = [
                asset for asset in assets.get(kind, []) if shares_keyword(_asset_text(asset), text)
            ]
        for asset in candidates[:5]:
            matched.append({"kind": kind, "id": asset["id"], "name": asset["name"]})
        if not candidates:
            missing.append(ASSET_LABELS[kind])

    if not kinds:
        coverage = "covered"
        risk_note = "无需企业资产证据，需在章节中逐条响应评分标准。"
    elif missing and not matched:
        coverage = "missing"
        risk_note = f"缺少证据：{'、'.join(missing)}"
    elif missing:
        coverage = "partial"
        risk_note = f"部分证据缺失：{'、'.join(missing)}"
    else:
        coverage = "covered"
        risk_note = None

    matched_names = "、".join(asset["name"] for asset in matched[:3])
    strategy = "按评分标准逐条响应"
    if matched_names:
        strategy += f"，引用企业资产：{matched_names}"
    if missing:
        strategy += f"；需补齐：{'、'.join(missing)}"

    return {
        "evidence_required": [ASSET_LABELS[kind] for kind in kinds],
        "matched_assets": matched,
        "missing_evidence": missing,
        "coverage_status": coverage,
        "response_strategy": strategy,
        "risk_note": risk_note,
    }


def _level_rank(level: str | None) -> int | None:
    if not level:
        return None
    for key, rank in LEVEL_RANK.items():
        if key in level:
            return rank
    return None


def _parse_date(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


_STATUS_PRIORITY = {"PASS": 2, "UNKNOWN": 1, "FAIL": 0}


def _evaluate_qualification_candidate(
    requirement: dict[str, Any], candidate: dict[str, Any], effective_deadline: date
) -> tuple[tuple[int, int, int], str, str, list[Any]]:
    expires = _parse_date(candidate.get("valid_to"))
    actual_rank = _level_rank(candidate.get("level"))
    expiry_ord = expires.toordinal() if expires is not None else 0
    rank_score = actual_rank if actual_rank is not None else -1
    if expires is None:
        return (
            (_STATUS_PRIORITY["UNKNOWN"], rank_score, expiry_ord),
            "UNKNOWN",
            "证书有效期缺失",
            [candidate["id"]],
        )
    if expires < effective_deadline:
        return (
            (_STATUS_PRIORITY["FAIL"], rank_score, expiry_ord),
            "FAIL",
            "证书已过期",
            [candidate["id"]],
        )
    required_rank = _level_rank(requirement.get("level"))
    if required_rank is not None and actual_rank is None:
        return (
            (_STATUS_PRIORITY["UNKNOWN"], rank_score, expiry_ord),
            "UNKNOWN",
            "资质等级无法比较",
            [candidate["id"]],
        )
    if required_rank is not None and actual_rank is not None and actual_rank < required_rank:
        return (
            (_STATUS_PRIORITY["FAIL"], rank_score, expiry_ord),
            "FAIL",
            "资质等级不足",
            [candidate["id"]],
        )
    return (
        (_STATUS_PRIORITY["PASS"], rank_score, expiry_ord),
        "PASS",
        "资质匹配且有效期覆盖",
        [candidate["id"]],
    )


def _evaluate_personnel_candidate(
    candidate: dict[str, Any], effective_deadline: date
) -> tuple[tuple[int, int, int], str, str, list[Any]]:
    expires = _parse_date(candidate.get("valid_to"))
    actual_rank = _level_rank(candidate.get("level"))
    expiry_ord = expires.toordinal() if expires is not None else 0
    rank_score = actual_rank if actual_rank is not None else -1
    if expires is None:
        return (
            (_STATUS_PRIORITY["UNKNOWN"], rank_score, expiry_ord),
            "UNKNOWN",
            "人员证书有效期缺失",
            [candidate["id"]],
        )
    if expires < effective_deadline:
        return (
            (_STATUS_PRIORITY["FAIL"], rank_score, expiry_ord),
            "FAIL",
            "人员证书已过期",
            [candidate["id"]],
        )
    return (
        (_STATUS_PRIORITY["PASS"], rank_score, expiry_ord),
        "PASS",
        "人员证书匹配且有效",
        [candidate["id"]],
    )


def qualification_matches(
    requirements: list[dict[str, Any]],
    assets: dict[str, list[dict[str, Any]]],
    deadline: date | None,
    *,
    assets_bound: bool = True,
) -> list[dict[str, Any]]:
    """按招标文件的资格要求比对资产库。

    ``assets_bound=False`` 表示项目还没绑定投标企业：此时资产库是空的，
    不能报成「资产库未找到匹配资质」（会让人以为资质台账缺东西），
    必须明确告知是"未绑定企业、无从比对"。
    """
    empty_reason = (
        "资产库未找到匹配资质"
        if assets_bound
        else "项目未绑定投标企业，未比对资产库"
    )
    empty_personnel_reason = (
        "资产库未找到匹配人员"
        if assets_bound
        else "项目未绑定投标企业，未比对资产库"
    )
    effective_deadline = deadline or business_today()
    results: list[dict[str, Any]] = []
    for index, requirement in enumerate(requirements):
        category = requirement.get("category", "OTHER")
        text = requirement.get("text") or requirement.get("name") or ""
        base = {
            "requirement_index": index,
            "category": category,
            "text": text,
            "level": requirement.get("level"),
            "quantity": requirement.get("quantity"),
            "source_span": requirement.get("source_span"),
        }
        if category == "QUALIFICATION":
            candidates = [
                asset
                for asset in assets.get("qualifications", [])
                if shares_keyword(asset.get("name"), text)
            ]
            if not candidates:
                results.append({**base, "status": "UNKNOWN", "reason": empty_reason, "matched_asset_ids": []})
                continue
            _, best_status, best_reason, best_ids = max(
                (
                    _evaluate_qualification_candidate(requirement, candidate, effective_deadline)
                    for candidate in candidates
                ),
                key=lambda item: item[0],
            )
            results.append(
                {**base, "status": best_status, "reason": best_reason, "matched_asset_ids": best_ids}
            )
        elif category == "PERSONNEL":
            candidates = [
                asset
                for asset in assets.get("personnel", [])
                if shares_keyword(asset.get("cert_type") or asset.get("name"), text)
                or shares_keyword(asset.get("name"), text)
            ]
            if not candidates:
                results.append({**base, "status": "UNKNOWN", "reason": empty_personnel_reason, "matched_asset_ids": []})
                continue
            _, best_status, best_reason, best_ids = max(
                (
                    _evaluate_personnel_candidate(candidate, effective_deadline)
                    for candidate in candidates
                ),
                key=lambda item: item[0],
            )
            results.append(
                {**base, "status": best_status, "reason": best_reason, "matched_asset_ids": best_ids}
            )
        elif category == "PERFORMANCE":
            candidates = list(assets.get("performances", []))
            quantity = requirement.get("quantity") or 1
            if not candidates:
                results.append(
                    {
                        **base,
                        "status": "UNKNOWN",
                        "reason": "资产库未找到匹配业绩" if assets_bound else empty_reason.replace("资质", "业绩"),
                        "matched_asset_ids": [],
                    }
                )
            elif len(candidates) < quantity:
                results.append(
                    {
                        **base,
                        "status": "FAIL",
                        "reason": f"业绩数量不足（要求 {quantity}，找到 {len(candidates)}）",
                        "matched_asset_ids": [candidate["id"] for candidate in candidates],
                    }
                )
            else:
                results.append(
                    {
                        **base,
                        "status": "PASS",
                        "reason": "业绩数量满足要求",
                        "matched_asset_ids": [candidate["id"] for candidate in candidates],
                    }
                )
        elif category == "CREDIT":
            candidates = [
                asset
                for asset in assets.get("credits", [])
                if shares_keyword(asset.get("name"), text)
            ]
            if not candidates:
                results.append(
                    {
                        **base,
                        "status": "UNKNOWN",
                        "reason": "资产库未找到信用记录" if assets_bound else empty_reason.replace("资质", "信用记录"),
                        "matched_asset_ids": [],
                    }
                )
                continue
            statuses = " ".join(str(asset.get("status") or "") for asset in candidates)
            if any(keyword in statuses for keyword in ("异常", "失信", "违法", "注销")):
                results.append({**base, "status": "FAIL", "reason": "信用记录存在异常", "matched_asset_ids": [c["id"] for c in candidates]})
            elif "正常" in statuses:
                results.append({**base, "status": "PASS", "reason": "信用记录正常", "matched_asset_ids": [c["id"] for c in candidates]})
            else:
                results.append({**base, "status": "UNKNOWN", "reason": "信用状态无法判断", "matched_asset_ids": [c["id"] for c in candidates]})
        else:
            results.append({**base, "status": "UNKNOWN", "reason": "该要求类型暂不支持自动判定", "matched_asset_ids": []})
    return results


def asset_coverage(matrix: list[dict[str, Any]]) -> list[str]:
    """无需资产的评分项由正文响应，不计入资产覆盖率。"""
    return [
        row["coverage_status"] for row in matrix
        if not (row["coverage_status"] == "covered" and row.get("evidence_required") == []
                and not row.get("matched_assets"))
    ]


def legacy_decision_payload(
    qualifications: list[dict[str, Any]],
    matrix: list[dict[str, Any]],
    vetoes: list[dict[str, Any]] | None = None,
    *,
    deadline_known: bool = True,
) -> dict[str, Any]:
    """旧版 Bid-No-Bid 口径（资格 + 评分证据覆盖），仅作为决策引擎的 legacy 兼容模式。

    ``vetoes`` 由调用方从完整决策引擎取得（如投标截止已过、专门面向中小企业而本企业非中小企业）。
    硬否决与评分无关：只要存在就是 No-Go，不允许因为 legacy 只看两维而给出可投结论。
    """
    passed = sum(1 for item in qualifications if item["status"] == "PASS")
    failed = sum(1 for item in qualifications if item["status"] == "FAIL")
    unknown = sum(1 for item in qualifications if item["status"] == "UNKNOWN")
    coverage = asset_coverage(matrix)
    covered = coverage.count("covered")
    partial = coverage.count("partial")
    missing = coverage.count("missing")

    if vetoes or failed > 0:
        status = "No-Go"
    elif not deadline_known or not qualifications or not matrix or unknown > 0 or partial > 0 or missing > 0:
        status = "Conditional Go"
    else:
        status = "Go"

    missing_evidence = sorted(
        {item_name for item in matrix for item_name in item.get("missing_evidence", [])}
    )
    factors = [
        {"name": "资格门槛", "value": f"通过 {passed} / 不满足 {failed} / 待确认 {unknown}" if qualifications else "未识别，请人工核对"},
        {"name": "评分证据覆盖", "value": (
            f"已匹配 {covered} / 部分匹配 {partial} / 缺证据 {missing} / 需正文响应 {len(matrix) - len(coverage)}"
            if matrix else "未识别，请人工核对"
        )},
        {"name": "缺失证据", "value": "、".join(missing_evidence) or ("暂无已识别缺项" if matrix else "尚无法判定")},
    ]
    if vetoes:
        veto_labels = "、".join(str(item.get("label") or item.get("code")) for item in vetoes)
        factors.append({"name": "硬否决", "value": veto_labels})
        summary = f"存在硬否决：{veto_labels}"
    elif status == "No-Go":
        summary = "存在硬性资格 FAIL，建议不投或先完成整改。"
    elif not deadline_known:
        summary = "投标截止时间未确认，请核对招标原文及最新补遗，补齐后重新决策。"
        factors.append({"name": "投标截止时间", "value": "待核对原文"})
    elif not qualifications or not matrix:
        summary = "未识别到完整的资格要求或评分项，请对照招标原文人工复核后再决策。"
    elif status == "Conditional Go":
        summary = "存在待确认的资格或证据缺口，请核对原文并补齐材料。"
    else:
        summary = "已识别的资格和资产要求未发现缺口，仍需逐条核对原文与正文响应。"
    return {"status": status, "summary": summary, "factors": factors}
