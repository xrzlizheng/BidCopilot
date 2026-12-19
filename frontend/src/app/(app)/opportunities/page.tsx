"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  Database,
  Globe,
  MapPin,
  Radar,
  Search,
  SlidersHorizontal,
  Star,
} from "lucide-react";

import { Badge, Button, Card, EmptyState, Input, Loading, PageHeader, Select } from "@/components/ui";
import { OpportunityMatchBadges, type OpportunityMatchSummary } from "@/components/opportunity-match-panel";
import { OpportunitySubscriptions } from "@/components/opportunity-subscriptions";
import { OpportunityAutoMatchSettings } from "@/components/opportunity-auto-match-settings";
import { WebIntelPanel } from "@/components/web-intel-panel";
import { apiFetch } from "@/lib/api";
import { hasPermission, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, formatRelativeTime } from "@/lib/datetime";
import { formatSyncFailure, formatSyncWarnings } from "@/lib/sync-copy";
import { opportunitySourceLabel } from "@/lib/source-labels";
import type { ListResponse, OpportunityListItem, SyncRun } from "@/lib/types";

function formatDate(value: string | null): string {
  return value ? value.slice(0, 10) : "—";
}

function formatMoney(value: string | number | null): string {
  if (value === null || value === "") return "—";
  const amount = Number(value);
  if (Number.isNaN(amount)) return String(value);
  // 金额统一带币种、统一两位小数：卡片与详情必须是同一个数，不能一个取整一个带小数。
  return `CNY ${new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)}`;
}

const INFO_TYPES: Record<string, string> = {
  tender: "招标",
  planned: "拟建",
  award: "中标",
  other: "其他",
};

const INFO_TONES: Record<string, "blue" | "amber" | "green" | "slate"> = {
  tender: "blue",
  planned: "amber",
  award: "green",
  other: "slate",
};

const INFO_TYPE_CODES: Record<string, string> = {
  tender: "1",
  planned: "2",
  award: "3",
};

export default function OpportunitiesPage() {
  return (
    <Suspense fallback={<Loading />}>
      <OpportunitiesView />
    </Suspense>
  );
}

