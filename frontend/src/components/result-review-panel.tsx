"use client";

import { useEffect, useState } from "react";

import { Badge, Button, Card, Input, Select } from "@/components/ui";
import { formatDateTime } from "@/lib/datetime";
import type { BidResult } from "@/lib/types";

const LOSS_REASONS = [
  ["price", "报价"],
  ["technical", "技术方案"],
  ["qualification", "资格/资质"],
  ["compliance", "合规/格式"],
  ["relationship", "客户关系"],
  ["budget", "预算/流标"],
  ["other", "其他"],
] as const;

const OUTCOME_LABELS: Record<string, string> = {
  won: "中标",
  lost: "未中标",
  cancelled: "流标/终止",
};
const OUTCOME_TONES: Record<string, "green" | "rose" | "slate"> = {
  won: "green",
  lost: "rose",
  cancelled: "slate",
};

const EMPTY_RESULT = {
  outcome: "won",
  win_amount: "",
  loss_reason: "price",
  competitor: "",
  notes: "",
};

export type ResultSubmitPayload = {
  outcome: string;
  win_amount: string | null;
  loss_reason: string | null;
  competitor: string | null;
  notes: string | null;
};

function fromResult(result: BidResult | null) {
  if (!result) return { ...EMPTY_RESULT };
  return {
    outcome: result.outcome,
    win_amount: result.win_amount === null ? "" : String(result.win_amount),
    loss_reason: result.loss_reason ?? "price",
    competitor: result.competitor ?? "",
    notes: result.notes ?? "",
  };
}

export function ResultReviewPanel({
  result,
  pending,
  canWrite = true,
  onSave,
}: {
  result: BidResult | null;
  pending: boolean;
  canWrite?: boolean;
  onSave: (payload: ResultSubmitPayload) => Promise<BidResult>;
}) {
  const [form, setForm] = useState(() => fromResult(result));
  const [dirty, setDirty] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (result && !dirty) setForm(fromResult(result));
  }, [result, dirty]);

  function update(field: keyof typeof EMPTY_RESULT, value: string) {
    setDirty(true);
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function submit() {
    setSubmitting(true);
    try {
      const saved = await onSave({
        outcome: form.outcome,
        win_amount: form.outcome === "won" && form.win_amount ? form.win_amount : null,
        loss_reason: form.outcome === "lost" ? form.loss_reason : null,
        competitor: form.competitor || null,
        notes: form.notes || null,
      });
      setForm(fromResult(saved));
      setDirty(false);
    } catch {
      // 页面级消息由父 mutation 负责；这里保留草稿供用户重试。
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="p-5 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">结果复盘</h2>
          <p className="mt-1 text-xs text-slate-500">记录中标/失标与原因，反哺赢率与失标分析。</p>
        </div>
        {result ? (
          <Badge tone={OUTCOME_TONES[result.outcome] ?? "slate"}>
            {OUTCOME_LABELS[result.outcome] ?? result.outcome}
          </Badge>
        ) : null}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Select className="w-full" value={form.outcome} onChange={(event) => update("outcome", event.target.value)}>
          <option value="won">中标</option>
          <option value="lost">未中标</option>
          <option value="cancelled">流标 / 终止</option>
        </Select>
        {form.outcome === "won" ? (
          <Input
            type="number"
            min="0"
            step="0.01"
            placeholder="中标金额（元）"
            value={form.win_amount}
            onChange={(event) => update("win_amount", event.target.value)}
          />
        ) : null}
        {form.outcome === "lost" ? (
          <Select className="w-full" value={form.loss_reason} onChange={(event) => update("loss_reason", event.target.value)}>
            {LOSS_REASONS.map(([value, label]) => (
              <option key={value} value={value}>失标原因：{label}</option>
            ))}
          </Select>
        ) : null}
        <Input
          placeholder="竞争对手（可选）"
          value={form.competitor}
          onChange={(event) => update("competitor", event.target.value)}
        />
        <textarea
          className="min-h-20 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:col-span-2"
          placeholder="复盘备注：关键差距、对手策略、下次改进（可选）"
          value={form.notes}
          onChange={(event) => update("notes", event.target.value)}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-500">
          {result ? `最近记录：${formatDateTime(result.recorded_at)}` : "尚未记录复盘结果。"}
        </span>
        <Button
          onClick={() => void submit()}
          disabled={!canWrite || pending || submitting}
          title={!canWrite ? "当前角色缺少项目编辑权限" : undefined}
        >
          {pending || submitting ? "保存中…" : "保存复盘"}
        </Button>
      </div>
    </Card>
  );
}
