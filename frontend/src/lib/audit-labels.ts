// 审计事件的动作与资源类型：后端使用点分英文码，展示层转中文；未知码保留原值。
// 原始码仍通过 title 与移动端展开行保留，筛选框继续按原始码做包含匹配。
const AUDIT_ACTION_LABELS: Record<string, string> = {
  "api_token.create": "创建 API 令牌",
  "api_token.revoke": "吊销 API 令牌",
  "asset.company.bids.sync": "同步企业中标历史",
  "asset.company.create": "新建企业",
  "asset.company.profile": "查询企业概况",
  "asset.company.update": "更新企业信息",
  "asset.create": "新增资产",
  "asset.delete": "删除资产",
  "asset.field_policy.delete": "删除字段策略",
  "asset.field_policy.upsert": "保存字段策略",
  "asset.import": "导入资产台账",
  "asset.update": "更新资产",
  "audit.chain.repair": "修复审计哈希链",
  "auth.login": "登录",
  "auth.logout": "退出登录",
  "auth.password_change": "修改密码",
  "auth.refresh_replay": "拦截刷新令牌重放",
  "compliance.break_glass.access": "访问调阅资源",
  "compliance.break_glass.approve": "批准调阅申请",
  "compliance.break_glass.deny": "拒绝调阅申请",
  "compliance.break_glass.request": "提交调阅申请",
  "compliance.personal_resource.metadata_view": "查看个人资源元数据",
  "compliance.personal_resource.transfer": "转移个人资源所有权",
  "compliance.policy.update": "更新合规策略",
  "compliance.report.export": "导出合规报告",
  "compliance.scan": "执行合规扫描",
  "contract.change_approved": "批准合同变更",
  "contract.change_rejected": "驳回合同变更",
  "contract.change_requested": "发起合同变更",
  "contract.submit": "提交合同",
  "contract.approve": "批准合同",
  "contract.reject": "驳回合同",
  "contract.terminate": "终止合同",
  "contract.archive": "归档合同",
  "contract.deep_review": "提交合同深度审查",
  "contract.draft_generated": "生成合同草稿",
  "contract.ledger_entry_created": "新增合同台账条目",
  "contract.ledger_exported": "导出合同台账",
  "contract.re_review": "重新审查合同",
  "contract.record_created": "新建合同记录",
  "contract.record_updated": "更新合同记录",
  "contract.review_created": "创建合同审查",
  "contract.supplement_reviewed": "提交补充审查",
  "contract.tenant_rule_created": "新建合同租户规则",
  "contract.tenant_template_created": "新建合同租户模板",
  "contract.tenant_template_deleted": "删除合同租户模板",
  "contract.tenant_template_reverted": "恢复合同租户模板",
  "contract.tenant_template_updated": "更新合同租户模板",
  "file_check.anbiao": "暗标自查",
  "file_check.similarity": "雷同自查",
  "file_check.tender": "招标文件体检",
  "finding.update": "更新合同审查发现",
  "knowledge.delete": "删除知识库文档",
  "knowledge.update": "更新知识库文档",
  "knowledge.upload": "上传知识库文档",
  "knowledge_base.acl.grant": "授予知识库访问权限",
  "knowledge_base.acl.revoke": "回收知识库访问权限",
  "knowledge_base.create": "新建知识库",
  "knowledge_document.acl.grant": "授予知识文档访问权限",
  "knowledge_document.acl.revoke": "回收知识文档访问权限",
  "knowledge_pack.create": "新建知识模板包",
  "knowledge_pack.generate_draft": "生成模板包草稿",
  "knowledge_pack.update": "更新知识模板包",
  "model_config.personal.revoke": "吊销个人模型密钥",
  "model_config.personal.update": "更新个人模型配置",
  "model_config.update": "更新模型配置",
  "model_policy.update": "更新模型访问策略",
  "opportunity.auto_match_settings_updated": "更新自动匹配设置",
  "opportunity.auto_project_created": "自动创建投标项目",
  "opportunity.buyer_intel_sync": "同步采购人中标情报",
  "opportunity.buyer_watchlist.create": "新增关注采购人",
  "opportunity.buyer_watchlist.delete": "取消关注采购人",
  "opportunity.detail_failed": "商机详情拉取失败",
  "opportunity.favorite": "收藏/取消收藏商机",
  "opportunity.project_code_backfilled": "回填项目编号",
  "opportunity.subscription_created": "新建商机订阅",
  "opportunity.subscription_deleted": "删除商机订阅",
  "opportunity.subscription_updated": "更新商机订阅",
  "opportunity.sync": "同步商机",
  "opportunity.sync_retried": "重试同步商机",
  "opportunity.sync_scheduled": "定时同步商机",
  "org.member.add": "添加成员",
  "org.member.remove": "移除成员",
  "org.unit.create": "新建部门",
  "pricing_settings.update": "更新报价成本参数",
  "project.anonymize": "一键匿名化",
  "project.commitments.snapshot": "生成承诺快照",
  "project.create": "新建投标项目",
  "project.decision": "记录投标决策",
  "project.decision_card.compute": "计算投标决策卡",
  "project.decision_card.confirm": "确认投标决策卡",
  "project.defense_outline.export": "导出答辩提纲",
  "project.document.upload": "上传招标文件",
  "project.document_diff.apply": "应用文档变更",
  "project.evaluate": "提交 AI 评标",
  "project.evidence_pack.export": "导出证据包",
  "project.export": "导出标书",
  "project.generate": "生成章节正文",
  "project.matrix.build": "生成评分响应矩阵",
  "project.outline": "生成/重建大纲",
  "project.policy_qa": "政策问答",
  "project.pricing.quote.export": "导出报价单",
  "project.pricing.quote.generate": "生成报价单",
  "project.pricing.strategy.generate": "生成报价策略",
  "project.readiness.export": "导出自查清单",
  "project.readiness.init": "初始化交标自查",
  "project.readiness.refresh": "刷新交标自查项",
  "project.readiness.update": "更新交标自查项",
  "project.responses.batch": "批量标记逐条响应",
  "project.responses.build": "生成逐条响应",
  "project.responses.export": "导出逐条响应",
  "project.responses.update": "更新逐条响应",
  "project.result.record": "记录开标结果",
  "project.status.change": "变更项目状态",
  "project.submission_receipt.attachment.delete": "删除交标回执附件",
  "project.submission_receipt.attachment.upload": "上传交标回执附件",
  "project.submission_receipt.create": "创建交标回执",
  "project.template.apply": "应用模板与大纲",
  "project.update": "更新项目信息",
  "research.web_search": "联网检索",
  "role.create": "新建角色",
  "role.delete": "删除角色",
  "role.update": "更新角色",
  "runtime_settings.update": "更新决策与提醒参数",
  "section.approve": "审批章节",
  "section.update": "更新章节",
  "tenant.create": "新建客户租户",
  "tenant.plan.update": "更新租户套餐",
  "tenant.status.update": "变更租户状态",
  "user.create": "新建成员",
  "user.role_assignments.update": "调整成员角色",
  "user.update": "更新成员",
  "webhook.create": "新建 Webhook 推送",
  "webhook.delete": "删除 Webhook 推送",
  "company_intel.resolve": "主体匹配查询",
  "company_intel.profile": "工商照面查询",
  "company_intel.credit": "信用评分查询",
  "company_intel.relations": "关联关系查询",
  "company_intel.batch": "批量核验查询",
  "company_intel.compare": "企业对比查询",
  "company_intel.due_diligence": "尽调摘要查询",
};

