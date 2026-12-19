import { errorCodeLabel, formatErrorCode } from "@/lib/error-labels";

type WarningLike = { code: string };

type SyncFailureLike = {
  status: string;
  error_code?: string | null;
  error_message?: string | null;
};

// 上游把限流/超时等限制类错误原样透传（如 gateway_104 /「ip 限制」），
// 这类限制处置方式相同：等一会儿再试，因此统一翻译并冷却按钮。
const LIMIT_HINTS = ["rate_limited", "gateway_104", "ip 限制", "限流", "too many"];

/** 把同步告警码格式化为“告警 N 条（中文说明（原始码）、…）”；无告警时返回空串。 */
export function formatSyncWarnings(warnings: WarningLike[]): string {
  if (warnings.length === 0) return "";
  const codes = [...new Set(warnings.map((warning) => formatErrorCode(warning.code)))];
  return ` 告警 ${warnings.length} 条（${codes.join("、")}）。`;
}

/** 同步失败文案：返回是否属于上游限制访问，以及可直接展示的中文说明（保留原始码）。 */
export function formatSyncFailure(run: SyncFailureLike): { limited: boolean; message: string } {
  const code = run.error_code ?? run.status;
  const raw = `${code} ${run.error_message ?? ""}`.toLowerCase();
  const limited = LIMIT_HINTS.some((hint) => raw.includes(hint));
  if (limited) {
    const label = errorCodeLabel(code);
    const shown = label === code ? code : `${label} / ${code}`;
    return {
      limited: true,
      message: `上游限制访问（${shown}）：同一来源短时间请求过多或触发了 IP 限制，本次未入库。建议 1–2 分钟后再试。`,
    };
  }
  return {
    limited: false,
    message: `同步失败：${formatErrorCode(code)} ${run.error_message ?? ""}`.trimEnd(),
  };
}
