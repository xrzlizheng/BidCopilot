"use client";

import { Badge, Button, Card } from "@/components/ui";
import { qualificationCategoryLabel } from "@/lib/bid-status-labels";
import type { ConstraintPayload } from "@/lib/types";
import { Metric } from "./metric";

function money(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const amount = Number(value);
  return Number.isNaN(amount)
    ? String(value)
    : new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(amount);
}

function Panel({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">未识别到相关内容。</p>
      ) : (
        <ul className="space-y-1 text-sm text-slate-600">
          {items.slice(0, 5).map((item, index) => (
            <li key={`${title}-${index}`} className="rounded bg-slate-50 px-2 py-1">{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ConstraintPanel({
  constraint,
  version,
  buildingMatrix,
  runningQualification,
  canWrite = true,
  onBuildMatrix,
  onRunQualification,
}: {
  constraint: ConstraintPayload | null;
  version: number | null;
  buildingMatrix: boolean;
  runningQualification: boolean;
  canWrite?: boolean;
  onBuildMatrix: () => void;
  onRunQualification: () => void;
}) {
  const timelineNotes = Array.isArray(constraint?.parse_meta?.timeline_notes)
    ? constraint.parse_meta.timeline_notes.filter((note): note is string => typeof note === "string")
    : [];
  return (
    <Card className="mt-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">约束集</h2>
          <p className="mt-1 text-xs text-slate-500">
            {version !== null
              ? `版本 v${version} · 解析器 ${String(constraint?.parse_meta?.parser_version || "未知")}`
              : "上传并解析后生成"}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            onClick={onBuildMatrix}
            disabled={!canWrite || version === null || buildingMatrix}
            title={!canWrite ? "当前角色缺少项目编辑权限" : undefined}
          >
            {buildingMatrix ? "生成中…" : "生成评分矩阵"}
          </Button>
          <Button
            variant="secondary"
            onClick={onRunQualification}
            disabled={!canWrite || version === null || runningQualification}
            title={!canWrite ? "当前角色缺少项目编辑权限" : undefined}
          >
            {runningQualification ? "预审中…" : "运行资格预审"}
          </Button>
        </div>
      </div>
      {!constraint ? (
        <p className="mt-4 text-sm text-slate-500">暂无可展示的约束集。</p>
      ) : (
        <div className="mt-4 space-y-5">
          {/^rules-v1\.[0-3]$/.test(String(constraint.parse_meta?.parser_version)) && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              这是旧版解析结果，资格与评分可能包含章节标题或履约条款。请先核对原文，必要时重新上传并复核响应表与决策。
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-4">
            <Metric label="评分项" value={String(constraint.scoring_items.length)} />
            <Metric label="废标条款" value={String(constraint.reject_clauses.length)} />
            <Metric label="资格要求" value={String(constraint.qualification_requirements.length)} />
            <Metric label="预算" value={money(constraint.budget.amount)} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold">评分项</h3>
              {constraint.scoring_items.length === 0 ? (
                <p className="text-sm text-slate-500">未识别到评分项。</p>
              ) : (
                <>
                  <div className="hidden overflow-x-auto rounded-lg border border-slate-200 md:block">
                    <table className="min-w-full text-sm">
                      <thead className="bg-slate-50 text-left text-xs text-slate-500">
                        <tr>
                          <th className="px-3 py-2">评分项</th>
                          <th className="px-3 py-2">分值</th>
                          <th className="px-3 py-2">类别</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {constraint.scoring_items.map((item, index) => (
                          <tr key={`${item.item}-${index}`}>
                            <td className="px-3 py-2">{item.item}</td>
                            <td className="px-3 py-2">{item.score ?? "—"}</td>
                            <td className="px-3 py-2">
                              {item.category ? qualificationCategoryLabel(item.category) : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="space-y-2 md:hidden" role="region" aria-label="约束集评分项卡片">
                    {constraint.scoring_items.map((item, index) => (
                      <div key={`${item.item}-${index}`} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{item.item}</span>
                          <span className="text-xs text-slate-500">分值：{item.score ?? "—"}</span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          类别：{item.category ? qualificationCategoryLabel(item.category) : "—"}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">资格要求</h3>
              {constraint.qualification_requirements.length === 0 ? (
                <p className="text-sm text-slate-500">未识别到资格要求。</p>
              ) : (
                <div className="space-y-2">
                  {constraint.qualification_requirements.map((item, index) => (
                    <div key={`${item.text}-${index}`} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                      <div className="flex items-center gap-2">
                        <Badge>{qualificationCategoryLabel(item.category ?? "OTHER")}</Badge>
                        {item.level ? <span className="text-xs text-slate-500">{item.level}</span> : null}
                        {item.quantity ? <span className="text-xs text-slate-500">数量 ≥ {item.quantity}</span> : null}
                      </div>
                      <p className="mt-1 text-slate-700">{item.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Panel
              title="时间节点"
              items={constraint.timeline.map(
                (item) => `${item.event}：${item.at}${item.needs_confirmation ? "（需人工确认）" : ""}`,
              )}
            />
            <Panel title="废标条款" items={constraint.reject_clauses.map((item) => item.text)} />
            <Panel
              title="暗标"
              items={[
                constraint.dark_bid.required ? "需要暗标处理" : "未识别到暗标要求",
                ...constraint.dark_bid.rules.map((item) => item.text),
              ]}
            />
          </div>
          {timelineNotes.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <p className="font-medium">时间节点需人工核对</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {timelineNotes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}
