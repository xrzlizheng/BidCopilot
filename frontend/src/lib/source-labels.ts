// 资产台账与投标承诺都记录数据来源；展示层统一转中文，未知来源保留原值便于发现新来源。
const ASSET_SOURCE_LABELS: Record<string, string> = {
  manual: "手工录入",
  import: "批量导入",
  demo: "演示数据",
};

const COMMITMENT_SOURCE_LABELS: Record<string, string> = {
  manual: "手工录入",
  quote: "报价单",
  "decision-card": "决策卡",
  section: "章节正文",
  demo: "演示数据",
};

// 定价/决策参数的来源标记：既可能是 tool-default / tenant-setting，也可能带具体配置键后缀。
const PRICING_SOURCE_LABELS: Record<string, string> = {
  "tool-default": "工具默认",
  "tenant-setting": "企业自定义",
  missing: "未校准",
  "missing:tenant-setting": "未校准",
  "tenant-setting:pricing_cost_model": "企业自定义（报价成本参数）",
  "tenant-setting:pricing_target_margins": "企业自定义（目标利润率档位）",
  "tenant-setting:decision_cost_model": "企业自定义（决策成本参数）",
};

export const PRICING_SOURCE_KEYS: Record<string, string> = {
  cost_model: "成本参数",
  target_margins: "目标利润档位",
};

export function assetSourceLabel(source: string): string {
  return ASSET_SOURCE_LABELS[source] ?? source;
}

export function commitmentSourceLabel(source: string): string {
  return COMMITMENT_SOURCE_LABELS[source] ?? source;
}

export function pricingSourceLabel(source: string): string {
  return PRICING_SOURCE_LABELS[source] ?? source;
}

// 机会/企业数据的来源标识：上游数据接口编码（keeprisk:E_xxx）与演示、手工来源。
const OPPORTUNITY_SOURCE_LABELS: Record<string, string> = {
  "keeprisk:E_007_1271": "KeepRisk 商机数据",
  "keeprisk:E_007_1341": "KeepRisk 企业工商",
  "keeprisk-mcp": "KeepRisk 企业情报",
  demo: "演示数据",
  manual: "手工录入",
  import: "批量导入",
};

export function opportunitySourceLabel(source: string): string {
  return OPPORTUNITY_SOURCE_LABELS[source] ?? source;
}

// 计费/数据运营按 pcode 归类调用；驾驶舱摘要展示中文来源名，原始 pcode 留在 title 供排查。
const PCODE_LABELS: Record<string, string> = {
  E_007_1271: "KeepRisk 商机数据",
  E_007_1341: "KeepRisk 企业工商",
  llm: "大模型调用",
};

const MCP_TOOL_LABELS: Record<string, string> = {
  resolve_entity: "主体匹配",
  enterprise_basic_profile: "工商照面",
  enterprise_credit_score: "信用评分",
  enterprise_graph_relations: "关联关系",
  batch_query_companies: "批量核验",
  compare_enterprises: "企业对比",
  enterprise_due_diligence_snapshot: "尽调摘要",
};

export function pcodeLabel(pcode: string): string {
  const known = PCODE_LABELS[pcode];
  if (known) return known;
  if (pcode.startsWith("mcp:")) {
    const tool = pcode.slice("mcp:".length);
    const label = MCP_TOOL_LABELS[tool];
    return `企业情报·${label ?? tool}`;
  }
  if (pcode.startsWith("web_search:")) {
    const provider = pcode.slice("web_search:".length);
    const providerName =
      provider === "deepseek" ? "DeepSeek" : provider === "minimax" ? "MiniMax" : provider;
    return `联网检索·${providerName}`;
  }
  return pcode;
}

// 数据运营“最近调用”的 operation 码：展示层转中文用途，未知码原样返回。
const OPERATION_LABELS: Record<string, string> = {
  "company.profile": "企业概况查询",
  "company.bids.winner": "中标记录同步（中标方）",
  "company.bids.tenderer": "中标记录同步（招标方）",
  "company.bids.agency": "中标记录同步（代理机构）",
  "opportunity.list": "商机列表拉取",
  "opportunity.detail": "商机详情拉取",
  "opportunity.buyer_intel": "采购人中标情报",
  "web.search": "联网检索",
  evaluation: "AI 评标",
  generation: "章节正文生成",
  "tender.llm_fallback": "招标文件 LLM 兜底解析",
  "contract.deep_review": "合同深度审查",
  "pricing.strategy_narrative": "报价策略叙述",
  "intel_watchlist.check": "情报监控检查",
  "company_intel.resolve": "企业情报·主体匹配",
  "company_intel.profile": "企业情报·工商照面",
  "company_intel.credit": "企业情报·信用评分",
  "company_intel.relations": "企业情报·关联关系",
  "company_intel.batch": "企业情报·批量核验",
  "company_intel.compare": "企业情报·企业对比",
  "company_intel.due_diligence": "企业情报·尽调摘要",
};

export function operationLabel(operation: string): string {
  return OPERATION_LABELS[operation] ?? operation;
}
