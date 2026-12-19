export type IntelStatus =
  | "ok"
  | "empty"
  | "unavailable"
  | "rate_limited"
  | "unauthorized"
  | "contract_error";

const STATUS_LABELS: Record<IntelStatus, string> = {
  ok: "成功",
  empty: "无数据",
  unavailable: "不可用",
  rate_limited: "限流",
  unauthorized: "未授权",
  contract_error: "契约错误",
};

const RISK_LABELS: Record<string, string> = {
  green: "低风险",
  yellow: "中风险",
  red: "高风险",
  unknown: "待确认",
};

export function intelStatusLabel(status: string): string {
  return STATUS_LABELS[status as IntelStatus] ?? status;
}

export function intelStatusTone(status: string): "green" | "slate" | "amber" | "rose" {
  if (status === "ok") return "green";
  if (status === "empty") return "slate";
  if (status === "rate_limited" || status === "unauthorized") return "amber";
  return "rose";
}

export function riskLevelLabel(level: unknown): string {
  const value = level === null || level === undefined || level === "" ? "—" : String(level);
  return RISK_LABELS[value] ?? value;
}

// 企业情报尽调/监管查询按分节返回；分节码是上游英文 key，展示时转成中文并保留原始码。
const SECTION_LABELS: Record<string, string> = {
  basic: "工商基本信息",
  shareholders: "股东",
  beneficial_owner: "受益所有人",
  equity_pledge: "股权质押",
  enforced: "被执行人",
  dishonest: "失信",
  admin_penalty: "行政处罚",
  abnormal_operation: "经营异常",
};

const SECTION_STATUS_LABELS: Record<string, string> = {
  timeout: "请求超时",
  rate_limited: "请求限流",
  not_configured: "未配置",
  failed: "失败",
  error: "出错",
  empty: "无数据",
};

export function intelSectionLabel(code: string): string {
  return SECTION_LABELS[code] ?? code;
}

/** 尽调分节标题：优先展示上游 title，缺失时用分节码中文名兜底。 */
export function intelSectionTitle(title: unknown, key: unknown): string {
  const titleText = typeof title === "string" ? title.trim() : "";
  if (titleText) return titleText;
  const keyText = typeof key === "string" ? key.trim() : "";
  return keyText ? intelSectionLabel(keyText) : "—";
}

export function intelSectionStatusLabel(status: string): string {
  const known = STATUS_LABELS[status as IntelStatus];
  if (known) return known;
  if (SECTION_STATUS_LABELS[status]) return SECTION_STATUS_LABELS[status];
  // 上游把 HTTP 失败压成 http_500 / http_502 之类的状态码。
  const httpMatch = /^http_(\d{3})$/i.exec(status);
  return httpMatch ? `上游返回 ${httpMatch[1]}` : status;
}

/** 尽调分节失败警告：`分节中文名（原始码）：状态中文`；无状态时只显示分节名。 */
export function formatIntelWarning(warning: { code: string; message?: string }): string {
  const label = intelSectionLabel(warning.code);
  const head = label === warning.code ? warning.code : `${label}（${warning.code}）`;
  const message = (warning.message ?? "").trim();
  if (!message) return head;
  // 后端 message 形如「股东: timeout」；取最后一个分隔后的状态部分翻译。
  const index = message.lastIndexOf(": ");
  const rawStatus = index >= 0 ? message.slice(index + 2).trim() : message;
  return `${head}：${intelSectionStatusLabel(rawStatus)}`;
}