function OpportunitiesView() {
  const searchParams = useSearchParams();
  const source = searchParams.get("source") === "web" ? "web" : "data";
  const newOnly = searchParams.get("new") === "1";
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const canSync = hasPermission(user?.permissions, "opportunity:sync");
  const canWrite = hasPermission(user?.permissions, "opportunity:write");
  const [q, setQ] = useState("");
  const [infoType, setInfoType] = useState("");
  const [favorite, setFavorite] = useState(false);
  const [buyerWatch, setBuyerWatch] = useState(false);
  const [region, setRegion] = useState("");
  const [industry, setIndustry] = useState("");
  const [budgetMin, setBudgetMin] = useState("");
  const [budgetMax, setBudgetMax] = useState("");
  const [publishFrom, setPublishFrom] = useState("");
  const [publishTo, setPublishTo] = useState("");
  const [orderBy, setOrderBy] = useState("publish_at");
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("系统集成");
  const [showSubscriptions, setShowSubscriptions] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  // 被限流后的冷却秒数：期间禁用「同步机会」，避免连续点击加剧上游限流。
  const [syncCooldown, setSyncCooldown] = useState(0);
  // 窄屏默认收起筛选，先让用户看到内容。
  const [filtersOpen, setFiltersOpen] = useState(false);
  // 条件标签超过 4 条时是否展开，便于逐条移除被折叠的条件。
  const [chipsExpanded, setChipsExpanded] = useState(false);
  // 覆盖诊断从失败/未加载恢复后给一次可见反馈，避免用户不清楚重试有没有生效。
  const [coverageRecovered, setCoverageRecovered] = useState(false);
  // 相对时间需要"现在"，长会话下定时重算，否则「3 分钟前」会一直停在原值。
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [newWindowStart, setNewWindowStart] = useState(
    () => new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
  );

  useEffect(() => {
    if (newOnly) {
      setNewWindowStart(new Date(Date.now() - 24 * 3600 * 1000).toISOString());
      setPage(1);
    }
  }, [newOnly]);
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (infoType) params.set("info_type", infoType);
  if (favorite) params.set("favorite", "true");
  if (buyerWatch) params.set("buyer_watch", "true");
  if (newOnly) params.set("created_after", newWindowStart);
  if (region.trim()) params.set("region", region.trim());
  if (industry.trim()) params.set("industry", industry.trim());
  if (budgetMin.trim()) params.set("budget_min", budgetMin.trim());
  if (budgetMax.trim()) params.set("budget_max", budgetMax.trim());
  if (publishFrom) params.set("publish_from", publishFrom);
  if (publishTo) params.set("publish_to", publishTo);
  params.set("order_by", orderBy);
  params.set("page", String(page));
  params.set("page_size", "20");

  const query = useQuery({
    queryKey: ["opportunities", params.toString()],
    queryFn: () =>
      apiFetch<ListResponse<OpportunityListItem & { match?: OpportunityMatchSummary | null }>>(
        `/opportunities?${params.toString()}`,
      ),
  });

  const coverage = useQuery({
    queryKey: ["opportunity-coverage"],
    queryFn: () =>
      apiFetch<{
        total_opportunities: number;
        active_subscriptions: number;
        items: { name: string; matched: number; zero_hit: boolean }[];
      }>("/opportunities/coverage"),
  });

  const sync = useMutation({
    mutationFn: () =>
      apiFetch<SyncRun>("/opportunities/sync", {
        method: "POST",
        body: JSON.stringify({
          keywords: keyword.trim() ? [keyword.trim()] : [],
          info_types: ["1", "2", "3"],
          page_size: 20,
        }),
      }),
    onSuccess: (run) => {
      if (run.status === "succeeded") {
        setSyncMessage(
          `同步完成：抓取 ${run.rows_fetched} 条，入库 ${run.rows_upserted} 条，新增 ${run.rows_new} 条。${formatSyncWarnings(run.warnings)}`,
        );
      } else {
        const failure = formatSyncFailure(run);
        setSyncMessage(failure.message);
        if (failure.limited) setSyncCooldown(60);
      }
      queryClient.invalidateQueries({ queryKey: ["opportunities"] });
    },
    onError: (error) => setSyncMessage(error instanceof Error ? error.message : "同步失败"),
  });
  // 限流后的冷却倒计时：到点自动恢复按钮，不用用户刷新页面。
  useEffect(() => {
    if (syncCooldown <= 0) return;
    const timer = window.setTimeout(() => setSyncCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [syncCooldown]);
  // 每 30 秒推进一次"现在"，让相对时间保持新鲜（60s 内的变化肉眼可感知，30s 足够）。
  // 标签页隐藏时暂停，回到前台立刻补一次，避免后台空转。
  useEffect(() => {
    let timer: number | null = null;
    const tick = () => setNowTick(Date.now());
    const start = () => {
      if (timer !== null) return;
      timer = window.setInterval(tick, 30_000);
    };
    const stop = () => {
      if (timer === null) return;
      window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        tick();
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  // 覆盖诊断「曾失败」标记：只有真的坏过再恢复才提示「已恢复」，
  // 切换筛选引起的正常重新取数不该闪这个徽标。
  const coverageWasBroken = useRef(false);
  useEffect(() => {
    if (coverage.isError) coverageWasBroken.current = true;
  }, [coverage.isError]);
  useEffect(() => {
    if (!coverage.data || !coverageWasBroken.current) return;
    coverageWasBroken.current = false;
    setCoverageRecovered(true);
    const timer = window.setTimeout(() => setCoverageRecovered(false), 4000);
    return () => window.clearTimeout(timer);
  }, [coverage.data]);

  const toggleFavorite = useMutation({
    mutationFn: ({ id, next }: { id: string; next: boolean }) =>
      apiFetch(`/opportunities/${id}/favorite`, { method: next ? "POST" : "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["opportunities"] }),
  });

  const watchBuyer = useMutation({
    mutationFn: (buyer: string) =>
      apiFetch("/opportunities/buyer-watchlist", {
        method: "POST",
        body: JSON.stringify({ buyer_name: buyer }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["opportunities"] }),
  });

  const totalPages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.page_size)) : 1;
  const items = query.data?.items ?? [];
  // 最近一次抓取时间：取本页最新 fetched_at，给用户一个不依赖瞬时徽标的「数据新鲜度」。
  const latestFetchedAt = items.reduce<string | null>((latest, item) => {
    if (!item.fetched_at) return latest;
    return !latest || item.fetched_at > latest ? item.fetched_at : latest;
  }, null);
  const advancedFilterCount = [
    region.trim(),
    industry.trim(),
    budgetMin.trim(),
    budgetMax.trim(),
    publishFrom,
    publishTo,
    orderBy !== "publish_at" ? orderBy : "",
  ].filter(Boolean).length;
  // 窄屏收起筛选时，把生效中的条件写出来，避免用户忘记自己在筛选状态。
  // 每条都带清除动作：标签可直接点掉，不用展开再改。
  const resetPage = () => setPage(1);
  const activeFilters: { label: string; clear: () => void }[] = [
    q.trim()
      ? { label: `关键词：${q.trim()}`, clear: () => (setQ(""), resetPage()) }
      : null,
    infoType
      ? {
          label: `类型：${INFO_TYPES[infoType] ?? infoType}`,
          clear: () => (setInfoType(""), resetPage()),
        }
      : null,
    favorite ? { label: "仅看收藏", clear: () => (setFavorite(false), resetPage()) } : null,
    buyerWatch
      ? { label: "仅看关注采购人", clear: () => (setBuyerWatch(false), resetPage()) }
      : null,
    newOnly
      ? {
          label: "只看新商机",
          // newOnly 来自 URL，只能导航回去清除
          clear: () => {
            window.location.href = "/opportunities";
          },
        }
      : null,
    region.trim()
      ? { label: `地区：${region.trim()}`, clear: () => (setRegion(""), resetPage()) }
      : null,
    industry.trim()
      ? { label: `行业：${industry.trim()}`, clear: () => (setIndustry(""), resetPage()) }
      : null,
    budgetMin.trim()
      ? { label: `预算下限：${budgetMin.trim()}`, clear: () => (setBudgetMin(""), resetPage()) }
      : null,
    budgetMax.trim()
      ? { label: `预算上限：${budgetMax.trim()}`, clear: () => (setBudgetMax(""), resetPage()) }
      : null,
    publishFrom
      ? { label: `发布起：${publishFrom}`, clear: () => (setPublishFrom(""), resetPage()) }
      : null,
    publishTo
      ? { label: `发布止：${publishTo}`, clear: () => (setPublishTo(""), resetPage()) }
      : null,
    orderBy !== "publish_at"
      ? { label: `排序：${orderBy}`, clear: () => (setOrderBy("publish_at"), resetPage()) }
      : null,
  ].filter((item): item is { label: string; clear: () => void } => Boolean(item));
  const activeFilterLabels = activeFilters.map((item) => item.label);
  const clearAllFilters = () => {    setQ("");
    setInfoType("");
    setFavorite(false);
    setBuyerWatch(false);
    setRegion("");
    setIndustry("");
    setBudgetMin("");
    setBudgetMax("");
    setPublishFrom("");
    setPublishTo("");
    setOrderBy("publish_at");
    resetPage();
    if (newOnly) window.location.href = "/opportunities";
  };

  return (
    <>
      <PageHeader
        eyebrow="DISCOVER / INTELLIGENCE"
        title="机会中心"
        subtitle="统一情报入口：KeepRisk 数据接口商机与联网检索线索分别标注来源；检索结果需人工核实。"
        actions={
          source === "data" && canSync ? (
            // 窄屏下输入框 + 按钮并排会把「同步机会」挤成两行，改成上下堆叠。
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <Input
                className="w-full sm:w-48"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="同步关键词"
              />
              <Button
                className="whitespace-nowrap"
                onClick={() => sync.mutate()}
                disabled={sync.isPending || syncCooldown > 0}
                title={syncCooldown > 0 ? `上游限流冷却中，约 ${syncCooldown} 秒后可重试` : undefined}
              >
                <Radar size={15} />
                {sync.isPending
                  ? "同步中…"
                  : syncCooldown > 0
                    ? `限流冷却 ${syncCooldown}s`
                    : "同步机会"}
              </Button>
            </div>
          ) : null
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200/70 bg-white/70 p-1.5 shadow-sm">
        <Link
          href="/opportunities"
          scroll={false}
          aria-current={source === "data" ? "page" : undefined}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
            source === "data"
              ? "bg-slate-900 text-white shadow-sm"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Database size={14} />
          数据接口商机
          <span
            className={`tabular rounded-full px-1.5 py-0.5 text-[10px] ${
              source === "data" ? "bg-white/15 text-white" : "bg-slate-100 text-slate-500"
            }`}
            // 徽标只放数字（窄屏与「联网情报」并排时加前缀会挤压）；
            // 是「筛选命中」还是「库内总数」在下方统计行里写清楚。
            title={activeFilters.length ? "当前筛选命中的商机数" : "库内商机总数"}
          >
            {query.data?.total ?? "—"}
          </span>
        </Link>
        <Link
          href="/opportunities?source=web"
          scroll={false}
          aria-current={source === "web" ? "page" : undefined}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
            source === "web"
              ? "bg-slate-900 text-white shadow-sm"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Globe size={14} />
          联网情报
        </Link>
        <span className="mono-label ml-auto hidden px-3 text-slate-400 sm:inline">
          统一入口 · 来源分开标注
        </span>
      </div>

      <div className={source === "data" ? "" : "hidden"}>
          {syncMessage ? (
          <div className="mb-4 rounded-xl border border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-600">
            {syncMessage}
          </div>
        ) : null}
  
        <Card className="mb-4 p-4">
          {/* 窄屏首屏只有 844px 高，整块筛选会把第一张机会卡片顶到折叠线以下；
              默认收起，需要时再展开（桌面端始终展示）。 */}
          <div className="mb-3 flex items-center justify-between sm:hidden">
            <span className="text-xs text-slate-500">
              筛选条件{activeFilterLabels.length ? `（${activeFilterLabels.length}）` : ""}
            </span>
            <Button
              type="button"
              variant="secondary"
              className="h-8 px-3 text-xs"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((value) => !value)}
            >
              {filtersOpen ? "收起" : "展开"}
            </Button>
          </div>
          {!filtersOpen && activeFilters.length ? (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 sm:hidden">
              {activeFilters.slice(0, chipsExpanded ? activeFilters.length : 4).map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 active:bg-slate-200"
                  aria-label={`移除筛选 ${item.label}`}
                  onClick={item.clear}
                >
                  {item.label}
                  <span aria-hidden className="text-slate-400">
                    ×
                  </span>
                </button>
              ))}
              {activeFilters.length > 4 ? (
                <button
                  type="button"
                  className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500 underline decoration-dotted underline-offset-2"
                  aria-expanded={chipsExpanded}
                  onClick={() => setChipsExpanded((value) => !value)}
                >
                  {chipsExpanded ? "收起" : `另 ${activeFilters.length - 4} 项`}
                </button>
              ) : null}
              <button
                type="button"
                className="text-[11px] text-slate-500 underline decoration-dotted underline-offset-2"
                onClick={clearAllFilters}
              >
                清除全部
              </button>
            </div>
          ) : null}
          <div className={filtersOpen ? "" : "hidden sm:block"}>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              setPage(1);
              queryClient.invalidateQueries({ queryKey: ["opportunities"] });
            }}
          >
            <label className="min-w-56 flex-1 text-xs font-medium text-slate-500">
              关键词
              <Input
                className="mt-1.5"
                value={q}
                onChange={(event) => {
                  setQ(event.target.value);
                  setPage(1);
                }}
                placeholder="搜索标题或已缓存正文"
                aria-describedby="opportunity-search-scope"
              />
            </label>
            <label className="text-xs font-medium text-slate-500">
              类型
              <Select
                className="mt-1.5"
                value={infoType}
                onChange={(event) => {
                  setInfoType(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">全部</option>
                <option value="tender">招标</option>
                <option value="planned">拟建</option>
                <option value="award">中标</option>
              </Select>
            </label>
            <label className="flex h-10 items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={favorite}
                onChange={(event) => {
                  setFavorite(event.target.checked);
                  setPage(1);
                }}
              />
              仅看收藏
            </label>
            <label className="flex h-10 items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={buyerWatch}
                onChange={(event) => {
                  setBuyerWatch(event.target.checked);
                  setPage(1);
                }}
              />
              仅看关注采购人
            </label>
            <Link
              href={newOnly ? "/opportunities" : "/opportunities?new=1"}
              scroll={false}
              className={`inline-flex h-10 items-center rounded-xl border px-3 text-sm transition ${
                newOnly
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              只看新商机
            </Link>
            {canSync ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setShowSubscriptions((value) => !value)}
              >
                <Radar size={14} /> {showSubscriptions ? "收起订阅" : "订阅管理"}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              aria-expanded={showAdvancedFilters}
              onClick={() => setShowAdvancedFilters((value) => !value)}
            >
              <SlidersHorizontal size={14} /> 更多筛选
              {advancedFilterCount ? `（${advancedFilterCount}）` : ""}
            </Button>
            {showAdvancedFilters ? (
            <div className="flex w-full flex-wrap items-end gap-3 border-t border-slate-100 pt-3">
              <label className="text-xs font-medium text-slate-500">
                地区
                <Input
                  className="mt-1.5 w-32"
                  value={region}
                  onChange={(event) => {
                    setRegion(event.target.value);
                    setPage(1);
                  }}
                  placeholder="例如：广东"
                />
              </label>
              <label className="text-xs font-medium text-slate-500">
                行业
                <Input
                  className="mt-1.5 w-32"
                  value={industry}
                  onChange={(event) => {
                    setIndustry(event.target.value);
                    setPage(1);
                  }}
                  placeholder="例如：IT 信息化"
                />
              </label>
              <label className="text-xs font-medium text-slate-500">
                预算下限
                <Input
                  className="mt-1.5 w-32"
                  type="number"
                  min={0}
                  value={budgetMin}
                  onChange={(event) => {
                    setBudgetMin(event.target.value);
                    setPage(1);
                  }}
                  placeholder="元"
                />
              </label>
              <label className="text-xs font-medium text-slate-500">
                预算上限
                <Input
                  className="mt-1.5 w-32"
                  type="number"
                  min={0}
                  value={budgetMax}
                  onChange={(event) => {
                    setBudgetMax(event.target.value);
                    setPage(1);
                  }}
                  placeholder="元"
                />
              </label>
              <label className="text-xs font-medium text-slate-500">
                发布起
                <Input
                  className="mt-1.5 w-40"
                  type="date"
                  value={publishFrom}
                  onChange={(event) => {
                    setPublishFrom(event.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <label className="text-xs font-medium text-slate-500">
                发布止
                <Input
                  className="mt-1.5 w-40"
                  type="date"
                  value={publishTo}
                  onChange={(event) => {
                    setPublishTo(event.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <label className="text-xs font-medium text-slate-500">
                排序
                <Select
                  className="mt-1.5"
                  value={orderBy}
                  onChange={(event) => {
                    setOrderBy(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="publish_at">发布时间（新→旧）</option>
                  <option value="budget">预算（高→低）</option>
                  <option value="match">订阅匹配度</option>
                </Select>
              </label>
              {orderBy === "match" ? (
                <span className="mono-label pb-2 text-slate-400">
                  加权分排序 · 徽标为命中条件种类
                </span>
              ) : null}
            </div>
            ) : advancedFilterCount ? (
              <p className="w-full text-xs text-slate-500">
                已启用 {advancedFilterCount} 个高级筛选，点击「更多筛选」查看或修改。
              </p>
            ) : null}
            <Button type="submit" variant="secondary">
              <Search size={14} /> 筛选
            </Button>
          </form>
          <p id="opportunity-search-scope" className="mt-2 text-xs text-slate-500">
            关键词仅搜索本地标题和已缓存正文。未缓存正文的公告只匹配标题，筛选不会自动拉取详情。
          </p>
          </div>
        </Card>

        {showSubscriptions && canSync ? (
          <OpportunitySubscriptions
            defaults={{
              keyword: q,
              infoTypes: infoType ? [INFO_TYPE_CODES[infoType] ?? "1"] : ["1", "2", "3"],
              industry,
              budgetMin,
              budgetMax,
              publishFrom,
              publishTo,
            }}
          />
        ) : null}

        {showSubscriptions && canSync ? <OpportunityAutoMatchSettings /> : null}
  
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span className="flex flex-wrap items-center gap-2">
            <span>
              共 <span className="tabular font-semibold text-slate-800">{query.data?.total ?? 0}</span> 条
              {activeFilters.length ? "（筛选命中）" : ""}
              {q ? ` · 关键词「${q}」` : ""}
              {infoType ? ` · ${INFO_TYPES[infoType] ?? infoType}` : ""}
              {newOnly ? " · 仅最近 24 小时新入库" : ""}
              {activeFilters.length
                ? coverage.data
                  ? ` · 库内共 ${coverage.data.total_opportunities} 条`
                  : coverage.isError
                    ? " · 库内总数暂不可用"
                    : ""
                : ""}
            </span>
            {/* 恢复反馈放在统计行，统计行与覆盖诊断共用同一次请求，一处恢复即两处都恢复。 */}
            {coverageRecovered ? (
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">
                数据已恢复
              </span>
            ) : null}
          </span>
          {/* 窄屏优先显示「命中数 / 库内数 / 覆盖诊断」，来源与本页条数属次要信息，避免这一行折成 3 行。 */}
          <span className="hidden sm:inline">
            本页 {items.length} 条
            {latestFetchedAt
              ? ` · 本页最近抓取 ${formatRelativeTime(latestFetchedAt, new Date(nowTick))}（${formatDateTime(latestFetchedAt)}）`
              : ""}
          </span>
          {coverage.data ? (
            <span>
              覆盖诊断：{coverage.data.active_subscriptions} 个启用订阅 · 零命中{" "}
              {coverage.data.items.filter((item) => item.zero_hit).length} 个 · 库内{" "}
              {coverage.data.total_opportunities} 条
            </span>
          ) : coverage.isFetching || coverage.isLoading ? (
            <span className="text-slate-400">覆盖诊断加载中…</span>
          ) : (
            // 失败或未加载（idle）都要给入口，否则用户只能刷新整页。
            <button
              type="button"
              className="text-xs text-amber-700 underline decoration-dotted underline-offset-2 disabled:opacity-60"
              onClick={() => coverage.refetch()}
              disabled={coverage.isFetching}
            >
              {coverage.isError ? "覆盖诊断暂不可用，点击重试" : "覆盖诊断未加载，点击重试"}
            </button>
          )}
        </div>
  
        {query.isLoading ? (
          <Loading />
        ) : query.error ? (
          <div className="text-sm text-rose-600">{query.error.message}</div>
        ) : items.length === 0 ? (
          <Card>
            <EmptyState
              text={activeFilters.length ? "未找到符合筛选条件的机会，请调整关键词或其他条件。" : "暂无机会。管理员可先执行同步。"}
            />
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => (
              <Card
                key={item.id}
                className="group flex flex-col p-4 transition hover:border-aurora-500/35 hover:shadow-glow"
              >
                {/* 徽标多时（招标 + 命中 + 决策 + 匹配 + 命中分组 + 正文状态）必须换行，
                    否则会横向溢出并压到标题上。 */}
                <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Badge tone={item.source === "demo" ? "amber" : "slate"}>{opportunitySourceLabel(item.source)}</Badge>
                    <Badge tone={INFO_TONES[item.info_type] ?? "slate"}>
                      {INFO_TYPES[item.info_type] ?? item.info_type}
                    </Badge>
                    {item.info_type !== "award" && typeof item.match_hits === "number" ? (
                      <Badge tone={item.match_hits > 0 ? "green" : "slate"}>
                        命中 {item.match_hits} 项
                      </Badge>
                    ) : null}
                    {/* 中标公告已定标，投标匹配度对它没有意义，不显示匹配徽标。 */}
                    {item.info_type !== "award" ? <OpportunityMatchBadges match={item.match} /> : null}
                  </div>
                  <span className="shrink-0">
                    <Badge tone={item.detail_status === "full" ? "green" : "amber"}>
                      {item.detail_status === "full" ? "正文已拉取" : "列表口径"}
                    </Badge>
                  </span>
                </div>
                <Link
                  href={`/opportunities/${item.id}`}
                  className="mt-3 line-clamp-2 text-[15px] font-semibold leading-6 text-slate-800 transition group-hover:text-electric-600"
                >
                  {item.title}
                </Link>
                <div className="mt-3 space-y-1.5 text-xs text-slate-500">
                  <p className="flex items-center gap-1.5">
                    <Building2 size={13} /> {item.buyer ?? "采购人未披露"}
                    {item.buyer && !item.explanation?.buyer_watched && canWrite ? (
                      <button
                        type="button"
                        className="ml-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-500 hover:border-amber-300 hover:text-amber-700"
                        onClick={() => watchBuyer.mutate(item.buyer as string)}
                      >
                        关注采购人
                      </button>
                    ) : item.explanation?.buyer_watched ? (
                      <span className="ml-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                        已关注
                      </span>
                    ) : null}
                  </p>
                  <p className="flex items-center gap-1.5">
                    <MapPin size={13} /> {item.region ?? "地区未披露"}
                  </p>
                  <p className="flex items-center gap-1.5">
                    <CalendarDays size={13} /> {formatDate(item.publish_at)}
                  </p>
                  {item.explanation?.reasons?.length ? (
                    <p className="text-emerald-700">
                      {item.explanation.reasons.slice(0, 2).join(" · ")}
                    </p>
                  ) : null}
                  {item.explanation?.risks?.length ? (
                    <p className="text-amber-700">{item.explanation.risks.slice(0, 2).join(" · ")}</p>
                  ) : null}
                </div>
                <div className="mt-4 flex items-end justify-between border-t border-slate-100 pt-3">
                  <div>
                    {/* 中标类公告几乎没有预算，但有中标金额：显示用户真正关心的那个数。 */}
                    <p className="mono-label text-slate-400">
                      {item.info_type === "award" ? "WON AMOUNT" : "BUDGET"}
                    </p>
                    {item.info_type === "award" ? (
                      item.win_bid_amount === null || item.win_bid_amount === undefined ? (
                        <p className="mt-1 text-xs text-slate-400">公告未披露中标金额</p>
                      ) : (
                        <p className="tabular mt-1 text-lg font-semibold text-slate-900">
                          {formatMoney(item.win_bid_amount)}
                        </p>
                      )
                    ) : item.budget_amount === null || item.budget_amount === undefined ? (
                      <p className="mt-1 text-xs text-slate-400">公告未披露预算</p>
                    ) : (
                      <p className="tabular mt-1 text-lg font-semibold text-slate-900">
                        {formatMoney(item.budget_amount)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="收藏"
                      className="rounded-lg p-2 text-slate-400 transition hover:bg-amber-50 hover:text-amber-600"
                      onClick={() => toggleFavorite.mutate({ id: item.id, next: true })}
                    >
                      <Star size={15} />
                    </button>
                    <Link
                      href={`/opportunities/${item.id}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-slate-700"
                    >
                      查看 <ArrowRight size={12} />
                    </Link>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
  
        <div className="mt-4 flex items-center justify-between text-sm text-slate-500">
          <span>第 {page} / {totalPages} 页</span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
              上一页
            </Button>
            <Button
              variant="secondary"
              disabled={page >= totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      </div>

      <div className={source === "web" ? "" : "hidden"}>
        <WebIntelPanel />
      </div>
    </>
  );
}
