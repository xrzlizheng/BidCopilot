RULE_TYPE_LABELS = {
    "HARD": "硬性规则",
    "SOFT": "提示规则",
}

FINDING_STATUS_LABELS = {
    "open": "待处理",
    "fixed": "已修复",
    "accepted": "已接受",
}


def rule_type_label(value: str) -> str:
    return RULE_TYPE_LABELS.get(value, value)


def finding_status_label(value: str) -> str:
    return FINDING_STATUS_LABELS.get(value, value)
