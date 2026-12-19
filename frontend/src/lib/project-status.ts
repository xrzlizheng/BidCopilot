export const PROJECT_STATUS_LABELS: Record<string, string> = {
  active: "在投",
  won: "已中标",
  lost: "未中标",
  cancelled: "已取消",
};

export function projectStatusLabel(status: string): string {
  return PROJECT_STATUS_LABELS[status] ?? status;
}
