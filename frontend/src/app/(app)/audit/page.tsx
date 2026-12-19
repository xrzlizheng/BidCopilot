"use client";

import { Suspense, Fragment, useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";

import { Badge, Button, Card, EmptyState, Loading, PageHeader, Select } from "@/components/ui";
import { AuditVerifyStatusCard } from "@/components/audit-verify-status";
import { apiFetch } from "@/lib/api";
import {
  AUDIT_ACTION_GROUPS,
  AUDIT_RESOURCE_OPTIONS,
  auditActionLabel,
  auditResourceLabel,
} from "@/lib/audit-labels";
import { formatDateTime } from "@/lib/datetime";
import type { AuditEvent, AuditVerify } from "@/lib/types";

type FieldChange = [string | null, string | null];

/** 后端把字段级 before/after 放在 data.changes 里；其余键仍是普通附加数据。 */
function readChanges(data: Record<string, unknown>): Record<string, FieldChange> | null {
  const raw = data?.changes;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (pair): pair is [string, FieldChange] => Array.isArray(pair[1]) && pair[1].length === 2,
  );
  return entries.length ? Object.fromEntries(entries) : null;
}

function AuditDataCell({ data }: { data: Record<string, unknown> }) {
  const changes = readChanges(data);
  if (!changes) {
    return <span>{JSON.stringify(data).slice(0, 200)}</span>;
  }
  const entries = Object.entries(changes);
  const [field, [before, after]] = entries[0];
  return (
    <span className="text-slate-600">
      <span className="font-medium">{field}</span>：{before ?? "—"} → {after ?? "—"}
      {entries.length > 1 ? <span className="text-slate-400">（另有 {entries.length - 1} 项）</span> : null}
    </span>
  );
}

function AuditChangeList({ data }: { data: Record<string, unknown> }) {  const changes = readChanges(data);
  if (!changes) {
    return <p className="mt-1 break-all">{JSON.stringify(data) || "(无附加数据)"}</p>;
  }
  const rest = { ...data };
  delete rest.changes;
  return (
    <div className="mt-1 space-y-1">
      {Object.entries(changes).map(([field, [before, after]]) => (
        <p key={field} className="break-all">
          <span className="font-medium">{field}</span>：{before ?? "—"} → {after ?? "—"}
        </p>
      ))}
      {Object.keys(rest).length ? (
        <p className="break-all text-slate-500">{JSON.stringify(rest)}</p>
      ) : null}
    </div>
  );
}

function AuditInlineDiff({ data }: { data: Record<string, unknown> }) {
  const changes = readChanges(data);
  if (!changes) return null;
  const [field, [before, after]] = Object.entries(changes)[0];
  return (
    <span className="mt-1 block whitespace-normal text-[11px] text-slate-500 md:hidden">
      {field}：{before ?? "—"} → {after ?? "—"}
    </span>
  );
}

