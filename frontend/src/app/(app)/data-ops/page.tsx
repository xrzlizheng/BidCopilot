"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge, Button, Card, EmptyState, Loading, PageHeader, Select } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { apiFetch } from "@/lib/api";
import { hasPermission, useAuthStore } from "@/lib/auth-store";
import { formatDateTime } from "@/lib/datetime";
import { operationLabel, opportunitySourceLabel, pcodeLabel } from "@/lib/source-labels";
import type { DataOps, OpportunitySubscription } from "@/lib/types";

const STATUS_LABELS: Record<string, string> = {
  ok: "成功",
  succeeded: "成功",
  empty: "无数据",
  failed: "失败",
  rate_limited: "限流",
  unauthorized: "未授权",
  unavailable: "不可用",
  contract_error: "契约错误",
  queued: "排队中",
  running: "运行中",
};

const STATUS_FILTERS = [
  "ok",
  "empty",
  "failed",
  "rate_limited",
  "unauthorized",
  "unavailable",
  "contract_error",
];

const FAILURE_LABELS: Record<string, string> = {
  rate_limited: "上游限流",
  timeout: "请求超时",
  not_configured: "接入未配置",
  no_reason: "未记录具体原因",
};

function statusTone(status: string): "green" | "amber" | "rose" | "slate" {
  if (status === "ok" || status === "succeeded" || status === "empty") return "green";
  if (status === "rate_limited" || status === "unauthorized") return "amber";
  if (status === "failed" || status === "contract_error" || status === "unavailable") return "rose";
  return "slate";
}

