/**
 * 统一时间展示口径。
 *
 * 后端 API 一律返回带时区的 ISO（UTC，形如 2026-12-18T01:30:00Z）。
 * 页面此前直接 `slice(0, 16)`，会把 UTC 当成北京时间显示（差 8 小时）。
 * 产品面向国内投标场景，这里固定按 Asia/Shanghai 渲染；需要多时区时改成
 * 从租户设置读取并在服务端注入同一个值，避免 SSR/CSR 结果不一致。
 */
const TIME_ZONE = "Asia/Shanghai";

const PARTS_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

type DateInput = string | number | Date | null | undefined;

function toParts(value: DateInput): Record<string, string> | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return PARTS_FORMATTER.formatToParts(date).reduce<Record<string, string>>((acc, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});
}

/** `2026-12-18 09:30` / 带秒 `2026-12-18 09:30:00`；空值与非法值返回 `—`。 */
export function formatDateTime(
  value: DateInput,
  options: { seconds?: boolean; dateOnly?: boolean } = {},
): string {
  const parts = toParts(value);
  if (!parts) return "—";
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  if (options.dateOnly) return date;
  const time = `${parts.hour}:${parts.minute}${options.seconds ? `:${parts.second}` : ""}`;
  return `${date} ${time}`;
}

/** 只展示日期（`2026-12-18`），仍按 Asia/Shanghai 换算。 */
export function formatDate(value: DateInput): string {
  return formatDateTime(value, { dateOnly: true });
}

/**
 * 相对时间（`刚刚` / `12 分钟前` / `3 小时前` / `2 天前`）。
 *
 * 用于「数据新鲜度」这类需要快速判断的场景；超过 7 天回退到绝对时间，
 * 避免出现「45 天前」这种反而更难换算的表述。空值与非法值返回 `—`。
 */
export function formatRelativeTime(value: DateInput, now: Date = new Date()): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const diffMs = now.getTime() - date.getTime();
  // 未来时间（时钟漂移）统一按「刚刚」，不显示「-3 分钟前」。
  if (diffMs < 60_000) return "刚刚";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days <= 7) return `${days} 天前`;
  return formatDateTime(date);
}

/** 转为 `datetime-local` 控件所需的东八区本地时间字符串（`YYYY-MM-DDTHH:mm`）。 */
export function toDateTimeLocalValue(value: DateInput): string {
  const parts = toParts(value);
  if (!parts) return "";
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** 把 `datetime-local` 表单值按东八区（+08:00）转成 UTC ISO；空串返回 null。 */
export function dateTimeLocalToIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(`${trimmed}:00+08:00`);
  if (Number.isNaN(parsed.getTime())) {
    const fallback = new Date(trimmed);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }
  return parsed.toISOString();
}

export type DeadlineUrgency = {
  level: "overdue" | "urgent";
  label: string;
  tone: "rose" | "amber";
};

/** 仅对在投项目计算截止时间紧急度：已过期或 ≤72 小时内给出醒目标签。 */
export function deadlineUrgency(
  bidDeadline: DateInput,
  projectStatus?: string | null,
  nowMs: number = Date.now(),
): DeadlineUrgency | null {
  if (projectStatus && projectStatus !== "active") return null;
  if (bidDeadline === null || bidDeadline === undefined || bidDeadline === "") return null;
  const date = bidDeadline instanceof Date ? bidDeadline : new Date(bidDeadline);
  if (Number.isNaN(date.getTime())) return null;
  const diffMs = date.getTime() - nowMs;
  if (diffMs < 0) {
    return { level: "overdue", label: "已逾期", tone: "rose" };
  }
  if (diffMs <= 72 * 3600 * 1000) {
    const hours = diffMs / 3_600_000;
    const label =
      hours < 24
        ? `剩 ${Math.max(1, Math.ceil(hours))} 小时`
        : `剩 ${Math.ceil(hours / 24)} 天`;
    return { level: "urgent", label, tone: "amber" };
  }
  return null;
}
