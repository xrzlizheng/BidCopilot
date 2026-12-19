"""招标文本的结构与条款判别；输出仍由 parser 从原始 block 取证。"""

import re
from collections.abc import Iterator

# 仅识别独占一行的短标题，不能把「资格要求：投标人须……」误作标题。
_NUMBER = r"[一二三四五六七八九十百〇零\d]+"
_SECTION = re.compile(
    rf"(?:第\s*{_NUMBER}\s*(?:章|节|篇|部分)\s*[^，。；;：:]{{1,32}}"
    rf"|(?:{_NUMBER}[、.．]\s*)?(?:投标人|供应商|申请人)?"
    r"(?:资格条件|资格要求|资格审查|评标办法|评分标准|评分办法|交付要求|合同条款))[：:]?"
)
_REQUIREMENT = re.compile(r"须(?!知)|应当|应提供|不得|具备|具有|持有|不少于|至少|不低于")


def is_text_heading(line: str) -> bool:
    return bool(_SECTION.fullmatch(line) and not _REQUIREMENT.search(line))


# 只消费紧邻分值的括号；项目名称里的（PMP）等仍是名称的一部分。
TEXT_SCORE = re.compile(
    r"(?P<item>[^\n。；;：:]{2,50}?)[：: ]{0,3}"
    r"(?P<opening>[（(](?:\s*(?:满分|分值|共计?|合计)[：:]?)?)?\s*"
    r"(?P<score>\d+(?:\.\d+)?)\s*分(?!钟)(?(opening)\s*[）)])"
)
_SCORING_ITEM_REJECT = re.compile(r"由|调整为|修改为|变更|更正|不低于|不少于|达到|至少|≥")
# “每项计”是计分动作，“网络架构设计”则是完整标题，不能只看末字。
_POINTS_VERB = r"(?:得|加|扣|(?:每[^，。；;]{1,30}|最高|最多)计)"
_POINTS_SUFFIX = re.compile(rf"(?:{_POINTS_VERB}|最高|最多)\s*$")
_BONUS = re.compile(rf"加分|计分|{_POINTS_VERB}\s*\d+(?:\.\d+)?\s*分(?!钟)")
_SCORE_EVIDENCE = re.compile(r"(?:评分|计分|加分|得分)(?:依据|材料|证明|条件)|(?:用于|作为)(?:评分|计分|加分)")
_EVIDENCE_ONLY = re.compile(
    r"^(?:须|应|需|必须)?(?:提供|提交|附)[^。；;]{0,40}(?:复印件|扫描件|原件|关键页|证明材料)"
)
_THRESHOLD = re.compile(r"至少|不少于|不低于|≥|\d+\s*(?:个|项|份)以上")
_COMMA_CLAUSE = re.compile(r"[，,]\s*([^，,]*)")


_MINUTE_PREFIX = re.compile(r"\d\s*[点时:：]\s*$")


def is_score_item(match: re.Match[str]) -> bool:
    # 每份合同得 2 分、最多加 5 分是细则，不是独立分项。
    item = match["item"]
    prefix = match.string[max(0, match.start("score") - 16):match.start("score")]
    return not (_SCORING_ITEM_REJECT.search(item) or _POINTS_SUFFIX.search(item) or _MINUTE_PREFIX.search(prefix))


def text_scores(text: str) -> Iterator[tuple[re.Match[str], str]]:
    """仅在分号后出现新分项时分隔细则，不割掉同一项里的补充说明。"""
    start = 0
    pending: list[re.Match[str]] = []
    for match in TEXT_SCORE.finditer(text):
        if not is_score_item(match):
            continue
        if pending:
            left = pending[-1].end()
            right = match.start()
            split = max(text.rfind(mark, left, right) for mark in "；;")
            if split >= 0:
                criteria = text[start:split].strip()
                for previous in pending:
                    yield previous, criteria
                pending.clear()
                start = split + 1
        pending.append(match)
    for previous in pending:
        yield previous, text[start:].strip()


def _is_scoring_clause(text: str) -> bool:
    score = TEXT_SCORE.match(text)
    if score and is_score_item(score):
        return True
    return bool(_BONUS.search(text) or _SCORE_EVIDENCE.search(text))


# 编制要求/废标属于硬排除；评标/技术需求下仍可能有明确的资格审查条款。
_HARD_SECTION = re.compile(r"废标|无效投标|投标文件格式|编制要求|格式要求")
_SCORING_SECTION = re.compile(r"评标|评分")
_SOFT_SECTION = re.compile(r"技术需求|技术规格|技术要求|技术条款|投标文件|交付要求|合同条款")
_QUALIFICATION_CUE = re.compile(r"资质|资格|证书|营业执照|许可证|认证|信用|失信|违法")
_NEGATIVE = re.compile(r"不具备|未通过|未按|未提供|缺少")
_AWARD_OBLIGATION = re.compile(r"中标人|成交供应商|中标单位|中标后|合同(?:签订|生效)后")
# 合同本身不是业绩。要求有可核对的既往时间、可比项目或合同证明材料。
_PAST_CONTRACT = re.compile(
    r"(?:近\s*[一二三四五六七八九十\d]+\s*年|20\d{2}年.{0,12}以来|类似|同类|既往|已(?:完成|履行|签[订署]|验收))"
    r"[^。；;]{0,48}合同|合同(?:复印件|关键页|原件|扫描件|副本)"
)