// 动态动作族：契约生命周期动作与公司情报查询操作。
const CONTRACT_ACTION_LABELS: Record<string, string> = {
  submit: "提交合同",
  approve: "批准合同",
  reject: "驳回合同",
  terminate: "终止合同",
  archive: "归档合同",
};

const COMPANY_INTEL_OPERATION_LABELS: Record<string, string> = {
  resolve: "主体匹配查询",
  profile: "工商照面查询",
  credit: "信用评分查询",
  relations: "关联关系查询",
  batch: "批量核验查询",
  compare: "企业对比查询",
  due_diligence: "尽调摘要查询",
};

export function auditActionLabel(action: string): string {
  const exact = AUDIT_ACTION_LABELS[action];
  if (exact) return exact;
  if (action.startsWith("contract.")) {
    const suffix = action.slice("contract.".length);
    if (CONTRACT_ACTION_LABELS[suffix]) return CONTRACT_ACTION_LABELS[suffix];
  }
  if (action.startsWith("company_intel.")) {
    const operation = action.slice("company_intel.".length);
    if (COMPANY_INTEL_OPERATION_LABELS[operation]) {
      return COMPANY_INTEL_OPERATION_LABELS[operation];
    }
  }
  return action;
}

const AUDIT_RESOURCE_LABELS: Record<string, string> = {
  api_token: "API 令牌",
  audit_chain: "审计哈希链",
  bid_evaluation: "AI 评标",
  bid_project: "投标项目",
  buyer_watchlist: "关注采购人",
  company: "企业",
  company_intel: "企业情报",
  contract_finding: "合同审查发现",
  contract_milestone: "合同里程碑",
  contract_record: "合同记录",
  contract_review: "合同审查",
  contract_review_template: "合同审查模板",
  file: "文件",
  intel_watchlist: "情报监控名单",
  knowledge_base: "知识库",
  knowledge_document: "知识文档",
  knowledge_image: "知识图片",
  knowledge_pack: "知识模板包",
  model_config: "模型配置",
  opportunity: "商机",
  opportunity_subscription: "商机订阅",
  org_unit: "部门",
  parse_job: "解析任务",
  personal_resource: "个人资源",
  price_strategy: "报价策略",
  project: "项目",
  source_sync_run: "同步记录",
  tenant: "租户",
  tenant_plan: "租户套餐",
  tenant_contract_rule: "合同租户规则",
  tenant_settings: "租户设置",
  user: "成员",
  web_search: "联网检索",
  webhook_endpoint: "Webhook 端点",
};

