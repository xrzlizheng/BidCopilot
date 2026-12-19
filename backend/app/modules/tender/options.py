"""从项目陈述、勾选项和问答中提取可定位的采购条件；不从选项缺失推断反面。"""

import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Evidence:
    block: Any
    quote: str
    value: bool


@dataclass(frozen=True)
class TenderOptions:
    consortium: Evidence | None
    sme: Evidence | None
    declaration: Evidence | None


# Wingdings 复选框（PDF 私用区）及 OCR 常见的独立对勾、带框对勾。
_BOX = re.compile(r"(?:[□☐\uf0a3\uf0a8\[【]?[√✓✔☑\uf052\uf0fe][\]】]?|\[[xX]\])")
_EMPTY = re.compile(r"[☐\uf0a3\uf0a8]|\[\]")
_NUMBER = re.compile(r"^[（(]?\d+(?:\.\d+)*[.、）)]?")
_PROJECT = r"(?:本(?:次)?(?:采购|招标)?项目(?:[（(]包[）)])?|本次(?:采购|招标)|本包|投标人)"
# 只匹配独立陈述/问题，不能从「如本项目……」「对于……的项目」等条件句中截取谓词。
_SUBJECT = re.compile(
    rf"^(?P<project>{_PROJECT})?(?P<question>是否)?(?:属于|为|是)?"
    r"(?:(?P<consortium>不?接受|不?允许|不得|禁止)"
    r"(?:供应商|投标人)?(?:组成|以|为)?联合体(?:形式|方式)?(?:投标|参与|参加)?(?:本项目)?(?:采购活动|采购|投标)?"
    r"|(?P<sme>并?非|不是|不属于|不|未)?(?:专门|仅|只)面向(?:符合政策要求的)?中小企业"
    r"(?:预留采购份额|采购)?(?:的?项目)?)"
    r"(?P<tail>.*)$"
)
_ANSWER = re.compile(r"([☑□]?)(是|否|不?接受|不?允许)")
_QUESTION_MARKS = "：:？?"
# 只能从题干紧邻处取一对答案；选项附注可以含逗号，但不跨下一题的冒号或问号。
_YES_NO = re.compile(r"[□☑][是否](?:[^□☑：:？?]*[□☑][是否])?")
_INLINE = re.compile(r"[（(]([☑□/、不接受允许]+)[）)](?=联合体)")
_SIZE_CHOICES = re.compile(r"面向((?:[□☑](?:中小|小微)(?:企业)?){2})")
_STATEMENT = re.compile(r"(?=[□☑](?![是否]|不?(?:接受|允许)(?!联合体)))")
# 只有指向文件/章节的括注是旁注；「（如适用）」「（待确定）」及框选答案仍属正文。
_REFERENCE = re.compile(
    r"[（(](?:具体(?:要求|规定|内容)?|详情)?(?:详见|参见|见|参阅|参考)"
    r"[^（）()，,：:☑□]{1,80}[）)](?=$|[，,：:？?])"
)
_DECLARATION = re.compile(
    rf"^(?:{_PROJECT}|供应商|投标文件中?)?(?:应当|应|必须|须|需|要求)(?:提交|出具|提供)《?中小企业声明函"
)


def _answers(text: str, limit: int = 2) -> list[bool] | None:
    """空选、无勾的并列答案都不是有效证据；带勾的是否选项可以有附注。"""
    text = text.lstrip(_QUESTION_MARKS).strip("（()）").replace("、", "").replace("/", "")
    if pair := _YES_NO.match(text):
        marked = re.findall(r"([□☑])([是否])", pair[0])
        return [word == "是" for mark, word in marked[:limit] if mark == "☑"]
    tokens = _ANSWER.findall(text)
    if not tokens or _ANSWER.sub("", text):
        return None
    return [
        word in ("是", "接受", "允许")
        for mark, word in tokens
        if mark == "☑" or (not mark and len(tokens) == 1)
    ]


def _inline_verb(match: re.Match[str]) -> str:
    # 本项目（□接受 ☑不接受）联合体投标。无效组合保留原样，不作陈述。
    answers = _answers(match[1])
    if not answers or len(answers) != 1:
        return match[0]
    return "接受" if answers[0] else "不接受"


