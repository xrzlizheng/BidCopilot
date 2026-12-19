"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Badge, Button, Input } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { apiFetch } from "@/lib/api";
import { hasPermission, useAuthStore } from "@/lib/auth-store";
import { PROJECT_STATUS_LABELS, projectStatusLabel } from "@/lib/project-status";
import type { Project } from "@/lib/types";

const STATUS_META: Record<
  string,
  { label: string; tone: "green" | "rose" | "amber" | "slate"; hint: string }
> = {
  active: { label: PROJECT_STATUS_LABELS.active, tone: "amber", hint: "正在准备或已投标，尚未出结果" },
  won: { label: PROJECT_STATUS_LABELS.won, tone: "green", hint: "已中标，进入履约阶段" },
  lost: { label: PROJECT_STATUS_LABELS.lost, tone: "rose", hint: "未中标或已废标" },
  cancelled: { label: PROJECT_STATUS_LABELS.cancelled, tone: "slate", hint: "项目已取消，不再继续投标" },
};

// 前端只暴露常用流转；后端 PROJECT_TRANSITIONS 仍是最终校验。
const TRANSITIONS: Record<string, { status: string; label: string; needsReason?: boolean }[]> = {
  active: [
    { status: "won", label: "标记已中标" },
    { status: "lost", label: "标记未中标", needsReason: true },
    { status: "cancelled", label: "取消投标", needsReason: true },
  ],
  won: [{ status: "lost", label: "更正为未中标", needsReason: true }],
  lost: [
    { status: "active", label: "重新激活" },
    { status: "won", label: "更正为已中标" },
  ],
};

export function ProjectStatusActions({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const user = useAuthStore((state) => state.user);
  const canWrite = !user || hasPermission(user.permissions, "project:write");
  const [pending, setPending] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const meta = STATUS_META[project.status] ?? {
    label: projectStatusLabel(project.status),
    tone: "slate" as const,
    hint: "",
  };
  const options = TRANSITIONS[project.status] ?? [];

  const change = useMutation({
    mutationFn: async ({ status, reasonText }: { status: string; reasonText?: string }) =>
      apiFetch<Project>(`/projects/${project.id}/status`, {
        method: "POST",
        body: JSON.stringify({ status, reason: reasonText ?? null }),
      }),
    onSuccess: async () => {
      setPending(null);
      setReason("");
      setMessage("状态已更新");
      await queryClient.invalidateQueries({ queryKey: ["project", project.id] });
      await queryClient.invalidateQueries({ queryKey: ["project-workspace", project.id] });
      await queryClient.invalidateQueries({ queryKey: ["project-result", project.id] });
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      await queryClient.invalidateQueries({ queryKey: ["bid-analytics"] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  async function confirmStatus(option: (typeof TRANSITIONS)[string][number]) {
    const reactivating = option.status === "active";
    const ok = await confirm({
      title: reactivating ? "重新激活项目？" : `确认${option.label}？`,
      description: reactivating
        ? "项目将重新回到「在投」状态，阶段提示会恢复；历史未中标结果仍保留在审计记录中。"
        : "标记后项目进入履约阶段；如需更正，可在项目状态中改为未中标并填写原因。",
      confirmText: reactivating ? "确认重新激活" : "确认已中标",
      tone: "primary",
    });
    if (ok) change.mutate({ status: option.status });
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Badge tone={meta.tone}>{meta.label}</Badge>
      {meta.hint ? <span className="text-xs text-slate-400">{meta.hint}</span> : null}

      {options.length === 0 ? (
        <span className="text-xs text-slate-400">
          {project.status === "cancelled" ? "项目已取消，不再继续投标" : ""}
        </span>
      ) : null}

      {canWrite ? options.map((option) =>
        pending === option.status ? (
          <span key={option.status} className="flex items-center gap-1">
            <Input
              className="h-8 w-52"
              placeholder={
                pending === "cancelled" ? "填写取消/放弃原因（必填）" : "填写未中标原因（必填）"
              }
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <Button
              className="h-8"
              onClick={() => change.mutate({ status: option.status, reasonText: reason })}
              disabled={change.isPending || !reason.trim()}
            >
              确认
            </Button>
            <Button className="h-8" variant="ghost" onClick={() => setPending(null)}>
              取消
            </Button>
          </span>
        ) : (
          <Button
            key={option.status}
            className="h-8"
            variant="secondary"
            onClick={() => {
              if (option.needsReason) {
                setPending(option.status);
                setReason("");
              } else {
                void confirmStatus(option);
              }
            }}
          >
            {option.label}
          </Button>
        ),
      ) : null}

      {message ? <span className="text-xs text-slate-500">{message}</span> : null}
    </div>
  );
}
