"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";

import { Badge, Button, Card, Input, Loading } from "@/components/ui";
import { apiFetch } from "@/lib/api";

type AutoMatchSettings = {
  enabled: boolean;
  recommend_min_score: number;
  skip_below_score: number;
  auto_create_project: boolean;
  notify: boolean;
  source: string;
};

type AutoMatchRun = {
  enabled: boolean;
  scanned: number;
  matched: number;
  recommend: number;
  review: number;
  skip: number;
  projects_created: number;
  notifications_sent: number;
  errors: number;
};

const DEFAULT_SETTINGS: AutoMatchSettings = {
  enabled: true,
  recommend_min_score: 60,
  skip_below_score: 30,
  auto_create_project: false,
  notify: true,
  source: "default",
};

export function OpportunityAutoMatchSettings() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["opportunity-auto-match-settings"],
    queryFn: () => apiFetch<AutoMatchSettings>("/opportunities/auto-match/settings"),
    retry: false,
  });

  const [form, setForm] = useState<AutoMatchSettings | null>(null);
  useEffect(() => {
    if (query.data) setForm(query.data);
  }, [query.data]);

  const save = useMutation({
    mutationFn: (payload: AutoMatchSettings) =>
      apiFetch<AutoMatchSettings>("/opportunities/auto-match/settings", {
        method: "PATCH",
        body: JSON.stringify({
          enabled: payload.enabled,
          recommend_min_score: payload.recommend_min_score,
          skip_below_score: payload.skip_below_score,
          auto_create_project: payload.auto_create_project,
          notify: payload.notify,
        }),
      }),
    onSuccess: (row) => {
      queryClient.setQueryData(["opportunity-auto-match-settings"], row);
      setForm(row);
      setNotice("自动匹配设置已保存，下一次同步/重算生效。");
    },
    onError: (error) =>
      setNotice(error instanceof Error ? error.message : "保存失败"),
  });

  const run = useMutation({
    mutationFn: () =>
      apiFetch<AutoMatchRun>("/opportunities/auto-match/run", {
        method: "POST",
        // 手动点「按新阈值批量重算」就是要按新阈值重评已有结果，
        // 必须 force=true；否则只会处理「尚未计算」的机会，扫描数永远是 0。
        body: JSON.stringify({ limit: 200, force: true }),
      }),
    onSuccess: (result) => {
      setNotice(
        result.enabled
          ? `批量重算完成：扫描 ${result.scanned} 条，推荐 ${result.recommend} / 复核 ${result.review} / 跳过 ${result.skip}，自动立项 ${result.projects_created} 个。`
          : "自动匹配已关闭，未执行批量重算。",
      );
      queryClient.invalidateQueries({ queryKey: ["opportunities"] });
    },
    onError: (error) =>
      setNotice(error instanceof Error ? error.message : "批量重算失败"),
  });

  if (query.isLoading) return <Loading />;
  if (query.error || !form) {
    return (
      <Card className="mb-4 p-4">
        <p className="text-sm text-rose-600">
          {query.error instanceof Error ? query.error.message : "自动匹配设置不可用"}
        </p>
      </Card>
    );
  }

  // 阈值重叠会让「推荐/复核/跳过」区间打架，后端也会 422，这里先在前端拦住。
  const thresholdInvalid = form.skip_below_score > form.recommend_min_score;

  return (
    <Card className="mb-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={15} className="text-electric-600" />
        <h2 className="text-sm font-semibold">自动匹配设置</h2>
        <Badge tone={form.source === "default" ? "slate" : "blue"}>
          {form.source === "default" ? "默认值" : "租户自定义"}
        </Badge>
        <span className="mono-label ml-auto text-slate-400">
          启发式打分 · 阈值决定「推荐立项 / 人工复核 / 跳过」
        </span>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={form.enabled}
            onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
          />
          启用自动匹配
        </label>
        <label className="text-xs text-slate-500">
          推荐阈值（≥ 分）
          <Input
            className="mt-1"
            type="number"
            min={0}
            max={100}
            value={form.recommend_min_score}
            onChange={(event) =>
              setForm({ ...form, recommend_min_score: Number(event.target.value) })
            }
          />
        </label>
        <label className="text-xs text-slate-500">
          跳过阈值（&lt; 分）
          <Input
            className="mt-1"
            type="number"
            min={0}
            max={100}
            value={form.skip_below_score}
            onChange={(event) =>
              setForm({ ...form, skip_below_score: Number(event.target.value) })
            }
          />
        </label>
        <div className="space-y-1 text-sm text-slate-700">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={form.auto_create_project}
              onChange={(event) =>
                setForm({ ...form, auto_create_project: event.target.checked })
              }
            />
            推荐即自动立项
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={form.notify}
              onChange={(event) => setForm({ ...form, notify: event.target.checked })}
            />
            命中后发通知
          </label>
        </div>
      </div>

      {thresholdInvalid ? (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          跳过阈值不能大于推荐阈值，否则「推荐/复核/跳过」区间重叠；请先修正再保存。
        </p>
      ) : null}

      <p className="mt-2 text-[11px] leading-5 text-slate-400">
        只有「资格自检通过」且分数达到推荐阈值的机会才会判为「推荐立项」并自动建项目；
        资格未确认（正文缺资格要求或企业资质库无匹配）时最高只到「人工复核」，不会自动立项。
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          onClick={() => save.mutate(form)}
          disabled={save.isPending || thresholdInvalid}
        >
          {save.isPending ? "保存中…" : "保存设置"}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setForm(DEFAULT_SETTINGS);
            setNotice("已填入系统默认值（推荐 60 / 跳过 30 / 关闭自动立项），点「保存设置」生效。");
          }}
          disabled={save.isPending}
        >
          恢复默认值
        </Button>
        <Button onClick={() => run.mutate()} disabled={run.isPending || !form.enabled}>
          {run.isPending ? "重算中…" : "按新阈值批量重算"}
        </Button>
        {!form.enabled ? (
          <span className="text-xs text-slate-500">自动匹配已关闭，批量重算不可用。</span>
        ) : null}
      </div>

      {notice ? (
        <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{notice}</p>
      ) : null}
    </Card>
  );
}
