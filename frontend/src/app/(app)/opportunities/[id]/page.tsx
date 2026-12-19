"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge, Button, Card, Loading, PageHeader } from "@/components/ui";
import { BuyerIntelCard } from "@/components/buyer-intel-card";
import { useConfirm } from "@/components/confirm-dialog";
import { EnterpriseIntelPanel } from "@/components/enterprise-intel-panel";
import { OpportunityMatchPanel } from "@/components/opportunity-match-panel";
import { hasPermission, useAuthStore } from "@/lib/auth-store";
import { apiFetch } from "@/lib/api";
import { formatErrorCode } from "@/lib/error-labels";
import { formatDateTime } from "@/lib/datetime";
import { opportunitySourceLabel } from "@/lib/source-labels";
import { SafeHtml, safeHttpUrl } from "@/lib/safe-html";
import type { OpportunityDetail, Project } from "@/lib/types";

const INFO_TYPES: Record<string, string> = {
  tender: "招标",
  planned: "拟建",
  award: "中标",
  other: "其他",
};

function formatMoney(value: string | number | null): string {
  if (value === null || value === "") return "—";
  const amount = Number(value);
  // 与机会中心卡片保持同一口径：金额带币种，避免只看到裸数字。
  return Number.isNaN(amount)
    ? String(value)
    : `CNY ${new Intl.NumberFormat("zh-CN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount)}`;
}

