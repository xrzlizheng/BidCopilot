"use client";

import { formatDateTime } from "@/lib/datetime";
import type { AuditVerify } from "@/lib/types";

export type AuditVerifyStatus =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "cancelled" }
  | { state: "error"; message: string }
  | { state: "success"; result: AuditVerify; verifiedAt: string | null };

function formatMissingSeqs(result: AuditVerify): string | null {
  if (result.missing_seq_ranges?.length) {
    const ranges = result.missing_seq_ranges.slice(0, 20).map(([start, end]) =>
      start === end ? String(start) : `${start}–${end}`,
    );
    return `${ranges.join("、")}${result.missing_seq_ranges.length > 20 ? "…" : ""}`;
  }
  if (result.missing_seqs?.length) {
    return `${result.missing_seqs.slice(0, 20).join("、")}${
      result.missing_seqs_truncated || result.missing_seqs.length > 20 ? "…" : ""
    }`;
  }
  return null;
}

export function AuditVerifyStatusCard({ status }: { status: AuditVerifyStatus }) {
  if (status.state === "idle") return null;

  if (status.state === "loading") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800"
      >
        <p className="flex items-center gap-2 font-medium">
          <span
            aria-hidden="true"
            className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-200 border-t-blue-600"
          />
          正在校验哈希链，请稍候…
        </p>
        <p className="mt-1 text-xs opacity-80">范围：全租户</p>
      </div>
    );
  }

  if (status.state === "cancelled") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600"
      >
        <p className="font-medium">校验已取消</p>
        <p className="mt-1 text-xs opacity-80">未获得哈希链校验结果；需要时可重新发起校验。</p>
      </div>
    );
  }

  if (status.state === "error") {
    return (
      <div
        role="alert"
        className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
      >
        <p className="font-medium">校验未完成</p>
        <p className="mt-1">服务暂时不可用，未获得哈希链校验结果。</p>
        <p className="mt-1 text-xs opacity-80">{status.message}</p>
        <p className="mt-1 text-xs opacity-80">请稍后重试；这不是哈希链损坏结论。</p>
      </div>
    );
  }

  const { result, verifiedAt } = status;
  const missingSeqs = formatMissingSeqs(result);
  return (
    <div
      role={result.valid ? "status" : "alert"}
      aria-live="polite"
      className={`mb-4 rounded-xl border px-4 py-3 text-sm ${
        result.valid
          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
          : "border-rose-200 bg-rose-50 text-rose-700"
      }`}
    >
      {result.valid
        ? `哈希链完整（${result.events} 条事件）。`
        : `哈希链校验失败（${result.events} 条事件）${
            result.first_bad_seq ? `，首个断点 seq=${result.first_bad_seq}` : ""
          }${
            missingSeqs
              ? `，缺失 seq=${missingSeqs}`
              : ""
          }，请立即排查。`}
      <p className="mt-1 text-xs opacity-80">
        校验时间：{formatDateTime(verifiedAt, { seconds: true })} · 范围：全租户
      </p>
    </div>
  );
}
