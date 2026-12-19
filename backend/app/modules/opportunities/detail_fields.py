"""公告正文里的结构化字段提取。

设计原则（与 AGENTS.md「不得用猜测值填充」一致）：
- 只在字段为空时回填，已有列表口径值不覆盖；
- 只认明确的「项目编号：<ASCII 标识符>」写法，中文描述、见附件、空值一律不填；
- 提取失败返回 None，绝不返回占位字符串。
"""

from __future__ import annotations

import re

# 同一行内：项目编号（可带「或政府采购计划编号…」等括注）后紧跟冒号与标识符。
# 用 [ \t]* 而不是 \s*，避免跨行把下一行的内容当编号。
_PROJECT_CODE_RE = re.compile(
    r"项目编号[^\n：:]{0,60}[：:][ \t]*([A-Za-z0-9][A-Za-z0-9\-_./]{3,59})"
)
# 编号必须至少含一个数字，纯字母串多为「见附件」之类的说明文字。
_HAS_DIGIT = re.compile(r"\d")


def extract_project_code(content_text: str | None) -> str | None:
    """从公告正文提取项目编号；提不到就返回 None。"""
    if not content_text:
        return None
    match = _PROJECT_CODE_RE.search(content_text)
    if match is None:
        return None
    code = match.group(1).strip().rstrip(".")
    if not code or not _HAS_DIGIT.search(code):
        return None
    return code
