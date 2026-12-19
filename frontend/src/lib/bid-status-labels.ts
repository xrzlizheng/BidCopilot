const QUALIFICATION_STATUS_LABELS: Record<string, string> = {
  PASS: "通过",
  FAIL: "不满足",
  UNKNOWN: "待确认",
};

const DECISION_STATUS_LABELS: Record<string, string> = {
  Go: "建议投标",
  "Conditional Go": "有条件投标",
  "No-Go": "不建议投标",
};

const DECISION_STATUS_TONES: Record<string, "green" | "amber" | "rose"> = {
  Go: "green",
  "Conditional Go": "amber",
  "No-Go": "rose",
};

const COVERAGE_STATUS_LABELS: Record<string, string> = {
  covered: "有证据",
  partial: "证据不完整",
  missing: "缺证据",
};

const BUYER_MATCH_MODE_LABELS: Record<string, string> = {
  exact: "精确匹配",
  fuzzy: "模糊匹配",
};

const QUALIFICATION_CATEGORY_LABELS: Record<string, string> = {
  QUALIFICATION: "资质",
  PERSONNEL: "人员",
  PERFORMANCE: "业绩",
  CREDIT: "信用",
  OTHER: "其他",
};

export function qualificationStatusLabel(value: string): string {
  return QUALIFICATION_STATUS_LABELS[value] ?? value;
}

export function decisionStatusLabel(value: string): string {
  return DECISION_STATUS_LABELS[value] ?? value;
}

export function decisionStatusTone(value: string): "green" | "amber" | "rose" | "slate" {
  return DECISION_STATUS_TONES[value] ?? "slate";
}

export function coverageStatusLabel(value: string): string {
  return COVERAGE_STATUS_LABELS[value] ?? value;
}

export function buyerMatchModeLabel(value: string): string {
  return BUYER_MATCH_MODE_LABELS[value] ?? value;
}

export function qualificationCategoryLabel(value: string): string {
  return QUALIFICATION_CATEGORY_LABELS[value] ?? value;
}
