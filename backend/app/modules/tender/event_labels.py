"""只解析与日期紧邻的事件标签和时钟，不从单独的开标时间推断截止。"""

import re
from datetime import datetime, timedelta, timezone
from typing import Any

CST = timezone(timedelta(hours=8))

_BID = r"(?:递交|提交)?投标(?:文件)?(?:递交|提交)?的?截止(?:时间|日期|时点)?"
_OPEN = r"开标(?:时间|日期|时点)?"
_JOIN = r"(?:、|，|,|及|和|与|暨|并|/|[(（])"
_CHANGE = r"(?:现已?)?(?:调整为|变更为|更改为|修改为|延期至|延长至|提前至|改为)"
_END = (
    rf"(?:[，,]下同)?[）)]?(?:[（(]北京时间[）)])?(?:均为|均在|定于|为|是|{_CHANGE})?[:：]?(?:北京时间)?"
    r"(?:(?:上午|下午)\d{1,2}[:：时点](?:\d{1,2}分?)?于?)?$"
)
_SHARED = re.compile(rf"(?:{_BID}{_JOIN}{_OPEN}|{_OPEN}{_JOIN}{_BID}){_END}")
_BID_LABEL = re.compile(_BID + _END)
_REPLACEMENT = re.compile(
    rf"(?:由|从)?20\d\d[年/-][\d年月日/.:：上午下点时分-]+(?:[（(]北京时间[）)])?"
    rf"[，,]?{_CHANGE}[:：]?"
)
_EVENTS = ("投标截止", "开标", "报名", "答疑", "递交", "获取招标文件", "保证金")
_PUBLICATION = ("公告发布", "发布日期", "发布时间", "公告日期", "公告时间")


def event_labels(text: str, end: int) -> tuple[str, ...]:
    context = re.split(r"[。；;\n]", text[max(0, end - 96):end])[-1]
    context = re.sub(r"\s+", "", context)
    # “由 A 调整为 B”：保留 A 原文，但不以它驱动截止和提醒。
    if _REPLACEMENT.match(re.sub(r"\s+", "", text[end:end + 48])):
        return ("原时间",)
    replacement = _REPLACEMENT.search(context)
    if replacement and replacement.end() == len(context):
        context = context[:replacement.start()]
    if _SHARED.search(context):
        return ("投标截止", "开标")
    if _BID_LABEL.search(context):
        return ("投标截止",)
    pos, key = max((context.rfind(key), key) for key in (*_EVENTS, *_PUBLICATION))
    if pos < 0 or key in _PUBLICATION or "分别" in context[pos:]:
        return ("时间节点",)
    if key == "递交":
        return ("递交安排",)
    # 只含截止一词的叙述不绑定后面的日期，只接受上面明确的截止标签。
    if key == "投标截止":
        return ("时间节点",)
    return (key,)


_CLOCK = re.compile(
    r"(?:[，,]?\s*(?:[（(](?:星期|周)[一二三四五六日天][）)])?\s*(?:[（(]?北京时间[）)]?)?\s*)"
    r"(上午|下午|中午|晚上)?\s*(\d{1,2})\s*"
    r"(?:[:：]\s*(\d{1,2})|[点时]\s*(\d{1,2})?)(?!\s*[\d半一二三四五六七八九十零〇两])"
)


def adjacent_clock(text: str, start: int, end: int) -> tuple[int, int] | None:
    """时刻必须紧接日期（或带上下午标记前置），不能跨过其他事件。"""
    match = _CLOCK.match(text[end:end + 40].lstrip())
    if match is None:
        prior = re.search(
            r"(?:上午|下午)\s*\d{1,2}[:：时点]\s*(?:\d{1,2}分?)?\s*于?\s*$",
            text[max(0, start - 16):start],
        )
        match = _CLOCK.match(prior[0]) if prior else None
    if match is None:
        return None
    ampm, hour, minute = match[1], int(match[2]), int(match[3] or match[4] or 0)
    if (ampm in {"下午", "晚上"} and hour < 12) or (ampm == "中午" and hour < 11):
        hour += 12
    return (hour, minute) if hour < 24 and minute < 60 else None


def explicit_time(entry: dict[str, Any]) -> datetime | None:
    """项目与提醒共用同一时刻校验；不能把仅日期或推算值变成午夜。"""
    if entry.get("needs_confirmation") or entry.get("relative_days") or entry.get("resolved_from"):
        return None
    raw = str(entry.get("deadline_at") or "").strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}", raw):
        return None
    try:
        value = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return value if value.tzinfo else value.replace(tzinfo=CST)
