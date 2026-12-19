"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  CircleDollarSign,
  ClipboardCheck,
  Gauge,
  Layers3,
  Plus,
  X,
} from "lucide-react";

import { Badge, Button, Card, EmptyState, Input, Loading, PageHeader, Select, StatCard } from "@/components/ui";
import { apiFetch } from "@/lib/api";
import { decisionStatusLabel, decisionStatusTone } from "@/lib/bid-status-labels";
import { projectStatusLabel } from "@/lib/project-status";
import { hasPermission, useAuthStore } from "@/lib/auth-store";
import { dateTimeLocalToIso, deadlineUrgency, formatDateTime } from "@/lib/datetime";
import type { BidAnalytics, Company, Project } from "@/lib/types";
import { useDialogFocus } from "@/lib/use-dialog-focus";

const STATUS_TONES: Record<string, "green" | "amber" | "rose" | "blue" | "slate"> = {
  won: "green",
  lost: "rose",
  active: "blue",
  cancelled: "slate",
};

export default function ProjectsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const canRead = hasPermission(user?.permissions, "project:read");
  const canWrite = hasPermission(user?.permissions, "project:write");
  const canReadCompanies = hasPermission(user?.permissions, "asset:read");
  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    code: "",
    buyer: "",
    bid_deadline: "",
    company_id: "",
  });
  const createDialogRef = useRef<HTMLDivElement>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);

  useDialogFocus({
    open: createOpen,
    dialogRef: createDialogRef,
    onEscape: () => setCreateOpen(false),
    initialFocusSelector: "input",
    returnFocusRef: createButtonRef,
  });

  const [keywordFilter, setKeywordFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [decisionFilter, setDecisionFilter] = useState("");
  const [industryFilter, setIndustryFilter] = useState("");
  const [sortBy, setSortBy] = useState<"created_desc" | "deadline_asc">("created_desc");

  const query = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiFetch<Project[]>("/projects"),
    enabled: canRead,
  });
  // 行业来自来源商机；列表不分页，直接在前端多维筛选与排序（即时、无需额外请求）。
  const industryOptions = Array.from(
    new Set((query.data ?? []).flatMap((project) => project.source_industry ?? [])),
  ).sort();
  const visibleProjects = (query.data ?? [])
    .filter((project) => {
      if (keywordFilter.trim()) {
        const kw = keywordFilter.trim().toLowerCase();
        const hay = `${project.name} ${project.code ?? ""} ${project.buyer ?? ""}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      if (statusFilter && project.status !== statusFilter) return false;
      if (decisionFilter === "none" && project.decision_status) return false;
      if (decisionFilter && decisionFilter !== "none" && project.decision_status !== decisionFilter) {
        return false;
      }
      if (industryFilter && !(project.source_industry ?? []).includes(industryFilter)) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortBy !== "deadline_asc") return 0;
      const ta = a.bid_deadline ? new Date(a.bid_deadline).getTime() : Number.POSITIVE_INFINITY;
      const tb = b.bid_deadline ? new Date(b.bid_deadline).getTime() : Number.POSITIVE_INFINITY;
      return (Number.isNaN(ta) ? Number.POSITIVE_INFINITY : ta) -
        (Number.isNaN(tb) ? Number.POSITIVE_INFINITY : tb);
    });
  const analytics = useQuery({
    queryKey: ["bid-analytics"],
    queryFn: () => apiFetch<BidAnalytics>("/analytics/bid-results"),
    enabled: canRead,
  });
  const companies = useQuery({
    queryKey: ["companies"],
    queryFn: () => apiFetch<Company[]>("/companies"),
    enabled: createOpen && canReadCompanies,
  });

  const createProject = useMutation({
    mutationFn: () =>
      apiFetch<Project>("/projects", {
        method: "POST",
        body: JSON.stringify({
          name: form.name.trim(),
          code: form.code.trim() || null,
          buyer: form.buyer.trim() || null,
          company_id: form.company_id || null,
          bid_deadline: form.bid_deadline ? dateTimeLocalToIso(form.bid_deadline) : null,
        }),
      }),
    onSuccess: (project) => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace"] });
      setCreateOpen(false);
      setForm({ name: "", code: "", buyer: "", bid_deadline: "", company_id: "" });
      router.push(`/projects/${project.id}`);
    },
    onError: (error) => setFormError(error instanceof Error ? error.message : "创建失败"),
  });

  const summary = analytics.data?.summary;
  const decided = summary ? summary.won + summary.lost : 0;
  const topLoss = analytics.data?.by_loss_reason[0];

  if (!canRead) {
    return (
      <>
        <PageHeader
          eyebrow="PORTFOLIO / DELIVERY"
          title="投标项目"
          subtitle="从机会转项目，沿模板、生成、核查、合规与导出推进；结果复盘反哺赢率。"
        />
        <Card className="p-6 text-sm text-slate-600">
          当前账号没有投标项目查看权限（如为平台管理员，请使用客户企业账号进入投标工作区）。
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="PORTFOLIO / DELIVERY"
        title="投标项目"
        subtitle="从机会转项目，沿模板、生成、核查、合规与导出推进；结果复盘反哺赢率。"
        actions={
          <div className="flex items-center gap-2">
            {canWrite ? (
              <Button
                ref={createButtonRef}
                onClick={() => {
                  setFormError(null);
                  setCreateOpen(true);
                }}
              >
                <Plus size={15} /> 新建项目
              </Button>
            ) : null}
            <Link
              href="/templates"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-sm text-slate-700 shadow-sm"
            >
              <Layers3 size={15} /> 模板与技能
            </Link>
          </div>
        }
      />
      {summary ? (
        <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard
            label="中标率"
            value={decided > 0 ? `${summary.win_rate}%` : "—"}
            hint={`已决 ${decided} 个`}
            icon={<Gauge size={16} />}
          />
          <StatCard
            label="已复盘"
            value={`${summary.total} 个`}
            hint={summary.cancelled ? `流标 ${summary.cancelled}` : "中标/未中标/流标"}
            icon={<ClipboardCheck size={16} />}
            tone="electric"
          />
          <StatCard
            label="中标金额"
            value={money(summary.win_amount)}
            hint="复盘累计"
            icon={<CircleDollarSign size={16} />}
            tone="amber"
          />
          <StatCard
            label="主要失标原因"
            value={topLoss ? `${topLoss.label} × ${topLoss.count}` : "—"}
            hint="用于下一轮改进"
            icon={<AlertTriangle size={16} />}
            tone="slate"
          />
        </div>
      ) : null}
      <Card>
        {(query.data?.length ?? 0) > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
            <Input
              aria-label="搜索项目名称、编号或采购人"
              className="w-56"
              placeholder="搜索名称 / 编号 / 采购人"
              value={keywordFilter}
              onChange={(event) => setKeywordFilter(event.target.value)}
            />
            <Select
              aria-label="按状态筛选项目"
              className="w-32"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">全部状态</option>
              <option value="active">在投</option>
              <option value="won">已中标</option>
              <option value="lost">未中标</option>
              <option value="cancelled">已取消</option>
            </Select>
            <Select
              aria-label="按决策筛选项目"
              className="w-36"
              value={decisionFilter}
              onChange={(event) => setDecisionFilter(event.target.value)}
            >
              <option value="">全部决策</option>
              <option value="Go">建议投标</option>
              <option value="Conditional Go">有条件投标</option>
              <option value="No-Go">不建议投标</option>
              <option value="none">未决策</option>
            </Select>
            {industryOptions.length ? (
              <Select
                aria-label="按行业筛选项目"
                className="w-40"
                value={industryFilter}
                onChange={(event) => setIndustryFilter(event.target.value)}
              >
                <option value="">全部行业</option>
                {industryOptions.map((industry) => (
                  <option key={industry} value={industry}>
                    {industry}
                  </option>
                ))}
              </Select>
            ) : null}
            <Select
              aria-label="项目排序方式"
              className="w-40"
              value={sortBy}
              onChange={(event) =>
                setSortBy(event.target.value as "created_desc" | "deadline_asc")
              }
            >
              <option value="created_desc">最新立项优先</option>
              <option value="deadline_asc">投标截止最近优先</option>
            </Select>
            {keywordFilter || statusFilter || decisionFilter || industryFilter ? (
              <Button
                variant="ghost"
                className="h-8 px-2 text-xs"
                onClick={() => {
                  setKeywordFilter("");
                  setStatusFilter("");
                  setDecisionFilter("");
                  setIndustryFilter("");
                }}
              >
                重置筛选
              </Button>
            ) : null}
            <span className="ml-auto text-xs text-slate-500">
              显示 {visibleProjects.length} / {query.data?.length ?? 0} 个
            </span>
          </div>
        ) : null}
        {query.isLoading ? (
          <Loading />
        ) : query.error ? (
          <div className="p-6 text-sm text-rose-600">{query.error.message}</div>
        ) : visibleProjects.length === 0 ? (
          <EmptyState
            text={
              keywordFilter || statusFilter || decisionFilter || industryFilter
                ? "当前筛选条件下暂无匹配项目。"
                : "暂无投标项目。可在机会详情点击“转为投标项目”。"
            }
          />
        ) : (
          <>
            <div className="divide-y divide-slate-100 md:hidden">
              {visibleProjects.map((project) => (
                <Link
                  key={project.id}
                  href={`/projects/${project.id}`}
                  className="block px-4 py-4 active:bg-slate-50"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium leading-6 text-slate-900">{project.name}</p>
                      <p className="mt-0.5 truncate text-xs text-slate-500">{project.code ?? "—"}</p>
                    </div>
                    <ArrowUpRight className="mt-0.5 shrink-0 text-slate-400" size={16} />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge tone={STATUS_TONES[project.status] ?? "slate"}>
                      {projectStatusLabel(project.status)}
                    </Badge>
                    {project.decision_status ? (
                      <Badge tone={decisionStatusTone(project.decision_status)}>
                        {decisionStatusLabel(project.decision_status)}
                      </Badge>
                    ) : (
                      <span className="text-xs text-slate-400">未决策</span>
                    )}
                    {/* 行业来自来源商机（只读），手工立项的项目没有。 */}
                    {(project.source_industry ?? []).map((industry) => (
                      <Badge key={industry} tone="blue">
                        {industry}
                      </Badge>
                    ))}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <p className="text-slate-400">采购人</p>
                      <p className="mt-0.5 truncate text-slate-700">{project.buyer ?? "—"}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <p className="text-slate-400">截止时间</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-slate-700">
                        <span className="truncate">{formatDateTime(project.bid_deadline)}</span>
                        {(() => {
                          const urgency = deadlineUrgency(project.bid_deadline, project.status);
                          return urgency ? <Badge tone={urgency.tone}>{urgency.label}</Badge> : null;
                        })()}
                      </div>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">项目</th>
                  <th className="px-4 py-3">采购人</th>
                  <th className="px-4 py-3">行业</th>
                  <th className="px-4 py-3">截止时间</th>
                  <th className="px-4 py-3">状态</th>
                  <th className="px-4 py-3">决策</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleProjects.map((project) => (
                  <tr key={project.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link className="font-medium hover:underline" href={`/projects/${project.id}`}>
                        {project.name}
                      </Link>
                      <div className="mt-1 text-xs text-slate-500">{project.code ?? "—"}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{project.buyer ?? "—"}</td>
                    <td className="px-4 py-3">
                      {/* 行业来自来源商机；手工立项的项目没有行业，显示「—」而不是编造。 */}
                      {(project.source_industry ?? []).length ? (
                        <div className="flex flex-wrap gap-1">
                          {(project.source_industry ?? []).map((industry) => (
                            <Badge key={industry} tone="blue">
                              {industry}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{formatDateTime(project.bid_deadline)}</span>
                        {(() => {
                          const urgency = deadlineUrgency(project.bid_deadline, project.status);
                          return urgency ? <Badge tone={urgency.tone}>{urgency.label}</Badge> : null;
                        })()}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={STATUS_TONES[project.status] ?? "slate"}>
                        {projectStatusLabel(project.status)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      {project.decision_status ? (
                      <Badge tone={decisionStatusTone(project.decision_status)}>
                        {decisionStatusLabel(project.decision_status)}
                        </Badge>
                      ) : (
                        <span className="text-slate-400">未决策</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>

      {createOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4 py-8"
          role="dialog"
          aria-modal="true"
          aria-label="新建投标项目"
        >
          <div
            ref={createDialogRef}
            className="w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">新建投标项目</h2>
                <p className="mt-1 text-xs text-slate-500">
                  不依赖商机也能立项；招标文件上传后会自动带入约束集与投标截止时间。
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭"
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                onClick={() => setCreateOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-600">项目名称 *</span>
                <Input
                  className="mt-1 w-full"
                  value={form.name}
                  placeholder="如：某市政务云系统集成项目"
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">项目编号</span>
                <Input
                  className="mt-1 w-full"
                  value={form.code}
                  placeholder="可留空"
                  onChange={(event) => setForm((prev) => ({ ...prev, code: event.target.value }))}
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">采购人</span>
                <Input
                  className="mt-1 w-full"
                  value={form.buyer}
                  placeholder="可留空，上传招标文件后可再补"
                  onChange={(event) => setForm((prev) => ({ ...prev, buyer: event.target.value }))}
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">投标截止时间</span>
                <Input
                  className="mt-1 w-full"
                  type="datetime-local"
                  value={form.bid_deadline}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, bid_deadline: event.target.value }))
                  }
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">投标企业</span>
                <Select
                  className="mt-1 w-full"
                  value={form.company_id}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, company_id: event.target.value }))
                  }
                >
                  <option value="">暂不选择</option>
                  {(companies.data ?? []).map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </Select>
              </label>
            </div>

            {formError ? (
              <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{formError}</p>
            ) : null}

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button
                onClick={() => createProject.mutate()}
                disabled={!form.name.trim() || createProject.isPending}
              >
                {createProject.isPending ? "创建中…" : "创建项目"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function money(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const amount = Number(value);
  return Number.isNaN(amount)
    ? String(value)
    : new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(amount);
}