export function auditResourceLabel(resourceType: string): string {
  return AUDIT_RESOURCE_LABELS[resourceType] ?? resourceType;
}

type ActionGroupSpec = {
  label: string;
  match: (action: string) => boolean;
  prefix?: string;
  prefixLabel?: string;
};

// 动作下拉分组：组内按中文名排序；带 prefix 的组额外提供“全部该模块动作”选项，
// 值仍是后端原始前缀，继续使用后端的包含匹配。
const ACTION_GROUP_SPECS: ActionGroupSpec[] = [
  { label: "投标项目", match: (action) => action.startsWith("project."), prefix: "project.", prefixLabel: "全部项目动作" },
  {
    label: "合同审查",
    match: (action) => action.startsWith("contract.") || action === "finding.update",
    prefix: "contract.",
    prefixLabel: "全部合同审查动作",
  },
  { label: "商机", match: (action) => action.startsWith("opportunity."), prefix: "opportunity.", prefixLabel: "全部商机动作" },
  { label: "企业资产", match: (action) => action.startsWith("asset."), prefix: "asset.", prefixLabel: "全部资产动作" },
  { label: "知识库", match: (action) => action.startsWith("knowledge"), prefix: "knowledge", prefixLabel: "全部知识库动作" },
  {
    label: "合规与调阅",
    match: (action) => action.startsWith("compliance."),
    prefix: "compliance.",
    prefixLabel: "全部合规与调阅动作",
  },
  { label: "文件体检", match: (action) => action.startsWith("file_check."), prefix: "file_check.", prefixLabel: "全部文件体检动作" },
  {
    label: "企业情报",
    match: (action) => action.startsWith("company_intel."),
    prefix: "company_intel.",
    prefixLabel: "全部企业情报动作",
  },
  { label: "联网检索", match: (action) => action.startsWith("research."), prefix: "research.", prefixLabel: "全部联网检索动作" },
  { label: "章节与审查", match: (action) => action.startsWith("section.") },
  { label: "审计链", match: (action) => action.startsWith("audit."), prefix: "audit.", prefixLabel: "全部审计链动作" },
  { label: "账号与系统", match: () => true },
];

export const AUDIT_ACTION_GROUPS: ReadonlyArray<{
  label: string;
  prefix?: string;
  prefixLabel?: string;
  items: ReadonlyArray<{ value: string; label: string }>;
}> = (() => {
  // 每个动作只归入第一个匹配的分组；最后的「账号与系统」只兜底未被前面分组认领的动作。
  const buckets = ACTION_GROUP_SPECS.map(() => [] as Array<{ value: string; label: string }>);
  for (const [value, label] of Object.entries(AUDIT_ACTION_LABELS)) {
    const index = ACTION_GROUP_SPECS.findIndex((spec) => spec.match(value));
    if (index >= 0) buckets[index].push({ value, label });
  }
  return ACTION_GROUP_SPECS.map((spec, index) => ({
    label: spec.label,
    prefix: spec.prefix,
    prefixLabel: spec.prefixLabel,
    items: buckets[index].sort((left, right) => left.label.localeCompare(right.label, "zh-CN")),
  })).filter((group) => group.items.length > 0);
})();

// 资源类型筛选项：按中文名排序；值仍是后端原始码，筛选语义不变。
export const AUDIT_RESOURCE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = Object.entries(
  AUDIT_RESOURCE_LABELS,
)
  .map(([value, label]) => ({ value, label }))
  .sort((left, right) => left.label.localeCompare(right.label, "zh-CN"));
