export const COMPLIANCE_RULE_TYPE_LABELS: Record<string, string> = {
  HARD: "硬性规则",
  SOFT: "提示规则",
};

export const FINDING_STATUS_LABELS: Record<string, string> = {
  open: "待处理",
  fixed: "已修复",
  accepted: "已接受",
};

export function complianceRuleTypeLabel(value: string): string {
  return COMPLIANCE_RULE_TYPE_LABELS[value] ?? value;
}

export function findingStatusLabel(value: string): string {
  return FINDING_STATUS_LABELS[value] ?? value;
}
