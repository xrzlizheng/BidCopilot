"use client";

import { Badge } from "@/components/ui";
import { coverageStatusLabel } from "@/lib/bid-status-labels";
import type { MatrixRow } from "@/lib/types";

const COVERAGE_TONES: Record<string, "green" | "amber" | "rose"> = {
  covered: "green",
  partial: "amber",
  missing: "rose",
};

function Coverage({ row }: { row: MatrixRow }) {
  if (row.coverage_status === "covered" && !row.matched_assets.length) {
    return <Badge tone="slate">{row.evidence_required.length ? "证据待复核" : "需正文响应"}</Badge>;
  }
  return <Badge tone={COVERAGE_TONES[row.coverage_status] ?? "slate"}>{coverageStatusLabel(row.coverage_status)}</Badge>;
}

export function ScoringMatrix({ rows }: { rows: MatrixRow[] }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-slate-200 md:block">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2">评分项</th>
              <th className="px-3 py-2">分值</th>
              <th className="px-3 py-2">覆盖</th>
              <th className="px-3 py-2">匹配资产</th>
              <th className="px-3 py-2">缺失证据</th>
              <th className="px-3 py-2">章节</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={row.scoring_item_id}>
                <td className="px-3 py-2">{row.item}</td>
                <td className="px-3 py-2">{row.score ?? "—"}</td>
                <td className="px-3 py-2">
                  <Coverage row={row} />
                </td>
                <td className="px-3 py-2 text-slate-600">
                  {row.matched_assets.length ? row.matched_assets.map((asset) => asset.name).join("、") : "—"}
                </td>
                <td className="px-3 py-2 text-slate-600">
                  {row.missing_evidence.length ? row.missing_evidence.join("、") : "—"}
                </td>
                <td className="px-3 py-2 text-slate-600">{row.section_mapping ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 space-y-3 md:hidden" role="region" aria-label="评分响应矩阵卡片">
        {rows.map((row) => (
          <article key={row.scoring_item_id} className="rounded-xl border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-800">{row.item}</p>
              <Coverage row={row} />
            </div>
            <p className="mt-1 text-xs text-slate-500">分值：{row.score ?? "—"}</p>
            <div className="mt-2 space-y-1 text-xs text-slate-600">
              <p>匹配资产：{row.matched_assets.length ? row.matched_assets.map((asset) => asset.name).join("、") : "—"}</p>
              <p>缺失证据：{row.missing_evidence.length ? row.missing_evidence.join("、") : "—"}</p>
              <p>章节：{row.section_mapping ?? "—"}</p>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
