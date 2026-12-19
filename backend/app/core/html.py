import html as html_lib
import re
from urllib.parse import urlsplit

import nh3

MAX_CONTENT_CHARS = 200_000

ALLOWED_TAGS = {
    "a",
    "br",
    "div",
    "em",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "li",
    "ol",
    "p",
    "span",
    "strong",
    "table",
    "tbody",
    "td",
    "th",
    "thead",
    "tr",
    "ul",
}
ALLOWED_ATTRIBUTES = {
    "a": {"href", "title"},
}


def sanitize_html(value: str | None) -> tuple[str, str]:
    if not value:
        return "", ""
    # 先按原始长度截断再清洗：避免超长正文整篇进入 HTML 解析（CPU/内存），
    # 也避免清洗后才截断落在标签/实体中间。若清洗属性补全导致略微超出上限，
    # 再收紧输入预算并重跑一次清洗以保持 HTML 结构完整。
    budget = min(len(value), MAX_CONTENT_CHARS)
    cleaned = nh3.clean(
        value[:budget],
        tags=ALLOWED_TAGS,
        attributes=ALLOWED_ATTRIBUTES,
        url_schemes={"http", "https"},
        link_rel="noopener noreferrer",
    )
    # 若 nh3 补全属性/闭合标签导致超出 MAX_CONTENT_CHARS，则按比例与余量逐步收缩原始切片预算并重跑清洗，
    # 确保始终输出结构完整的 HTML 且长度严格不超过上限。
    for _ in range(16):
        if len(cleaned) <= MAX_CONTENT_CHARS or budget <= 0:
            break
        excess = len(cleaned) - MAX_CONTENT_CHARS
        proportional = int(budget * MAX_CONTENT_CHARS / len(cleaned))
        if proportional >= budget - 32 and excess < budget:
            budget = max(0, budget - max(32, excess))
        else:
            budget = max(0, min(budget - 1, proportional))
        cleaned = nh3.clean(
            value[:budget],
            tags=ALLOWED_TAGS,
            attributes=ALLOWED_ATTRIBUTES,
            url_schemes={"http", "https"},
            link_rel="noopener noreferrer",
        )
    if len(cleaned) > MAX_CONTENT_CHARS:
        cleaned = ""
    text = re.sub(r"<[^>]+>", " ", cleaned)
    text = html_lib.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return cleaned, text[:MAX_CONTENT_CHARS]


def safe_source_url(value: str | None) -> str | None:
    if not value:
        return None
    value = value.strip()
    if any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7F for ch in value):
        return None
    parsed = urlsplit(value)
    # scheme 大小写不敏感（HTTP:// 也是合法链接），同时要求有非空 host。
    if parsed.scheme.lower() in {"http", "https"} and parsed.netloc:
        return value
    return None