function AuditView() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // 筛选与页码以 URL 为初值：刷新、从通知点进来、分享链接都能还原同一个视图。
  const [action, setAction] = useState(() => searchParams.get("action") ?? "");
  const [resourceType, setResourceType] = useState(
    () => searchParams.get("resource_type") ?? "",
  );
  // 按操作人筛选：点表格里的操作人即可只保留该人的事件。
  const [actorId, setActorId] = useState<string | null>(() => searchParams.get("actor_id"));
  const [actorName, setActorName] = useState<string | null>(null);
  const [page, setPage] = useState(() => {
    const raw = Number(searchParams.get("page") ?? "1");
    return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
  });
  const pageSize = 50;
  const [verifyResult, setVerifyResult] = useState<AuditVerify | null>(null);
  const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
  const [verifyCancelled, setVerifyCancelled] = useState(false);
  const verifyAbort = useRef<AbortController | null>(null);
  // 窄屏隐藏了「数据」列，用行展开补齐（桌面端不用展开，列本来就全）。
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // 翻页/改筛选后上一页的展开态不应残留，否则会展开到不相关的行。
  const goToPage = (next: number) => {
    setExpandedId(null);
    setPage(next);
  };

  const actionFilter = action.trim();
  const resourceFilter = resourceType.trim();

  /** 按给定筛选值拼出审计页 URL（当前状态 + 覆盖项）。用 useCallback 稳定引用，
   *  既能让 debounce effect 依赖它、又不至于每次渲染都重建触发。 */
  const buildHref = useCallback(
    (over: { page?: number; actorId?: string | null } = {}) => {
      const nextPage = over.page ?? page;
      const nextActor = over.actorId === undefined ? actorId : over.actorId;
      const params = new URLSearchParams();
      if (actionFilter) params.set("action", actionFilter);
      if (resourceFilter) params.set("resource_type", resourceFilter);
      if (nextActor) params.set("actor_id", nextActor);
      if (nextPage > 1) params.set("page", String(nextPage));
      const query = params.toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [actionFilter, resourceFilter, actorId, page, pathname],
  );

  // 文本输入用 replace（逐字输入不该塞满历史）；翻页、点操作人这类离散操作**立即 push**，
  // 让浏览器后退能一档一档回到上一个筛选状态（放在 debounce 里会合并连续翻页）。
  const goToPageAndPush = (next: number) => {
    setExpandedId(null);
    setPage(next);
    router.push(buildHref({ page: next }), { scroll: false });
  };

  const filterByActorAndPush = (id: string, name: string) => {
    setExpandedId(null);
    setActorId(id);
    setActorName(name);
    setPage(1);
    router.push(buildHref({ page: 1, actorId: id }), { scroll: false });
  };

  // 把当前筛选写回 URL（debounce：输入框逐字输入不必每次改地址栏）。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      router.replace(buildHref(), { scroll: false });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [buildHref, router]);

  // 浏览器前进/后退会改 URL 但不会重挂组件：把 URL 当作外部真相同步回状态。
  // 只在不同值时才 set，避免与上面的回写互相触发成环。
  useEffect(() => {
    const nextAction = searchParams.get("action") ?? "";
    const nextResource = searchParams.get("resource_type") ?? "";
    const nextActor = searchParams.get("actor_id");
    const rawPage = Number(searchParams.get("page") ?? "1");
    const nextPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    setAction((current) => (current === nextAction ? current : nextAction));
    setResourceType((current) => (current === nextResource ? current : nextResource));
    setActorId((current) => (current === nextActor ? current : nextActor));
    setPage((current) => (current === nextPage ? current : nextPage));
  }, [searchParams]);
  const events = useQuery({
    queryKey: ["audit-events", page, actionFilter, resourceFilter, actorId],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      if (actionFilter) params.set("action", actionFilter);
      if (resourceFilter) params.set("resource_type", resourceFilter);
      if (actorId) params.set("actor_id", actorId);
      return apiFetch<{
        items: AuditEvent[];
        total: number;
        unfiltered_total: number;
        actors?: Record<string, { email: string; display_name: string; status?: string }>;
      }>(`/audit/events?${params}`);
    },
  });

  // 操作人显示名：后端按本页 actor_id 返回映射，避免在表格里显示无意义的 UUID 前缀。
  // 映射缺失=账号已删除；status 非 active 时标注「已停用」，两种都保留可审计性。
  const actorLabel = (actorId: string | null | undefined) => {
    if (!actorId) return "系统";
    const actor = events.data?.actors?.[actorId];
    if (!actor) return "已删除用户";
    const name = actor.display_name || actor.email;
    return actor.status && actor.status !== "active" ? `${name}（已停用）` : name;
  };
  // 「已删除 / 已停用」用颜色区分：灰=历史账号不可再登录，琥珀=仍存在但已停用。
  const actorTone = (actorId: string | null | undefined) => {
    if (!actorId) return "text-slate-400";
    const actor = events.data?.actors?.[actorId];
    if (!actor) return "text-slate-400";
    return actor.status && actor.status !== "active" ? "text-amber-700" : "text-slate-500";
  };
  // 悬停补充邮箱，重名时也能确认是谁（审计只看得到，不泄露正文）。
  const actorTitle = (actorId: string | null | undefined) => {
    if (!actorId) return "系统自动执行";
    const actor = events.data?.actors?.[actorId];
    if (!actor) return `账号已删除（${actorId}）`;
    return `${actor.display_name} · ${actor.email}`;
  };
  // 窄屏无法悬停 title：展开行直接展示邮箱，重名或核对账号时也能确认是谁。
  const actorEmail = (actorId: string | null | undefined) => {
    if (!actorId) return null;
    return events.data?.actors?.[actorId]?.email ?? null;
  };
  const verify = useMutation({
    mutationFn: () => apiFetch<AuditVerify>("/audit/verify", { signal: verifyAbort.current?.signal }),
    onMutate: () => {
      // 新一次校验开始后，旧成功/失败结果都可能过期；失败时不能继续显示上次的成功。
      setVerifyResult(null);
      setVerifiedAt(null);
    },
    onSuccess: (result) => {
      setVerifyResult(result);
      setVerifiedAt(new Date().toISOString());
    },
    onSettled: () => {
      verifyAbort.current = null;
    },
  });

  const startVerify = () => {
    verifyAbort.current?.abort();
    verifyAbort.current = new AbortController();
    setVerifyCancelled(false);
    verify.mutate();
  };

  const cancelVerify = () => {
    verifyAbort.current?.abort();
    verifyAbort.current = null;
    setVerifyCancelled(true);
  };

  useEffect(() => () => verifyAbort.current?.abort(), []);

  const total = events.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const filtered = events.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="审计日志"
        subtitle="租户内追加式审计事件与 SHA-256 哈希链校验；不展示客户正文"
        actions={
          verify.isPending ? (
            <Button variant="secondary" onClick={cancelVerify}>
              取消校验
            </Button>
          ) : (
            <Button variant="secondary" onClick={startVerify}>
              验证哈希链
            </Button>
          )
        }
      />
      <AuditVerifyStatusCard
        status={
          verify.isPending
            ? { state: "loading" }
            : verifyCancelled
              ? { state: "cancelled" }
              : verify.isError
              ? {
                  state: "error",
                  message: verify.error instanceof Error ? verify.error.message : "请求失败，请稍后重试",
                }
                : verifyResult
                  ? { state: "success", result: verifyResult, verifiedAt }
                  : { state: "idle" }
        }
      />

      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            className="w-52"
            aria-label="按动作过滤"
            value={actionFilter}
            onChange={(event) => {
              setAction(event.target.value);
              goToPage(1);
            }}
          >
            <option value="">全部动作</option>
            {/* URL 里可能带着未收录的旧动作码/片段：保留它，避免下拉回落到空值误导筛选。 */}
            {actionFilter &&
            !AUDIT_ACTION_GROUPS.some(
              (group) =>
                group.prefix === actionFilter ||
                group.items.some((item) => item.value === actionFilter),
            ) ? (
              <option value={actionFilter}>{auditActionLabel(actionFilter)}</option>
            ) : null}
            {AUDIT_ACTION_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.prefix ? <option value={group.prefix}>{group.prefixLabel}</option> : null}
                {group.items.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
          <Select
            className="w-52"
            aria-label="按资源类型过滤"
            value={resourceType}
            onChange={(event) => {
              setResourceType(event.target.value);
              goToPage(1);
            }}
          >
            <option value="">全部资源类型</option>
            {/* URL 里可能带着未收录资源类型：保留它，避免下拉回落到空值误导筛选。 */}
            {resourceType && !AUDIT_RESOURCE_OPTIONS.some((item) => item.value === resourceType) ? (
              <option value={resourceType}>{auditResourceLabel(resourceType)}</option>
            ) : null}
            {AUDIT_RESOURCE_OPTIONS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </Select>
          <span className="text-sm text-slate-500">
            共 {total} 条{actionFilter || resourceFilter || actorId ? "（筛选后）" : ""} · 第{" "}
            {page}/{totalPages} 页 · 每页 {pageSize} 条
          </span>
          {actorId ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-full border border-electric-500/40 bg-electric-500/10 px-2 py-0.5 text-xs text-electric-700"
              onClick={() => {
                setActorId(null);
                setActorName(null);
                goToPage(1);
              }}
              title="清除操作人筛选"
            >
              {/* 刷新后 actorName 状态会丢，回退用本页 actors 映射解析出名字。 */}
              操作人：{actorName ?? actorLabel(actorId)} ✕
            </button>
          ) : null}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => goToPageAndPush(Math.max(1, page - 1))}
              disabled={page <= 1 || events.isFetching}
            >
              上一页
            </Button>
            <Button
              variant="secondary"
              onClick={() => goToPageAndPush(Math.min(totalPages, page + 1))}
              disabled={page >= totalPages || events.isFetching}
            >
              下一页
            </Button>
          </div>
        </div>

        {/* 操作人列有颜色语义（琥珀=账号已停用），没有图例时用户只能猜。 */}
        <p className="mt-2 text-[11px] text-slate-400">
          操作人：琥珀色为账号已停用，灰色「已删除用户」为账号已删除；点操作人可只看其操作，桌面悬停或窄屏展开行可看邮箱。
        </p>

        {events.isLoading ? (
          <Loading />
        ) : events.error ? (
          <div className="mt-4 text-sm text-rose-600">{events.error.message}</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            text="当前筛选条件下没有审计事件。"
            hint={
              actionFilter || resourceFilter || actorId
                ? `已按「${[actionFilter, resourceFilter, actorId ? `操作人：${actorName ?? ""}` : ""].filter(Boolean).join(" / ")}」筛选；清空筛选可看到全部 ${
                    events.data?.unfiltered_total ?? "—"
                  } 条。`
                : "审计在登录、建项目、审批、导出、改权限等动作后产生。若刚部署完还没有任何操作，这里是空的属正常；也可放宽上方筛选条件。"
            }
          />
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  {/* 窄屏只保留「时间 / 动作 / 资源」，其余列在 md/lg 断点出现，
                      否则要横向滚 4 屏才能看全一行。 */}
                  <th className="hidden whitespace-nowrap py-2 pr-3 md:table-cell">Seq</th>
                  <th className="whitespace-nowrap py-2 pr-3">时间</th>
                  <th className="whitespace-nowrap py-2 pr-3">动作</th>
                  <th className="hidden py-2 pr-3 md:table-cell">资源</th>
                  <th className="hidden whitespace-nowrap py-2 pr-3 lg:table-cell">操作人</th>
                  <th className="hidden py-2 md:table-cell">数据</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((event) => {
                  const expanded = expandedId === event.id;
                  return (
                    <Fragment key={event.id}>
                      <tr className="align-top">
                        <td className="hidden whitespace-nowrap py-2 pr-3 text-slate-500 md:table-cell">
                          {event.seq}
                        </td>
                        {/* 窄屏下横向滚动比把日期折成三行更好读：时间与动作保持单行。 */}
                        <td className="whitespace-nowrap py-2 pr-3 text-slate-500">
                          {formatDateTime(event.created_at, { seconds: true })}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3">
                          {/* 桌面端「数据」列已可见，不需要展开；窄屏才渲染可点击徽标，
                              避免在桌面上留一个点了没反应的按钮。 */}
                          <span className="hidden md:inline-flex" title={event.action}>
                            <Badge tone="blue">{auditActionLabel(event.action)}</Badge>
                          </span>
                          <button
                            type="button"
                            className="text-left md:hidden"
                            aria-expanded={expanded}
                            onClick={() => setExpandedId(expanded ? null : event.id)}
                          >
                            <Badge tone="blue">{auditActionLabel(event.action)}</Badge>
                          </button>
                          {/* 窄屏没有「数据」列，字段变更直接在徽标下面露出一行，
                              不用先点展开才知道这次改了什么。 */}
                          <AuditInlineDiff data={event.data ?? {}} />
                          {/* 资源列在窄屏被隐藏，这里补一个极简对象摘要，
                              否则同一动作的多条事件只能靠时间区分。 */}
                          <span className="mt-0.5 block whitespace-nowrap text-[11px] text-slate-400 md:hidden">
                            {auditResourceLabel(event.resource_type)}
                            {event.resource_id ? ` · ${event.resource_id.slice(0, 8)}` : ""}
                          </span>
                        </td>
                        <td className="hidden max-w-[7rem] py-2 pr-3 md:table-cell">
                          <div className="truncate" title={event.resource_type}>
                            {auditResourceLabel(event.resource_type)}
                          </div>
                          <div className="text-xs text-slate-500">{event.resource_id ?? "—"}</div>
                        </td>
                        <td className="hidden whitespace-nowrap py-2 pr-3 text-xs lg:table-cell">
                          {/* 点操作人即按该人筛选：排查「某人都做了什么」不用翻页找。 */}
                          {event.actor_id ? (
                            <button
                              type="button"
                              className={`underline decoration-dotted underline-offset-2 hover:text-electric-700 ${actorTone(event.actor_id)}`}
                              title={`只看 ${actorTitle(event.actor_id)} 的操作`}
                              onClick={() => {
                                filterByActorAndPush(event.actor_id!, actorLabel(event.actor_id));
                              }}
                            >
                              {actorLabel(event.actor_id)}
                            </button>
                          ) : (
                            <span className={actorTone(event.actor_id)}>
                              {actorLabel(event.actor_id)}
                            </span>
                          )}
                        </td>
                        <td className="hidden max-w-md py-2 text-xs text-slate-600 md:table-cell">
                          <AuditDataCell data={event.data ?? {}} />
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className="md:hidden">
                          <td colSpan={6} className="bg-slate-50/70 px-2 py-2 text-xs text-slate-600">
                            <p className="text-slate-500">
                              Seq {event.seq} · 操作人{" "}
                              {event.actor_id ? (
                                <button
                                  type="button"
                                  className={`underline decoration-dotted underline-offset-2 hover:text-electric-700 ${actorTone(event.actor_id)}`}
                                  title={`只看 ${actorTitle(event.actor_id)} 的操作`}
                                  onClick={() => {
                                    filterByActorAndPush(event.actor_id!, actorLabel(event.actor_id));
                                  }}
                                >
                                  {actorLabel(event.actor_id)}
                                </button>
                              ) : (
                                <span className={actorTone(event.actor_id)}>
                                  {actorLabel(event.actor_id)}
                                </span>
                              )}
                              {actorEmail(event.actor_id)
                                ? `（${actorEmail(event.actor_id)}）`
                                : ""}{" "}
                              · 动作 {event.action} · 资源{" "}
                              {auditResourceLabel(event.resource_type)}（{event.resource_type}）
                              {event.resource_id ? ` · ${event.resource_id.slice(0, 8)}` : ""}
                            </p>
                            <AuditChangeList data={event.data ?? {}} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

// useSearchParams 在 App Router 下需要 Suspense 边界，否则静态预渲染会报错。
export default function AuditPage() {
  return (
    <Suspense fallback={<Loading />}>
      <AuditView />
    </Suspense>
  );
}
