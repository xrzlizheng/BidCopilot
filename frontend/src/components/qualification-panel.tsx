"use client";

import { Badge, Card } from "@/components/ui";
import { qualificationCategoryLabel, qualificationStatusLabel } from "@/lib/bid-status-labels";
import type { QualificationItem } from "@/lib/types";

export type QualificationResult = {
  items: QualificationItem[];
  summary: Record<string, number>;
};

const STATUS_TONES: Record<string, "green" | "amber" | "rose"> = {
  PASS: "green",
  UNKNOWN: "amber",
  FAIL: "rose",
};

export function QualificationPanel({ result }: { result: QualificationResult | null }) {
  const hasItems = Boolean(result?.items.length);
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">资格预审</h2>
        {hasItems && result ? (
          <div className="flex gap-1">
            <Badge tone="green">通过 {result.summary.PASS ?? 0}</Badge>
            <Badge tone="rose">不满足 {result.summary.FAIL ?? 0}</Badge>
            <Badge tone="amber">待确认 {result.summary.UNKNOWN ?? 0}</Badge>
          </div>
        ) : null}
      </div>
      {!result ? (
        <p className="mt-2 text-sm text-slate-500">点击上方“运行资格预审”。</p>
      ) : !hasItems ? (
        <p className="mt-2 text-sm text-slate-500">未识别到资格要求，无法预审。</p>
      ) : (
        <div className="mt-3 space-y-2">
          {result.items.map((item) => (
            <div
              key={`${item.requirement_index}-${item.text}`}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{qualificationCategoryLabel(item.category)}</span>
                <Badge tone={STATUS_TONES[item.status] ?? "slate"}>
                  {qualificationStatusLabel(item.status)}
                </Badge>
              </div>
              <p className="mt-1 text-slate-700">{item.text}</p>
              <p className="mt-1 text-xs text-slate-500">{item.reason}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
