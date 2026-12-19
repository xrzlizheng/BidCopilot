// 权限治理页的密级、脱敏策略与个人资源归属状态：后端使用英文枚举，展示层统一转中文。
const CLEARANCE_LABELS: Record<string, string> = {
  public: "公开",
  internal: "内部",
  confidential: "机密",
  restricted: "受限",
};

const MASK_STRATEGY_LABELS: Record<string, string> = {
  mask: "掩码",
  hide: "隐藏",
  partial: "部分显示",
};

const OWNER_STATUS_LABELS: Record<string, string> = {
  active: "正常",
  orphaned: "待移交",
};

export function clearanceLabel(value: string): string {
  return CLEARANCE_LABELS[value] ?? value;
}

export function maskStrategyLabel(value: string): string {
  return MASK_STRATEGY_LABELS[value] ?? value;
}

export function ownerStatusLabel(value: string): string {
  return OWNER_STATUS_LABELS[value] ?? value;
}
