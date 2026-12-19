"use client";

import { Badge, Button, Card } from "@/components/ui";
import { Metric } from "./metric";
import { formatErrorCode } from "@/lib/error-labels";
import type { Evaluation, EvaluationItem } from "@/lib/types";

const BAND_LABELS: Record<string, string> = {
  strong: "强",
  competitive: "有竞争力",
  weak: "偏弱",
};
const BAND_TONES: Record<string, "green" | "amber" | "rose"> = {
  strong: "green",
  competitive: "amber",
  weak: "rose",
};

function ReviewMeta({ item }: { item: EvaluationItem }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1">
        {item.review_level === "required" ? (
          <Badge tone="rose">强制复核</Badge>
        ) : item.review_level === "suggested" ? (
          <Badge tone="amber">建议复核</Badge>
        ) : item.needs_review ? (
          <Badge tone="amber">需复核</Badge>
        ) : null}
        {item.matrix_conflict ? <Badge tone="rose">矩阵矛盾</Badge> : null}
        {item.confidence_score != null ? (
          <span className="text-xs text-slate-500">
            置信 {item.confidence_score.toFixed(2)}
          </span>
        ) : null}
      </div>
      {/* 复核原因与矩阵矛盾原本只放在 title 悬浮里，移动端无法查看；改为直接展示。 */}
      {item.review_reason ? (
        <p className="mt-1 text-xs text-amber-700">复核原因：{item.review_reason}</p>
      ) : null}
      {item.matrix_conflict ? (
        <p className="mt-1 text-xs text-rose-700">矩阵矛盾：{item.matrix_conflict}</p>
      ) : null}
    </div>
  );
}

function EvidenceList({ item, onLocateEvidence }: { item: EvaluationItem; onLocateEvidence: () => void }) {
  return (
    <>
      {item.evidence.slice(0, 2).map((evidence) => {
        const located = evidence.match(/^(.+?)·(第\d+段)：([\s\S]*)$/);
        return located ? (
          <button
            key={evidence}
            type="button"
            className="mt-1 block text-left text-xs text-slate-500 hover:underline"
            title="跳转到章节面板复核"
            onClick={onLocateEvidence}
          >
            <span className="font-medium text-slate-700">
              {located[1]} · {located[2]}
            </span>
            ：{located[3]}
          </button>
        ) : (
          <p key={evidence} className="mt-1 text-xs text-slate-500">证据：{evidence}</p>
        );
      })}
    </>
  );
}

