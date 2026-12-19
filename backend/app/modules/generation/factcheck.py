import re
from typing import Any

from app.modules.generation.policy_sources import verify_citation

CLAIM_PATTERNS = (
    ("amount", re.compile(r"\d[\d,]*(?:\.\d+)?\s*(?:万元|元)")),
    ("date", re.compile(r"20\d{2}\s*[-年/]\s*\d{1,2}\s*[-月/]\s*\d{1,2}\s*日?")),
    ("percent", re.compile(r"\d+(?:\.\d+)?\s*%")),
    ("duration", re.compile(r"\d+\s*(?:个月|年|天|日)")),
    ("score", re.compile(r"\d+(?:\.\d+)?\s*分(?!\s*钟)")),
    ("standard", re.compile(r"[A-Z]{2,}(?:/[A-Z])?[- ]?\d{2,}")),
)

# 只核实可验收的结果或具体服务义务，不把「我方将」「承诺」「确保」本身当成承诺。
COMMITMENT_RULE_VERSION = 2
_COMMITMENT = re.compile(
    r"(?:保持|保障|保证|确保)[^，,]{0,16}(?:系统|业务|服务|平台)[^，,]{0,6}(?:正常运行|正常使用|持续可用|连续运行)"
    r"|不(?:会|因[^，,]{1,12})?影响[^，,]{0,14}(?:系统|业务|服务|平台|正常使用|正常运行)"
    r"|(?:系统|业务|服务|平台)[^，,]{0,5}(?:不(?:会)?(?:中断|间断|停机)|零中断|零停机)"
    r"|(?:零停机|零中断)(?:迁移|切换|升级)"
    r"|数据(?:零丢失|不丢失|无丢失)|不丢失任何数据"
    r"|(?:终身|永久|免费|无偿)(?:提供|免费)?(?:技术支持|维保|维护|维修|保修|升级|培训|售后服务)"
    r"|(?:7[×xX*]24|24[×xX*]7|全天候)(?:小时)?(?:提供)?(?:技术支持|服务|响应|值守)"
    r"|\d{1,4}(?:小时|分钟)内(?:完成)?(?:响应|到场|到达现场|修复|恢复服务)"
)
_NON_ASSERTION = re.compile(
    r"(?:不|无法|不能|无需|未)(?:承诺|保证|要求|确保|提供|保持|保障)"
    r"|是否|能否|如需|若需|尽量|力争|争取"
)
_SENTENCE_END = re.compile(r"[。；;！!\r\n]|(?<=[？?])")
_REQUIREMENT_LABEL = re.compile(r"^(?:技术|服务|商务|响应|交付|售后)?要求[：:]")
_CLOCK_PREFIX = re.compile(r"\d\s*[点时:：]\s*$")

POLICY_CITATION_PATTERN = re.compile(
    r"《[^《》]{4,60}(?:法|条例|办法|规定|意见|通知|细则)》"
    r"|(?:发改法规|国办发|财库|工信部(?:联)?|国能发|教职成|税总|银发|证监发)?〔20\d{2}〕\d+号"
)


def normalize_claim(value: str) -> str:
    return re.sub(r"[\s,，。；;：:（）()]", "", value).lower()


def _obligations(sentence: str) -> set[str]:
    """按分句判断肯定性；来源须覆盖完整义务，不从较长数字或否定语句中截取。"""
    compact = re.sub(r"\s+", "", sentence)
    if compact.endswith(("？", "?")):
        return set()
    obligations = set()
    for clause in re.split(r"[，,]", compact):
        for match in _COMMITMENT.finditer(clause):
            if not _NON_ASSERTION.search(clause, 0, match.end()):
                obligations.add(_REQUIREMENT_LABEL.sub("", clause))
                break
    return obligations


def extract_commitments(text: str) -> list[dict[str, str]]:
    # 保留整句，不能只拿「正常运行」等短语去匹配来源；同句多个信号只提示一次。
    commitments: dict[str, str] = {}
    for sentence in _SENTENCE_END.split(text):
        if _obligations(sentence):
            commitments.setdefault(re.sub(r"\s+", "", sentence), sentence.strip())
            if len(commitments) == 50:
                break
    return [{"claim": value, "claim_type": "commitment"} for value in commitments.values()]


def extract_claims(text: str) -> list[dict[str, str]]:
    claims: list[dict[str, str]] = []
    seen: set[str] = set()
    for claim_type, pattern in CLAIM_PATTERNS:
        for match in pattern.finditer(text):
            if claim_type == "score" and _CLOCK_PREFIX.search(text, max(0, match.start() - 16), match.start()):
                continue
            claim = match.group(0).strip()
            key = normalize_claim(claim)
            if not key or key in seen:
                continue
            seen.add(key)
            claims.append({"claim": claim, "claim_type": claim_type})
    return claims[:200] + extract_commitments(text)


def extract_policy_citations(text: str) -> list[dict[str, str]]:
    """政策引用单独抽出来核验：语料内=已核实，未收录=待人工复核，不冒充已验证。"""
    citations: list[dict[str, str]] = []
    seen: set[str] = set()
    for match in POLICY_CITATION_PATTERN.finditer(text or ""):
        citation = match.group(0).strip()
        key = normalize_claim(citation)
        if not key or key in seen:
            continue
        seen.add(key)
        citations.append({"claim": citation, "claim_type": "policy_citation"})
    return citations[:50]


def find_source(
    claim: str, corpus: list[dict[str, Any]], *, claim_type: str = ""
) -> dict[str, Any] | None:
    if claim_type == "commitment":
        required = _obligations(claim)
        for source in corpus:
            if source.get("source_type") != "tender":
                continue
            sentences = _SENTENCE_END.split(source.get("quote") or "")
            if required and any(required <= _obligations(sentence) for sentence in sentences):
                return source
        return None
    normalized = normalize_claim(claim)
    for source in corpus:
        quote = source.get("quote") or ""
        if normalized and normalized in normalize_claim(quote):
            return source
    return None


def verify_policy_claim(claim: str) -> dict[str, Any]:
    """返回 {status, source}：verified / out_of_corpus / not_found。"""
    return verify_citation(claim)
