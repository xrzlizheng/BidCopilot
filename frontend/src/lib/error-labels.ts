const ERROR_CODE_LABELS: Record<string, string> = {
  config_missing: "接入配置缺失",
  unavailable: "服务不可用",
  rate_limited: "请求限流",
  unauthorized: "未授权",
  contract_error: "接口异常",
  transport_error: "上游连接失败",
  invalid_response: "上游响应异常",
  invalid_payload: "上游数据格式异常",
  no_normalizable_items: "无可解析公告",
  content_attachment_only: "仅附件内容",
  missing_title: "公告缺少标题",
  missing_uid: "公告缺少编号",
  invalid_item: "公告数据格式异常",
  all_sections_failed: "上游各接口均失败",
  mcp_not_configured: "MCP 接入未配置",
  mcp_response_error: "MCP 响应异常",
};

export function errorCodeLabel(value: string): string {
  return ERROR_CODE_LABELS[value] ?? value;
}

export function formatErrorCode(value: string): string {
  const label = errorCodeLabel(value);
  return label === value ? value : `${label}（${value}）`;
}