export function EvaluationPanel({
  evaluation,
  pending,
  canWrite = true,
  onRun,
  onLocateEvidence,
}: {
  evaluation: Evaluation | null;
  pending: boolean;
  canWrite?: boolean;
  onRun: () => void;
  onLocateEvidence: () => void;
}) {
  const summary = evaluation?.result_json.summary;
  // 矩阵矛盾已单独展示；同时后端会把它追加进 gaps，这里去掉重复项，避免用户看到两遍。
  const items = (evaluation?.result_json.items ?? []).map((item) => ({
    ...item,
    gaps: item.gaps.filter((gap) => gap !== item.matrix_conflict),
  }));
  const warnings = evaluation?.result_json.warnings ?? [];
  const coverage = summary?.coverage;
  const partial = coverage !== undefined && coverage.ratio < 1;
  const provisional = summary?.band_status === "provisional";
  const confidence = summary?.confidence_summary;
  const reviewHint =
    [
      confidence ? `建议复核 ${confidence.suggested} 项 · 强制 ${confidence.required} 项` : null,
      summary?.unevaluated_count ? `另有 ${summary.unevaluated_count} 项未评` : null,
      summary?.matrix_conflict_count ? `矩阵矛盾 ${summary.matrix_conflict_count} 项` : null,
    ]
      .filter(Boolean)
      .join("；") || undefined;

  return (
    <Card className="p-5 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">AI 评标模拟</h2>
          <p className="mt-1 text-xs text-slate-500">
            按评分项逐条评分、引用章节证据、标记缺口与需复核项；需配置 LLM 网关。
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={onRun}
          disabled={!canWrite || pending}
          title={!canWrite ? "当前角色缺少项目编辑权限" : undefined}
        >
          {pending ? "评估中…" : "运行 AI 评标"}
        </Button>
      </div>
      {!evaluation ? (
        <p className="mt-3 text-sm text-slate-500">尚未运行 AI 评标。</p>
      ) : evaluation.status !== "completed" ? (
        <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          评估失败：{evaluation.error_code ? formatErrorCode(evaluation.error_code) : "未知错误"}
          {evaluation.error_message ? ` ${evaluation.error_message}` : ""}
        </div>
      ) : !summary ? (
        <p className="mt-3 text-sm text-slate-500">评估结果缺少摘要。</p>
      ) : (
        <div className="mt-3 space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <Metric
              label="总得分"
              value={`${summary.total_score} / ${summary.max_score}`}
              hint={
                partial && coverage
                  ? `已评 ${coverage.evaluated_items}/${coverage.expected_items} 项，应评满分 ${summary.expected_max_score ?? "—"}`
                  : undefined
              }
            />
            <Metric label="得分率" value={`${summary.percentage}%`} hint={partial ? "仅按已评项计算" : undefined} />
            <Metric label="需复核" value={`${summary.needs_review_count} 项`} hint={reviewHint} />
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <p className="text-xs text-slate-500">评级</p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <Badge tone={BAND_TONES[summary.band] ?? "slate"}>{BAND_LABELS[summary.band] ?? summary.band}</Badge>
                {provisional ? <Badge tone="slate">暂定</Badge> : null}
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            模型：{evaluation.model ?? "—"} · 评分项 {coverage?.evaluated_items ?? "—"}/
            {coverage?.expected_items ?? "—"} · 按已评 {coverage?.evaluated_items ?? 0} 项计量（明细见「数据运营」）
          </p>
          {warnings.length ? (
            <ul className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {warnings.slice(0, 5).map((warning) => <li key={warning}>· {warning}</li>)}
            </ul>
          ) : null}
          {summary.overall_summary ? <p className="text-sm text-slate-700">{summary.overall_summary}</p> : null}

          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full text-sm">
              <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-2 pr-3">评分项</th>
                  <th className="py-2 pr-3">得分</th>
                  <th className="py-2 pr-3">理由 / 证据</th>
                  <th className="py-2">缺口</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => (
                  <tr key={item.scoring_item_id}>
                    <td className="py-2 pr-3 align-top">
                      <div className="font-medium">{item.item}</div>
                      <div className="text-xs text-slate-500">{item.category}</div>
                    </td>
                    <td className="py-2 pr-3 align-top">
                      {item.score === null ? <span className="text-slate-400">未评 / {item.max_score}</span> : <><span className="font-semibold">{item.score}</span> / {item.max_score}</>}
                      <div className="mt-1"><ReviewMeta item={item} /></div>
                    </td>
                    <td className="max-w-md py-2 pr-3 align-top">
                      <p className="text-slate-700">{item.rationale}</p>
                      <EvidenceList item={item} onLocateEvidence={onLocateEvidence} />
                    </td>
                    <td className="max-w-xs py-2 align-top text-slate-600">
                      {item.gaps.length === 0 ? "—" : <ul className="list-disc space-y-1 pl-4">{item.gaps.slice(0, 3).map((gap) => <li key={gap}>{gap}</li>)}</ul>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden" role="region" aria-label="AI 评标评分项卡片">
            {items.map((item) => (
              <article key={item.scoring_item_id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-slate-800">{item.item}</p>
                    <p className="text-xs text-slate-500">{item.category}</p>
                  </div>
                  <span className="text-sm font-semibold">{item.score ?? "未评"} / {item.max_score}</span>
                </div>
                <div className="mt-2"><ReviewMeta item={item} /></div>
                <p className="mt-2 text-sm text-slate-700">{item.rationale}</p>
                <EvidenceList item={item} onLocateEvidence={onLocateEvidence} />
                <p className="mt-2 text-xs text-slate-600">缺口：{item.gaps.length ? item.gaps.slice(0, 3).join("、") : "—"}</p>
              </article>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold">主要风险</h3>
              {summary.risks.length === 0 ? <p className="mt-1 text-sm text-slate-500">无</p> : <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-600">{summary.risks.map((risk) => <li key={risk}>{risk}</li>)}</ul>}
            </div>
            <div>
              <h3 className="text-sm font-semibold">整改建议</h3>
              {summary.improvements.length === 0 ? <p className="mt-1 text-sm text-slate-500">无</p> : <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-600">{summary.improvements.map((improvement) => <li key={improvement}>{improvement}</li>)}</ul>}
            </div>
          </div>
          {warnings.length > 0 ? <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{warnings.slice(0, 3).join("；")}</div> : null}
        </div>
      )}
    </Card>
  );
}