def _sme_target(match: re.Match[str]) -> str:
    selected = re.findall(r"☑(中小|小微)", match[1])
    return "面向中小企业" if selected == ["中小"] else match[0]


def _scope(block: Any) -> tuple:
    return tuple(getattr(block, key, None) for key in ("page", "table_index", "row"))


def _clauses(text: str) -> Iterator[tuple[str, re.Match[str] | None]]:
    text = _INLINE.sub(_inline_verb, text)
    # 外层决定是否专门采购，内层决定对象；不能只凭内层勾选反推外层。
    text = _SIZE_CHOICES.sub(_sme_target, text)
    # 「□不接受联合体 ☑接受联合体」是两项陈述；「□是 ☑否」则属于同一个问题。
    for part in _STATEMENT.split(text):
        if not part or part.startswith("□"):
            continue
        clause = _REFERENCE.sub("", part.removeprefix("☑"))
        # 只有第一句是独立条件时才读逗号后的下一条，避免把假设的后半句当成事实。
        for item in re.split(r"[，,](?=本项目|是否)", clause):
            subject = _SUBJECT.match(item)
            yield item, subject
            if not subject or (subject["tail"] and _answers(subject["tail"]) is None):
                break


def extract_options(blocks: list[Any]) -> TenderOptions:
    # 分别保留肯定、否定证据；同一问题有相反答案时不作全项目断言。
    choices: dict[str, dict[bool, Evidence]] = {"consortium": {}, "sme": {}}
    pending: tuple[str, Evidence, int] | None = None
    declaration = None
    for block in blocks:
        for raw in re.split(r"[。；;\n]", getattr(block, "text", "") or ""):
            quote = raw.strip()
            if not quote:
                continue
            text = _NUMBER.sub("", "".join(quote.split()))
            text = _EMPTY.sub("□", _BOX.sub("☑", text))
            # OCR 常把题干与选项拆行或拆到同一行的不同单元格，不能跨页、跨行借答案。
            if pending and _scope(pending[1].block) == _scope(block):
                key, question, remaining = pending
                answers = _answers(text, remaining)
                if answers is not None:
                    for answer in answers:
                        value = answer == question.value
                        evidence = Evidence(block, question.quote + "\n" + quote, value)
                        choices[key].setdefault(value, evidence)
                    # 最多一对选项。整对已读完或得到单独文字回答，不能再借用后续的勾选。
                    remaining -= len(_ANSWER.findall(text))
                    pending = (
                        (key, question, remaining)
                        if remaining > 0 and text.startswith(("☑", "□"))
                        else None
                    )
                    continue
            pending = None
            if "联合体" not in text and "中小" not in text:
                continue
            for clause, match in _clauses(text):
                if match:
                    key = "consortium" if match["consortium"] else "sme"
                    positive = (
                        match["consortium"] in ("允许", "接受")
                        if key == "consortium"
                        else not match["sme"]
                    )
                    tail = match["tail"]
                    answers = _answers(tail)
                    if answers is not None or match["question"]:
                        for answer in answers or []:
                            value = answer == positive
                            choices[key].setdefault(value, Evidence(block, quote, value))
                        if not tail.strip(_QUESTION_MARKS):
                            pending = key, Evidence(block, quote, positive), 2
                        elif answers is not None and len(re.findall("[☑□]", tail)) == 1:
                            pending = key, Evidence(block, quote, positive), 1
                        continue
                    if tail and not tail.startswith(("，", ",")):
                        continue
                    if not match["project"] and clause.split("，")[0].endswith("的项目"):
                        continue
                    choices[key].setdefault(positive, Evidence(block, quote, positive))
                    clause = tail.lstrip("，,")
                if _DECLARATION.match(clause):
                    declaration = Evidence(block, quote, True)

    def resolved(key: str) -> Evidence | None:
        values = choices[key]
        return next(iter(values.values())) if len(values) == 1 else None

    return TenderOptions(resolved("consortium"), resolved("sme"), declaration)