export default function DataOpsPage() {
  const [pcodeFilter, setPcodeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [retryMessage, setRetryMessage] = useState<string | null>(null);
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const canReadSubscriptions = hasPermission(user?.permissions, "opportunity:read");
  const query = useQuery({
    queryKey: ["data-ops"],
    queryFn: () => apiFetch<DataOps>("/analytics/data-ops?days=30"),
  });
  // 上游限流退避时，同步健康里只会看到「失败变少」，必须说明是订阅在退避。
  const subscriptions = useQuery({
    queryKey: ["opportunity-subscriptions"],
    queryFn: () =>
      apiFetch<{ items: OpportunitySubscription[] }>("/opportunity-subscriptions"),
    enabled: canReadSubscriptions,
  });
  const backoffSubscriptions = (subscriptions.data?.items ?? []).filter(
    (item) =>
      item.enabled && item.backoff_until && new Date(item.backoff_until).getTime() > Date.now(),
  );
  const earliestBackoff = backoffSubscriptions
    .map((item) => new Date(item.backoff_until as string))
    .sort((a, b) => a.getTime() - b.getTime())[0];
  // 重跑前要能说清「这次重跑之后还剩多少次」，否则确认框只是吓人。
  const quota = useQuery({
    queryKey: ["paid-call-quota"],
    queryFn: () =>
      apiFetch<{
        periods: {
          period: string;
          period_start: string;
          limit: number;
          used: number;
          ledger_charged?: number;
          unaccounted?: number;
        }[];
      }>("/analytics/paid-call-quota"),
    staleTime: 30_000,
  });
  const monthQuota = quota.data?.periods.find((item) => item.period === "month");
  const quotaText = monthQuota
    ? `本月计费调用已用 ${monthQuota.used} / ${monthQuota.limit} 次`
    : null;
  // 配额在调用前预占、台账在调用后写：进程中断会留下「扣了没记账」的差额。
  const unaccounted = monthQuota?.unaccounted ?? 0;
  // 失败同步直接用原始 query_json 重跑，不必回机会中心重填参数。
  const retry = useMutation({
    mutationFn: (runId: string) =>
      apiFetch<{ status: string; rows_upserted: number }>(
        `/opportunities/sync/${runId}/retry`,
        { method: "POST" },
      ),
    onSuccess: (run) => {
      setRetryMessage(
        run.status === "succeeded"
          ? `重跑完成，更新 ${run.rows_upserted} 条商机。`
          : `重跑结束，状态：${STATUS_LABELS[run.status] ?? run.status}`,
      );
      queryClient.invalidateQueries({ queryKey: ["data-ops"] });
    },
    onError: (error) =>
      setRetryMessage(error instanceof Error ? error.message : "重跑失败"),
  });
  const recent = (query.data?.costs.recent ?? []).filter(
    (row) =>
      (!pcodeFilter || row.pcode === pcodeFilter) &&
      (!statusFilter || row.status === statusFilter),
  );
  const pcodeOptions = [...new Set((query.data?.costs.recent ?? []).map((row) => row.pcode))];

  return (
    <>
      <PageHeader
        title="数据运营"
        subtitle="KeepRisk 调用对账与同步健康；按租户统计，不展示密钥或正文"
      />
      {query.isLoading ? (
        <Loading />
      ) : query.error ? (
        <div className="text-sm text-rose-600">{query.error.message}</div>
      ) : !query.data ? (
        <EmptyState
                text="还没有外部数据调用记录。"
                hint="同步商机、查询采购人情报、联网检索等调用会在这里按次留痕并计入用量。先去「机会中心」执行一次同步即可看到。"
              />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <Metric label="调用次数（30 天）" value={String(query.data.costs.total_calls)} />
            <Metric label="计费调用" value={String(query.data.costs.charged_calls)} />
            <Metric label="失败调用（网关接口）" value={String(query.data.costs.failed_calls)} />
            <Metric label="拉取行数" value={String(query.data.costs.rows)} />
          </div>
          {(query.data.costs.config_missing_calls ?? 0) > 0 ? (
            <p className="text-xs text-slate-500">
              另有 {query.data.costs.config_missing_calls} 次同步因 KeepRisk 接入未配置而未发起调用，
              不计入上方调用次数与失败调用；配置完成前这些记录只会出现在「同步健康」的最近失败里。
            </p>
          ) : null}

          {/* items-start：两列高度不同时不要让卡片互相拉伸，避免空态卡片出现大片空白。 */}
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <Card className="min-w-0 p-5">
              <h2 className="text-sm font-semibold">按 pcode 汇总</h2>
              {query.data.costs.by_pcode.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">暂无外部调用记录。</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[420px] text-sm">
                    <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="whitespace-nowrap py-2 pr-3">pcode</th>
                        <th className="whitespace-nowrap py-2 pr-3">调用</th>
                        <th className="whitespace-nowrap py-2 pr-3">计费</th>
                        <th className="whitespace-nowrap py-2 pr-3">失败</th>
                        <th className="whitespace-nowrap py-2">行数</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {query.data.costs.by_pcode.map((row) => (
                        <tr key={row.pcode}>
                          <td className="whitespace-nowrap py-2 pr-3 font-medium">
                            <div>{pcodeLabel(row.pcode)}</div>
                            <div className="text-xs font-normal text-slate-500">{row.pcode}</div>
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3">{row.calls}</td>
                          <td className="whitespace-nowrap py-2 pr-3">{row.charged_calls}</td>
                          <td className="whitespace-nowrap py-2 pr-3">{row.failed_calls}</td>
                          <td className="whitespace-nowrap py-2">{row.rows}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card className="min-w-0 p-5">
              <h2 className="text-sm font-semibold">同步健康</h2>
              {backoffSubscriptions.length > 0 ? (
                <p className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {backoffSubscriptions.length} 个订阅因上游限流处于退避中，不会按原间隔自动同步；
                  最早约 {formatDateTime(earliestBackoff)} 恢复重试（可在「机会中心 → 订阅管理」查看）。
                </p>
              ) : null}
              {quotaText ? (
                <p className="mt-1 text-xs text-slate-500">{quotaText}</p>
              ) : null}
              {unaccounted > 0 ? (
                <p className="mt-1 text-xs text-amber-700">
                  有 {unaccounted} 次配额已扣但台账无对应记录（调用后、记账前进程中断）。无法自动判定
                  KeepRisk 是否计费，若确认未计费可联系管理员核对。
                </p>
              ) : null}
              {retryMessage ? (
                <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {retryMessage}
                </p>
              ) : null}
              {query.data.sources.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">暂无同步运行记录。</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {query.data.sources.map((source) => {
                    // 上游限流 / 超时时手动重跑通常仍会失败：先给解释，按钮保留但换文案。
                    const lastError = source.last_failed_error ?? "";
                    const failureKind = /限流|ip 限制|rate/i.test(lastError)
                      ? "rate_limited"
                      : /timeout|timed out|超时/i.test(lastError)
                        ? "timeout"
                        : /not configured|未配置/.test(lastError)
                          ? "not_configured"
                          : !lastError.trim() || /failed:\s*$/.test(lastError)
                            ? "no_reason"
                            : null;
                    return (
                    <div
                      key={`${source.source}-${source.pcode}`}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium" title={source.source}>
                          {opportunitySourceLabel(source.source)}
                        </span>
                        {(source.attempted ?? source.runs) === 0 && (source.not_started ?? 0) > 0 ? (
                          <Badge tone="amber">未发起</Badge>
                        ) : (
                          <Badge tone={statusTone(source.last_status ?? "unknown")}>
                            {STATUS_LABELS[source.last_status ?? "unknown"] ?? source.last_status ?? "未知"}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-500">
                        <span>运行 {source.runs}</span>
                        <span>成功 {source.succeeded}</span>
                        <span>
                          失败 {source.failed}
                          {source.failed > 0 && source.last_status === "succeeded" ? (
                            <span className="text-slate-400">（历史记录，最近一次已成功）</span>
                          ) : null}
                        </span>
                        {(source.not_started ?? 0) > 0 ? (
                          <span className="text-amber-700">未发起 {source.not_started}</span>
                        ) : null}
                        {source.in_flight ? <span>进行中 {source.in_flight}</span> : null}
                        <span>
                            成功率 {(source.attempted ?? source.runs) > 0 ? `${source.success_rate}%` : "—"}
                        </span>
                      </div>
                      {(source.not_started ?? 0) > 0 ? (
                        <p className="mt-1 text-xs text-amber-700">
                          有 {source.not_started} 次同步因接入未配置而未发起网关调用，不计入失败与成功率。
                        </p>
                      ) : null}
                      {source.failed > 0 && !source.last_failed_error ? (
                        <p className="mt-1 text-xs text-amber-700">
                          有 {source.failed} 次运行未完成，但当时未记录错误原因（多为进程重启中断）；之后的重启会被自动标记为「同步未完成」并带上原因。
                        </p>
                      ) : null}
                      {source.last_not_started_error ? (
                        <p className="mt-1 text-xs text-amber-700">
                          最近未发起：{source.last_not_started_error}
                        </p>
                      ) : null}
                       {source.last_failed_error ? (
                         <p className="mt-1 text-xs text-rose-600">
                          最近失败：{failureKind ? FAILURE_LABELS[failureKind] : source.last_failed_error}
                          {failureKind && FAILURE_LABELS[failureKind] !== source.last_failed_error
                            ? `（${source.last_failed_error}）`
                            : ""}
                        </p>
                      ) : null}
                      {(source.not_started ?? 0) > 0 && !source.last_failed_error ? (
                        <p className="mt-1 text-xs text-amber-700">
                          KeepRisk 接入尚未配置（缺少 API 地址或 App Code）。请联系管理员完成部署配置；配置完成前重跑不会成功，也不会产生计费。
                        </p>
                      ) : null}
                      {failureKind ? (
                        <p className="mt-1 text-xs text-amber-700">
                          {failureKind === "rate_limited"
                            ? "上游正在限流。系统会在下个周期自动重试，此刻手动重跑通常也会被同样限流；确需立即重试可点下方按钮。"
                            : failureKind === "timeout"
                              ? "上次是请求超时（上游未在超时时间内返回）。系统会在下个周期自动重试；立刻重跑可能仍超时。"
                              : failureKind === "not_configured"
                                ? "KeepRisk 接入尚未配置（缺少 API 地址或 App Code）。请联系管理员完成部署配置；配置完成前重跑不会成功，也不会产生计费。"
                                : "上次失败没有记录到具体原因（多为上游未返回内容即断开）。可重跑一次获取最新结果，若持续失败请联系管理员。"}
                        </p>
                      ) : null}
                      {source.failed > 0 && source.last_failed_run_id ? (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <Button
                            className="h-8 px-3 text-xs"
                            variant="secondary"
                            disabled={retry.isPending || failureKind === "not_configured"}
                            onClick={async () => {
                              // 重跑会真实产生一次 KeepRisk 计费调用，先讲清代价。
                              const ok = await confirm({
                                title: "重跑这次同步？",
                                description: [
                                  "会用原查询参数重新请求 KeepRisk，产生一次计费调用（按次计费，未返回名称也计费）；同一查询正在执行时会被拒绝。",
                                  quotaText ? `${quotaText}，本次重跑后为 ${monthQuota!.used + 1} 次。` : "",
                                  failureKind === "rate_limited"
                                    ? "当前上游限流，这次重跑很可能再次失败。"
                                    : failureKind === "timeout"
                                      ? "上次为请求超时，这次重跑可能仍然超时。"
                                      : "",
                                ]
                                  .filter(Boolean)
                                  .join("\n"),
                                confirmText: "重跑（计费一次）",
                                tone: "danger",
                              });
                              if (!ok) return;
                              setRetryMessage(null);
                              retry.mutate(String(source.last_failed_run_id));
                            }}
                          >
                            {retry.isPending
                              ? "重跑中…"
                              : failureKind === "not_configured"
                                ? "接入未配置，无法重跑"
                                : failureKind === "rate_limited"
                                  ? "仍要重跑（可能再次被限流）"
                                  : failureKind === "timeout"
                                    ? "仍要重跑（可能再次超时）"
                                    : "重跑失败同步"}
                          </Button>
                          <span className="text-[11px] text-slate-400">
                            复用该次查询参数，按同一范围重新拉取
                          </span>
                        </div>
                      ) : null}
                    </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">最近调用</h2>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label="按 pcode 过滤"
                  className="w-48"
                  value={pcodeFilter}
                  onChange={(event) => setPcodeFilter(event.target.value)}
                >
                  <option value="">全部 pcode</option>
                  {pcodeOptions.map((pcode) => (
                    <option key={pcode} value={pcode}>
                      {pcodeLabel(pcode)}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="按状态过滤"
                  className="w-36"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                >
                  <option value="">全部状态</option>
                  {STATUS_FILTERS.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABELS[status] ?? status}
                    </option>
                  ))}
                </Select>
                <span className="text-xs text-slate-500">共 {recent.length} 条</span>
              </div>
            </div>
            {recent.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">
                {pcodeFilter || statusFilter ? "当前筛选条件下没有调用记录。" : "暂无调用记录。"}
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="whitespace-nowrap py-2 pr-3">时间</th>
                      <th className="whitespace-nowrap py-2 pr-3">pcode</th>
                      <th className="whitespace-nowrap py-2 pr-3">操作</th>
                      <th className="whitespace-nowrap py-2 pr-3">状态</th>
                      <th className="whitespace-nowrap py-2 pr-3">orderNo</th>
                      <th className="whitespace-nowrap py-2 pr-3">计费</th>
                      <th className="whitespace-nowrap py-2">行数</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recent.map((row) => {
                      const opLabel = operationLabel(row.operation);
                      return (
                      <tr key={`${row.created_at}-${row.operation}-${row.order_no ?? ""}`}>
                        <td className="whitespace-nowrap py-2 pr-3 text-slate-500">
                          {formatDateTime(row.created_at)}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 font-medium">
                          <div>{pcodeLabel(row.pcode)}</div>
                          <div className="text-xs font-normal text-slate-500">{row.pcode}</div>
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3">
                          <div>{opLabel}</div>
                          {opLabel !== row.operation ? (
                            <div className="text-xs text-slate-500">{row.operation}</div>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3">
                          <Badge tone={statusTone(row.status)}>
                            {STATUS_LABELS[row.status] ?? row.status}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 text-xs text-slate-500">
                          {row.order_no ?? "—"}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3">{row.charged ? "是" : "否"}</td>
                        <td className="whitespace-nowrap py-2">{row.rows}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}