def _main_condition(sentence: str) -> str:
    """保留并列证据和数量修饰；逗号后的失败后果、额外得分、履约动作不改变主句性质。"""
    condition = sentence.partition("否则")[0]
    # 不能因“具有业绩，每项加分”中的逗号就推断前半句是硬门槛。
    requirement = _REQUIREMENT.search(condition)
    if not requirement:
        return condition
    for boundary in _COMMA_CLAUSE.finditer(condition, requirement.end()):
        tail = boundary[1]
        start = boundary.start()
        if _NEGATIVE.match(tail) or _AWARD_OBLIGATION.match(tail):
            return condition[:start]
        if _BONUS.search(tail) and _THRESHOLD.search(condition, 0, start):
            return condition[:start]
    return condition


def requirement_clauses(text: str, section: str) -> Iterator[tuple[str, str]]:
    """资格与实质要求共用句界。返回原句和主条件；评分细则不覆盖后续独立要求。"""
    scoring = False
    for sentence in re.split(r"(?<=[。；;\n])", text):
        sentence = sentence.strip()
        condition = _main_condition(sentence)
        if _is_scoring_clause(condition):
            scoring = True
            continue
        if condition == sentence and not _AWARD_OBLIGATION.search(condition):
            # 评分章节的佐证可能另起一行，明确数量门槛或废标后果则独立审查。
            if scoring and not _REQUIREMENT.search(condition):
                continue
            if (
                (scoring or _SCORING_SECTION.search(section))
                and _EVIDENCE_ONLY.match(condition)
                and not _THRESHOLD.search(condition)
                and not _QUALIFICATION_CUE.search(condition)
            ):
                continue
        scoring = False
        if condition:
            # 主句后若另起履约义务，仍须逐条响应；两者共用原始 block 取证。
            tail = sentence[len(condition) :].lstrip("，, ")
            if _AWARD_OBLIGATION.match(tail) and _REQUIREMENT.search(tail):
                yield condition, condition
                yield tail, tail
                continue
            yield sentence, condition


_QUALIFICATION_HEADING = re.compile(
    r"(?:[一二三四五六七八九十\d.．、]+)?(?:申请人|投标人|供应商|本项目)?的?"
    r"(?:其[他它])?(?:落实政府采购政策(?:需满足)?的)?(?:特定)?资格(?:要求|条件)"
    r"(?:[（(](?:须同时满足|如有)[）)])?[：:]?[_/—-]*[Cc]?[_/—。-]*"
)
_NON_GATE = re.compile(
    r"[.．…]{3,}\d+$|见第[^。]{1,10}章《资格审查|资格审查(?:程序|要求|结果)$"
    r"|资格审查合格的投标人不足|^(?:[\d.、]+)?(?:评审专家|评标委员会|企业定义|甲方|乙方)"
    r"|^(?:[\d.、]+)?(?:开标结束后[，,])?采购人(?:或采购代理机构)?将|人员培训方案|人员要求$|如联合体中有同类资质"
)
_ACCESS = re.compile(r"CA数字证书|营业执照|数字证书服务")
_GATE = re.compile(
    r"须(?!知)|应当|应(?:具有|具备|取得|提供|持有|配备|提交)|不得|具备|具有|持有|持证"
    r"|提供|提交|不少于|至少|不低于|以上|复印件|扫描件|有效|资格(?:要求|条件)[：:]"
)


def qualification_category(text: str, section: str) -> str | None:
    compact = re.sub(r"\s+", "", text)
    if _QUALIFICATION_HEADING.fullmatch(compact) or _NON_GATE.search(compact):
        return None
    if _ACCESS.search(compact) and re.search(r"登录|办理|热线|操作|解密|注册绑定|指南|采购流程", compact) and not re.search(
        r"须提交|须提供|扫描件|复印件", compact
    ):
        return None
    # “人员”“信用”“资格”本身不构成准入门槛，尤其是合同范本、目录及分页残句。
    if not _GATE.search(compact) and not re.search(
        r"营业执照|许可证|授权书|资质[：:]|业绩|失信|无重大违法|项目经理|注册工程师|[甲乙丙一二三四]级资质", compact
    ):
        return None
    if _HARD_SECTION.search(section) or _NEGATIVE.search(text) or _AWARD_OBLIGATION.search(text):
        return None
    performance = bool(re.search(r"业绩|案例|项目经验", text) or _PAST_CONTRACT.search(text))
    if (
        (_SOFT_SECTION.search(section) or _SCORING_SECTION.search(section))
        and not _QUALIFICATION_CUE.search(text)
        and not (performance and _REQUIREMENT.search(text))
    ):
        return None
    if re.search(r"人员|项目经理|工程师|持证(?!经营)", text):
        return "PERSONNEL"
    if performance:
        return "PERFORMANCE"
    if re.search(r"财务|审计|资产负债|营收", text):
        return "FINANCE"
    if re.search(r"信用|失信|违法|裁判", text):
        return "CREDIT"
    if re.search(r"资质|资格|认证|营业执照|许可证|授权书", text):
        return "QUALIFICATION"
    return "OTHER" if "证书" in text else None