export default function OpportunityDetailPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const confirm = useConfirm();
  const canCreate = hasPermission(user?.permissions, "project:write") && hasPermission(user?.permissions, "project:read");
  const canWrite = hasPermission(user?.permissions, "opportunity:write");
  const query = useQuery({
    queryKey: ["opportunity", params.id],
    queryFn: () => apiFetch<OpportunityDetail>(`/opportunities/${params.id}`),
  });

  const favorite = useMutation({
    mutationFn: (next: boolean) =>
      apiFetch(`/opportunities/${params.id}/favorite`, { method: next ? "POST" : "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["opportunity", params.id] }),
  });

  const createProject = useMutation({
    mutationFn: (separate: boolean) =>
      apiFetch<Project>("/projects", {
        method: "POST",
        body: JSON.stringify({ opportunity_id: params.id, separate_project: separate || undefined }),
      }),
    onSuccess: (project) => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["opportunity", params.id], refetchType: "none" });
      router.push(`/projects/${project.id}`);
    },
    onError: (error) => {
      if ("code" in error && error.code === "opportunity_already_converted") void query.refetch();
    },
  });

  if (query.isLoading) return <Loading />;
  if (query.error) return <div className="text-sm text-rose-600">{query.error.message}</div>;
  if (!query.data) return null;
  const item = query.data;

  // 防御：即使后端历史数据里仍有对象存储路径，也不当正文渲染
  const contentRaw = (item.content_html ?? "").trim();
  const looksLikeStorageRef =
    contentRaw.length > 0 &&
    !/[\s<>]/.test(contentRaw) &&
    /\/(files)\/|\.(pdf|docx?|xlsx?|zip|ofd)$/i.test(contentRaw);
  const hasRenderableContent = contentRaw.length > 0 && !looksLikeStorageRef;
  // 上游可能只给纯文本（没有 HTML）：纯文本用 pre-wrap 直接展示，别误报“仅列表口径”。
  const textContent = (item.content_text ?? "").trim();
  const safeSourceUrl = safeHttpUrl(item.source_url);

  return (
    <>
      <PageHeader
        title={item.title}
        subtitle={`${opportunitySourceLabel(item.source)} · 抓取于 ${formatDateTime(item.fetched_at)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" href="/opportunities">
              返回
            </Link>
            {/* 中标/合同公告是已经定标的存量项目，从它“转为投标项目”会凭空造出一个不存在的机会。 */}
            {item.linked_project_id ? (
              <Link href={`/projects/${item.linked_project_id}`} className="rounded-lg bg-electric-600 px-3 py-2 text-sm text-white">打开已有项目</Link>
            ) : null}
            {item.info_type === "award" || !canCreate ? null : (
              <Button
                variant="secondary"
                onClick={async () => {
                  const separate = Boolean(item.linked_project_id);
                  if (separate && !(await confirm({
                    title: "确认从同一商机另立项目？",
                    description: "仅在分包或重投时使用。将新增一个独立项目并计入项目用量，不会覆盖原项目。",
                    confirmText: "确认另立",
                  }))) return;
                  createProject.mutate(separate);
                }}
                disabled={createProject.isPending}
              >
                {createProject.isPending ? "创建中…" : item.linked_project_id ? "另立项目" : "转为投标项目"}
              </Button>
            )}
            <Button onClick={() => favorite.mutate(!item.is_favorite)} disabled={favorite.isPending}>
              {item.is_favorite ? "取消收藏" : "收藏"}
            </Button>
          </div>
        }
      />

      {createProject.error || favorite.error ? (
        <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {createProject.error ? `立项失败：${createProject.error.message}` : `收藏操作失败：${favorite.error?.message}`}
        </div>
      ) : null}
      {item.detail_error && item.detail_error.code !== "empty" ? (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          详情拉取失败：{formatErrorCode(item.detail_error.code)} · {item.detail_error.message}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge
              tone={
                item.detail_status === "full"
                  ? "green"
                  : item.detail_status === "attachment"
                    ? "blue"
                    : "amber"
              }
            >
              {item.detail_status === "full"
                ? "全文"
                : item.detail_status === "attachment"
                  ? "附件原文"
                  : "仅列表口径"}
            </Badge>
            <Badge tone="blue">{INFO_TYPES[item.info_type] ?? item.info_type}</Badge>
            {item.industry.map((industry) => (
              <Badge key={industry}>{industry}</Badge>
            ))}
          </div>
          {hasRenderableContent ? (
            <SafeHtml
              className="text-sm leading-7 text-slate-700 [&_h1]:mb-3 [&_h1]:text-xl [&_h2]:mb-2 [&_h2]:text-lg [&_p]:mb-3 [&_table]:w-full [&_td]:border [&_td]:border-slate-200 [&_td]:p-2 [&_th]:border [&_th]:border-slate-200 [&_th]:p-2"
              html={item.content_html as string}
            />
          ) : textContent ? (
            <div className="whitespace-pre-wrap text-sm leading-7 text-slate-700">
              {textContent}
            </div>
          ) : item.detail_status === "attachment" ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-6 text-center">
              <p className="text-sm font-medium text-slate-700">该公告正文为附件文件</p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-slate-500">
                上游返回的是 PDF / Word 附件，系统未解析附件正文，因此这里不展示以免把存储路径当正文。
                请打开原文查看完整内容。
              </p>
              {safeSourceUrl ? (
                <a
                  className="mt-3 inline-flex items-center gap-1 rounded-xl bg-white px-3 py-2 text-xs font-medium text-blue-600 ring-1 ring-slate-200 hover:bg-blue-50"
                  href={safeSourceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  打开原文 ↗
                </a>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              当前只有列表字段。详情正文未返回或拉取失败，系统不会用猜测内容填充。
            </p>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">基本信息</h2>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-slate-500">采购人</dt>
              <dd>{item.buyer ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">代理机构</dt>
              <dd>{item.agency ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">地区</dt>
              <dd>{item.region ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">预算</dt>
              <dd>
                {item.budget_amount === null || item.budget_amount === undefined ? (
                  <span className="text-slate-400">公告未披露</span>
                ) : (
                  formatMoney(item.budget_amount)
                )}
              </dd>
            </div>
            {item.info_type === "award" ? (
              <div>
                <dt className="text-slate-500">中标金额</dt>
                <dd>
                  {item.win_bid_amount === null || item.win_bid_amount === undefined ? (
                    <span className="text-slate-400">公告未披露</span>
                  ) : (
                    formatMoney(item.win_bid_amount)
                  )}
                </dd>
              </div>
            ) : null}
            <div>
              <dt className="text-slate-500">项目编号</dt>
              <dd>{item.project_code ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">发布时间</dt>
              <dd>{formatDateTime(item.publish_at)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">投标截止</dt>
              <dd>
                {item.info_type === "award"
                  ? // 中标/合同公告已定标，没有也无需投标截止时间。
                    <span className="text-slate-400">不适用（已定标）</span>
                  : item.bid_deadline
                    ? formatDateTime(item.bid_deadline)
                    : "源未提供"}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">原文</dt>
              <dd>
                {safeSourceUrl ? (
                  <a className="text-blue-600 hover:underline" href={safeSourceUrl} target="_blank" rel="noreferrer">
                    打开来源
                  </a>
                ) : (
                  "—"
                )}
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      {item.awards.length > 0 ? (
        <Card className="mt-4 p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">中标记录</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-left text-xs text-slate-500">
                <tr>
                  <th className="whitespace-nowrap pb-2 pr-3">中标人</th>
                  <th className="whitespace-nowrap pb-2 pr-3">金额</th>
                  <th className="whitespace-nowrap pb-2 pr-3">时间</th>
                  <th className="whitespace-nowrap pb-2">来源</th>
                </tr>
              </thead>
              <tbody>
                {item.awards.map((award, index) => {
                  const safeAwardUrl = safeHttpUrl(award.source_url);
                  return (
                    <tr key={`${award.winner}-${index}`} className="border-t border-slate-100">
                      <td className="py-2 pr-3">{award.winner}</td>
                      <td className="whitespace-nowrap py-2 pr-3">{formatMoney(award.win_amount)}</td>
                      <td className="whitespace-nowrap py-2 pr-3">{formatDateTime(award.award_at)}</td>
                      <td className="whitespace-nowrap py-2">
                        {safeAwardUrl ? (
                          <a className="text-blue-600 hover:underline" href={safeAwardUrl} target="_blank" rel="noreferrer">
                            原文
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <BuyerIntelCard opportunityId={params.id} buyer={item.buyer} />
      <EnterpriseIntelPanel
        companyName={item.buyer}
        title="采购人企业情报"
        description="对采购人做工商、信用与关联关系核验；公告名称不规范时先用「主体匹配」锚定企业。"
      />

      {/* 中标公告是“已经结束的项目”，对它算投标匹配度没有意义，
          只保留竞争情报用途，避免面板显示「跳过 / 匹配 0」让人以为功能坏了。 */}
      {item.info_type === "award" ? (
        <Card className="mt-4 p-5">
          <h2 className="text-sm font-semibold">投标匹配度</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            这是一条中标公告，项目已经定标，不参与投标匹配度测算。可用于了解采购人既往采购与中标供应商格局；
            如需评估新机会，请查看同采购人的招标类公告。
          </p>
        </Card>
      ) : (
        <OpportunityMatchPanel opportunityId={params.id} canWrite={canWrite} />
      )}
    </>
  );
}
