"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge, Button, Card, EmptyState, ErrorState, Input, Loading } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { SectionBlockEditor } from "@/components/section-block-editor";
import { ApiError, apiDownload, apiFetch } from "@/lib/api";
import { hasPermission, useAuthStore } from "@/lib/auth-store";
import { formatErrorCode } from "@/lib/error-labels";
import {
  clearSectionDraft,
  clearSectionDrafts,
  readSectionDraft,
  writeSectionDraft,
} from "@/lib/section-drafts";
import type {
  BidSection,
  EvidenceLink,
  GenerationRun,
  KnowledgeImageAsset,
  KnowledgeSearchResult,
} from "@/lib/types";

const SECTION_TONES: Record<string, "green" | "amber" | "slate"> = {
  approved: "green",
  draft: "amber",
};
const SECTION_STATUS_LABELS: Record<string, string> = {
  approved: "已审批",
  draft: "草稿",
};
const FACT_TONES: Record<string, "green" | "amber" | "rose" | "slate"> = {
  passed: "green",
  needs_review: "rose",
  pending: "slate",
};
const FACT_STATUS_LABELS: Record<string, string> = {
  passed: "事实核查通过",
  needs_review: "事实核查需复核",
  pending: "待事实核查",
};
const GENERATION_MODE_LABELS: Record<string, string> = {
  rules: "规则草稿",
  llm: "LLM 生成",
  manual: "人工编辑",
};
const EVIDENCE_TONES: Record<string, "green" | "amber" | "rose"> = {
  sourced: "green",
  policy_unverified: "amber",
  unsourced: "rose",
};
const EVIDENCE_STATUS_LABELS: Record<string, string> = {
  sourced: "已找到来源",
  unsourced: "未找到来源",
  policy_unverified: "语料未收录",
};
// 生成语料的来源类型：知识库、招标文件、项目与资产台账；展示时转成中文。
const SOURCE_TYPE_LABELS: Record<string, string> = {
  knowledge: "企业知识库",
  tender: "招标文件",
  project: "项目信息",
  policy_source: "政策原文",
  policy_corpus: "政策语料",
  qualifications: "资质台账",
  personnel: "人员台账",
  performances: "业绩台账",
  credits: "信用台账",
};

function sourceTypeLabel(sourceType: string | null): string | null {
  if (!sourceType) return null;
  return SOURCE_TYPE_LABELS[sourceType] ?? sourceType;
}

function serverSectionHasContent(section: BidSection): boolean {
  if ((section.content_text ?? "").trim().length > 0) return true;
  return (section.content_json ?? []).some((block) => {
    if (block.type === "paragraph") return Boolean(String(block.text ?? "").trim());
    if (block.type === "bullets")
      return (block.items ?? []).some((item: unknown) => String(item ?? "").trim());
    if (block.type === "table") return (block.rows ?? []).length > 0;
    return false;
  });
}

export function ProjectSections({
  projectId,
  onNavigateTab,
  onDirtyChange,
  hasConstraint,
}: {
  projectId: string;
  onNavigateTab?: (tab: "parse" | "produce" | "response" | "deliver") => void;
  onDirtyChange?: (dirty: boolean) => void;
  hasConstraint: boolean;
}) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const user = useAuthStore((state) => state.user);
  const canWrite = hasPermission(user?.permissions, "project:write");
  const canApprove = hasPermission(user?.permissions, "project:approve");
  const canExport = hasPermission(user?.permissions, "project:export");
  const canUseKnowledge = hasPermission(user?.permissions, "knowledge:use");
  const [selectedId, setSelectedId] = useState<string>("");
  const [title, setTitle] = useState("");
  const [blocks, setBlocks] = useState<Array<Record<string, any>>>([]);
  const [acknowledge, setAcknowledge] = useState(false);
  const [showKnowledge, setShowKnowledge] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [blockedExport, setBlockedExport] = useState<
    { dark: boolean; reason: string; kind: "responses" | "sections"; force: boolean } | null
  >(null);
  // 记录编辑器已同步的章节与内容签名：同一章节仅状态变化（如事实核查后重拉）时不重置编辑态。
  const editorSyncRef = useRef<{ sectionId: string; contentKey: string } | null>(null);
  // 已保存基線：用于判断标题/块是否改动，切换章节或页签前提示未保存。
  const savedDraftRef = useRef<{ sectionId: string; title: string; blocksJson: string } | null>(null);
  // 生成/重建成功到服务器新内容同步进编辑器之间，暂停草稿写入，避免把旧编辑态重新写回草稿。
  const suppressDraftWriteRef = useRef(false);

  const sections = useQuery({
    queryKey: ["project-sections", projectId],
    queryFn: () => apiFetch<BidSection[]>(`/projects/${projectId}/sections`),
  });
  const knowledgeImages = useQuery({
    queryKey: ["knowledge-images"],
    queryFn: () => apiFetch<KnowledgeImageAsset[]>("/knowledge/images"),
    staleTime: 60_000,
  });
  const sectionKnowledge = useQuery({
    queryKey: ["section-knowledge", selectedId],
    queryFn: () =>
      apiFetch<KnowledgeSearchResult>(
        `/projects/${projectId}/sections/${selectedId}/knowledge-context`,
      ),
    enabled: Boolean(selectedId) && showKnowledge && canUseKnowledge,
  });
  // 核查明细从服务端读取：刷新页面或切换章节后仍能看到已保存的溯源结果。
  const sectionEvidence = useQuery({
    queryKey: ["section-evidence", selectedId],
    queryFn: () => apiFetch<EvidenceLink[]>(`/sections/${selectedId}/evidence`),
    enabled: Boolean(selectedId),
  });
  const evidence = sectionEvidence.data ?? [];

  useEffect(() => {
    if (!selectedId && sections.data && sections.data.length > 0) {
      setSelectedId(sections.data[0].id);
    }
  }, [selectedId, sections.data]);

  const selected = sections.data?.find((section) => section.id === selectedId) ?? null;
  const needsAcknowledgement = (selected?.unsourced_count ?? 0) > 0;
  const hasSections = (sections.data?.length ?? 0) > 0;
  const nonEmptySections = (sections.data ?? []).filter(serverSectionHasContent);
  const approvableSections = nonEmptySections.filter(
    (section) =>
      section.status !== "approved" &&
      section.factcheck_status === "passed" &&
      section.unsourced_count === 0,
  );
  // 与后端闸门口径一致：只有正文文本（段落/列表/表格）才算有内容；
  // 空章节不能核查、不能审批，这里在编辑区就常驻提示并禁用按钮。
  const sectionHasContent = blocks.some((block) => {
    if (block.type === "paragraph") return Boolean(String(block.text ?? "").trim());
    if (block.type === "bullets")
      return (block.items ?? []).some((item: unknown) => String(item ?? "").trim());
    if (block.type === "table") return (block.rows ?? []).length > 0;
    return false;
  });

  useEffect(() => {
    if (!selected) return;
    const contentKey = `${selected.title}|${selected.content_text ?? ""}|${JSON.stringify(selected.content_json ?? [])}`;
    const previous = editorSyncRef.current;
    // 切换章节、或服务端标题/正文被生成改写时才重新同步；事实核查只改状态，不能清掉核查明细。
    if (previous && previous.sectionId === selected.id && previous.contentKey === contentKey) {
      suppressDraftWriteRef.current = false;
      return;
    }
    editorSyncRef.current = { sectionId: selected.id, contentKey };
    const nextTitle = selected.title;
    const nextBlocks =
      selected.content_json.length > 0
        ? selected.content_json
        : [{ type: "paragraph", text: selected.content_text }];
    setTitle(nextTitle);
    setBlocks(nextBlocks);
    savedDraftRef.current = {
      sectionId: selected.id,
      title: nextTitle,
      blocksJson: JSON.stringify(nextBlocks),
    };
    // 上次离开时若留下未保存草稿（如浏览器后退/刷新绕过确认），返回章节时恢复并提示。
    const draft = canWrite ? readSectionDraft(projectId, selected.id) : null;
    const draftDiffers = Boolean(
      draft && (draft.title !== nextTitle || JSON.stringify(draft.blocks) !== JSON.stringify(nextBlocks)),
    );
    if (draft && draftDiffers) {
      setTitle(draft.title);
      setBlocks(draft.blocks);
      setDraftRestored(true);
    } else {
      setTitle(nextTitle);
      setBlocks(nextBlocks);
      setDraftRestored(false);
      if (draft) clearSectionDraft(projectId, selected.id);
    }
    setAcknowledge(false);
  }, [selected, projectId, canWrite]);

  const savedDraft = savedDraftRef.current;
  const isDirty = Boolean(
    canWrite &&
      selected &&
      savedDraft &&
      savedDraft.sectionId === selected.id &&
      (savedDraft.title !== title || savedDraft.blocksJson !== JSON.stringify(blocks)),
  );
  // 后端 SectionUpdate.title 不限制最小长度；前端拦截空白标题，避免产生无名章节（等当前章节草稿基线同步完再判，避免首帧闪烁）。
  const titleMissing = Boolean(
    selected &&
      canWrite &&
      savedDraft &&
      savedDraft.sectionId === selected.id &&
      title.trim().length === 0,
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // 有未保存改动即写入当前标签页草稿：覆盖后退/前进/程序化跳转等无法确认的离开。
  useEffect(() => {
    if (!selected || !isDirty || suppressDraftWriteRef.current) return;
    writeSectionDraft(projectId, selected.id, { title, blocks });
  }, [selected, projectId, isDirty, title, blocks]);

  useEffect(() => {
    if (!isDirty) suppressDraftWriteRef.current = false;
  }, [isDirty]);

  // 浏览器刷新/关闭前提示；章节切换与页签切换在组件内/父级另行确认。
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  async function switchSection(sectionId: string) {
    if (sectionId === selectedId) return;
    if (isDirty) {
      const ok = await confirm({
        title: "切换章节？",
        description: "当前章节的标题或内容尚未保存，切换后这些修改会丢失。",
        confirmText: "放弃修改并切换",
        tone: "danger",
      });
      if (!ok) return;
    }
    clearSectionDraft(projectId, selectedId);
    setDraftRestored(false);
    // 上一章节的保存/核查/审批提示不适用于新章节，切换时一并清掉。
    setMessage(null);
    setSelectedId(sectionId);
  }

  function discardDraft() {
    if (!selected) return;
    clearSectionDraft(projectId, selected.id);
    const baseline = savedDraftRef.current;
    if (baseline && baseline.sectionId === selected.id) {
      setTitle(baseline.title);
      setBlocks(JSON.parse(baseline.blocksJson) as Array<Record<string, any>>);
    }
    setDraftRestored(false);
  }

  async function confirmDirtyOverwrite(action: "生成章节" | "重建大纲"): Promise<boolean> {
    if (!isDirty) return true;
    if (action === "重建大纲") {
      return confirm({
        title: "重建大纲并覆盖未保存修改？",
        description:
          "当前章节的标题或内容尚未保存；重建将删除当前所有未审批章节并重新生成，未保存修改与已写入正文都会丢失。",
        confirmText: "放弃修改并重建",
        tone: "danger",
      });
    }
    return confirm({
      title: "生成章节并覆盖未保存修改？",
      description: "当前章节的标题或内容尚未保存；生成会用新正文替换，未保存内容将丢失。",
      confirmText: "放弃修改并生成",
      tone: "danger",
    });
  }

  async function handleSave() {
    if (!title.trim()) {
      setMessage("章节标题不能为空，请填写后再保存。");
      return;
    }
    const factchecked = Boolean(selected && selected.factcheck_status !== "pending");
    const approved = Boolean(
      selected && (selected.status === "approved" || selected.approved_at),
    );
    if (factchecked || approved) {
      const ok = await confirm({
        title: "保存并重置核查与审批状态？",
        description:
          "保存后本章节会回到草稿状态并清空事实核查结果；如已审批也会一并撤销，需重新事实核查与审批。",
        confirmText: "保存并重置",
        tone: "danger",
      });
      if (!ok) return;
    }
    save.mutate();
  }

  const outline = useMutation({
    mutationFn: (options?: { reset?: boolean }) =>
      apiFetch<BidSection[]>(
        `/projects/${projectId}/outline${options?.reset ? "?reset=true" : ""}`,
        { method: "POST" },
      ),
    onSuccess: (rows, options) => {
      const count = rows.length;
      // 重建会替换章节正文：清掉本项目草稿，避免旧草稿覆盖新生成内容。
      if (options?.reset) {
        suppressDraftWriteRef.current = true;
        clearSectionDrafts(projectId);
        setDraftRestored(false);
      }
      setMessage(
        options?.reset
          ? `已按当前约束重建大纲（${count} 个章节），原章节正文已清空。`
          : hasSections
            ? `大纲已存在（${count} 个章节）。如需按当前约束重建，请点「重建大纲」。`
            : `章节大纲已生成（${count} 个章节）。`,
      );
      queryClient.invalidateQueries({ queryKey: ["project-sections", projectId] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace", projectId] });
      queryClient.invalidateQueries({ queryKey: ["section-evidence"] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "大纲生成失败"),
  });

  const generate = useMutation({
    mutationFn: (mode: "rules" | "llm") =>
      apiFetch<GenerationRun>(`/projects/${projectId}/generate`, {
        method: "POST",
        body: JSON.stringify({ mode }),
      }),
    onSuccess: (run, mode) => {
      if (run.status === "succeeded") {
        suppressDraftWriteRef.current = true;
        clearSectionDrafts(projectId);
        setDraftRestored(false);
      }
      setMessage(
        run.status === "succeeded"
          ? mode === "rules"
            ? `${run.sections_generated} 个章节已生成规则骨架（占位，正文需 LLM 生成或人工补充）。`
            : `${run.sections_generated} 个章节已生成。`
          : `生成失败：${run.error_code ? formatErrorCode(run.error_code) : "未知错误"} ${run.error_message ?? ""}`,
      );
      queryClient.invalidateQueries({ queryKey: ["project-sections", projectId] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace", projectId] });
      queryClient.invalidateQueries({ queryKey: ["section-evidence"] });
      // 生成会改变 AI 用量（LLM 模式按篇/字计），不刷新就会一直显示旧值 0。
      queryClient.invalidateQueries({ queryKey: ["project-ai-usage", projectId] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "生成失败"),
  });

  const save = useMutation({
    mutationFn: () =>
      apiFetch<BidSection>(`/sections/${selectedId}`, {
        method: "PATCH",
        body: JSON.stringify({ title, content_json: blocks }),
      }),
    onSuccess: (saved) => {
      // 保存成功即把当前内容记为新基线，避免 refetch 完成前误判为未保存。
      clearSectionDraft(projectId, saved.id);
      setDraftRestored(false);
      savedDraftRef.current = {
        sectionId: saved.id,
        title: saved.title,
        blocksJson: JSON.stringify(saved.content_json ?? []),
      };
      setMessage("章节已保存，核查状态已重置。");
      queryClient.invalidateQueries({ queryKey: ["project-sections", projectId] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace", projectId] });
      // 保存会清空服务端核查结果，明细需要一并刷新为最新状态。
      queryClient.invalidateQueries({ queryKey: ["section-evidence", selectedId] });
      // 若召回预览已展开，保存后按新正文重新检索，避免继续展示旧内容。
      queryClient.invalidateQueries({ queryKey: ["section-knowledge", selectedId] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "保存失败"),
  });

  const factcheck = useMutation({
    mutationFn: () =>
      apiFetch<{ section: BidSection; evidence: EvidenceLink[] }>(
        `/sections/${selectedId}/factcheck`,
        { method: "POST" },
      ),
    onSuccess: (result) => {
      setAcknowledge(false);
      queryClient.setQueryData(["section-evidence", result.section.id], result.evidence);
      setMessage(
        result.section.unsourced_count > 0
          ? `发现 ${result.section.unsourced_count} 条无源主张，请逐条核实并在审批前勾选确认。`
          : "事实核查通过，未发现无源主张。请人工核实方案中的履约承诺。",
      );
      queryClient.invalidateQueries({ queryKey: ["project-sections", projectId] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace", projectId] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "核查失败"),
  });

  const approve = useMutation({
    mutationFn: () =>
      apiFetch<BidSection>(`/sections/${selectedId}/approve`, {
        method: "POST",
        body: JSON.stringify({ acknowledge_unsourced: acknowledge }),
      }),
    onSuccess: () => {
      setMessage("章节已审批。");
      queryClient.invalidateQueries({ queryKey: ["project-sections", projectId] });
      // 审批会改变阶段条「已审批 N/M」与「下一步」提示，必须同步刷新工作区。
      queryClient.invalidateQueries({ queryKey: ["project-workspace", projectId] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "审批失败"),
  });

  const exportDocx = useMutation({
    mutationFn: ({ dark, force, partial }: { dark: boolean; force: boolean; partial?: boolean }) =>
      apiDownload(`/projects/${projectId}/export/docx`, {
        dark_bid: dark,
        acknowledge_unresolved: force,
        allow_partial: partial ?? false,
      }),
    onSuccess: ({ blob, filename }, variables) => {
      setBlockedExport(null);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
      setMessage(
        variables.partial ? `已导出 ${filename}（仅含已审批章节）。` : `已导出 ${filename}。`,
      );
    },
    onError: (error, variables) => {
      if (error instanceof ApiError && error.status === 409) {
        if (error.message.startsWith("unapproved_sections:") && !variables.partial) {
          setBlockedExport({
            dark: variables.dark,
            reason: error.message.replace(/^unapproved_sections:\s*/, ""),
            kind: "sections",
            force: variables.force,
          });
          setMessage(null);
          return;
        }
        if (!variables.force) {
          setBlockedExport({
            dark: variables.dark,
            reason: error.message,
            kind: "responses",
            force: false,
          });
          setMessage(null);
          return;
        }
      }
      setBlockedExport(null);
      setMessage(error instanceof Error ? error.message : "导出失败");
    },
  });

  // 后端 /anonymize 只注册了 POST（见 generation/router.py），
  // 用 GET 必然 405；这里复用「POST + Bearer」的下载通道。
  const anonymize = useMutation({
    mutationFn: () => apiDownload(`/projects/${projectId}/anonymize`, {}),
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename || `bid_${projectId}_dark.docx`;
      link.click();
      URL.revokeObjectURL(url);
      setMessage("已生成匿名化文件，请人工确认后再交付。");
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "匿名化失败"),
  });

  async function runBatchFactcheck() {
    if (!nonEmptySections.length || batchRunning) return;
    setAcknowledge(false);
    setBatchRunning(true);
    let passed = 0;
    let needsReview = 0;
    let failed = 0;
    const skippedEmpty = (sections.data?.length ?? 0) - nonEmptySections.length;
    try {
      for (let index = 0; index < nonEmptySections.length; index += 1) {
        const sec = nonEmptySections[index];
        setMessage(`正在核查（${index + 1}/${nonEmptySections.length}）：${sec.title}…`);
        try {
          const result = await apiFetch<{ section: BidSection; evidence: EvidenceLink[] }>(
            `/sections/${sec.id}/factcheck`,
            { method: "POST" },
          );
          queryClient.setQueryData(["section-evidence", sec.id], result.evidence);
          if (result.section.unsourced_count > 0) needsReview += 1;
          else passed += 1;
        } catch {
          failed += 1;
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["project-sections", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["project-workspace", projectId] }),
      ]);
      const parts = [
        `批量核查完成：${passed} 章通过`,
        needsReview ? `${needsReview} 章存在无源主张需人工确认` : null,
        skippedEmpty ? `跳过 ${skippedEmpty} 个空章节` : null,
        failed ? `${failed} 章核查失败` : null,
      ].filter(Boolean);
      setMessage(`${parts.join("，")}。`);
    } finally {
      setBatchRunning(false);
    }
  }

  async function runBatchApprove() {
    if (!approvableSections.length || batchRunning) return;
    setBatchRunning(true);
    let approvedCount = 0;
    let failed = 0;
    const blockedByUnsourced = nonEmptySections.filter(
      (section) => section.status !== "approved" && section.unsourced_count > 0,
    ).length;
    try {
      for (let index = 0; index < approvableSections.length; index += 1) {
        const sec = approvableSections[index];
        setMessage(`正在审批（${index + 1}/${approvableSections.length}）：${sec.title}…`);
        try {
          await apiFetch<BidSection>(`/sections/${sec.id}/approve`, {
            method: "POST",
            body: JSON.stringify({ acknowledge_unsourced: false }),
          });
          approvedCount += 1;
        } catch {
          failed += 1;
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["project-sections", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["project-workspace", projectId] }),
      ]);
      const parts = [
        `已批量审批 ${approvedCount} 个已核查章节`,
        blockedByUnsourced ? `另有 ${blockedByUnsourced} 章含无源主张，须人工勾选确认后审批` : null,
        failed ? `${failed} 章审批失败，请重新运行事实核查并逐章审批` : null,
      ].filter(Boolean);
      setMessage(`${parts.join("；")}。`);
    } finally {
      setBatchRunning(false);
    }
  }

  return (
    <Card className="mt-4 p-5" id="sections-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">章节生成与编辑</h2>
          <p className="mt-1 text-xs text-slate-500">
            规则草稿只提供编写框架。事实核查不评估内容是否完整，导出不等于可以交标。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite ? (
            <>
              <Button
                variant="secondary"
                onClick={() => outline.mutate({ reset: false })}
                disabled={outline.isPending || !hasConstraint}
                title={hasConstraint ? undefined : "请先上传并解析招标文件，再生成大纲"}
              >
                {outline.isPending ? "生成中…" : hasSections ? "大纲已就绪" : "生成大纲"}
              </Button>
              {/* 已有大纲时再点「生成大纲」只会返回既有结果（幂等），
                  需要按新约束重建必须走显式按钮 + 二次确认。 */}
              {hasSections ? (
                <Button
                  variant="secondary"
                  onClick={async () => {
                    if (isDirty) {
                      if (!(await confirmDirtyOverwrite("重建大纲"))) return;
                    } else {
                      const ok = await confirm({
                        title: "重建大纲？",
                        description:
                          "将删除当前所有未审批章节并重新生成，已写入的正文会丢失；已审批章节存在时会被拒绝。",
                        confirmText: "重建大纲",
                        tone: "danger",
                      });
                      if (!ok) return;
                    }
                    outline.mutate({ reset: true });
                  }}
                  disabled={outline.isPending}
                  title={hasConstraint ? undefined : "请先上传并解析招标文件，再重建大纲"}
                >
                  重建大纲
                </Button>
              ) : null}
              {/* 没有章节时「规则草稿 / LLM 生成」只会返回「请先生成大纲」，
                  这里直接禁用并用 title 说明，避免点了没反应。 */}
              <Button
                variant="secondary"
                onClick={async () => {
                  if (!(await confirmDirtyOverwrite("生成章节"))) return;
                  generate.mutate("rules");
                }}
                disabled={generate.isPending || !hasSections}
                title={hasSections ? undefined : "请先生成大纲，再生成章节正文"}
              >
                {generate.isPending ? "草稿生成中…" : "规则草稿"}
              </Button>
              <Button
                variant="secondary"
                onClick={async () => {
                  if (!(await confirmDirtyOverwrite("生成章节"))) return;
                  generate.mutate("llm");
                }}
                disabled={generate.isPending || !hasSections}
                title={hasSections ? undefined : "请先生成大纲，再生成章节正文"}
              >
                {generate.isPending ? "生成中…" : "LLM 生成"}
              </Button>
              {hasSections ? (
                <Button
                  variant="secondary"
                  onClick={() => void runBatchFactcheck()}
                  disabled={batchRunning || isDirty || nonEmptySections.length === 0}
                  title={
                    isDirty
                      ? "有未保存修改，请先保存后再批量核查"
                      : nonEmptySections.length === 0
                        ? "所有章节均为空，请先填写或生成正文"
                        : "对所有非空章节顺序执行事实核查"
                  }
                >
                  {batchRunning ? "批处理中…" : "批量核查全部"}
                </Button>
              ) : null}
            </>
          ) : null}
          {canApprove && hasSections ? (
            <Button
              variant="secondary"
              onClick={() => void runBatchApprove()}
              disabled={batchRunning || isDirty || approvableSections.length === 0}
              title={
                isDirty
                  ? "有未保存修改，请先保存后再批量审批"
                  : approvableSections.length === 0
                    ? "没有“核查通过且无未确认主张”的待审批章节"
                    : `批量审批 ${approvableSections.length} 个核查通过的章节（含无源主张章节仍需人工逐章确认）`
              }
            >
              {batchRunning
                ? "审批中…"
                : `批量审批已通过 (${approvableSections.length})`}
            </Button>
          ) : null}
          {canExport ? (
            <>
              <Button
                variant="secondary"
                onClick={() => anonymize.mutate()}
                disabled={anonymize.isPending || exportDocx.isPending || !hasSections || isDirty}
                title={
                  isDirty
                    ? "有未保存修改，请先保存后再匿名化"
                    : hasSections
                      ? "清空 docx 元数据并把正文/表格/页眉页脚中的企业与人员名替换为中性称呼；绕过响应表闸门，仅做清洗"
                      : "请先生成大纲与章节"
                }
              >
                {anonymize.isPending ? "处理中…" : "一键匿名化"}
              </Button>
              <Button
                variant="secondary"
                onClick={() => exportDocx.mutate({ dark: false, force: false })}
                disabled={exportDocx.isPending || !hasSections || isDirty}
                title={isDirty ? "有未保存修改，请先保存后再导出" : undefined}
              >
                {exportDocx.isPending ? "导出中…" : "导出 docx"}
              </Button>
              <Button
                variant="secondary"
                onClick={() => exportDocx.mutate({ dark: true, force: false })}
                disabled={exportDocx.isPending || !hasSections || isDirty}
                title={isDirty ? "有未保存修改，请先保存后再导出" : undefined}
              >
                {exportDocx.isPending ? "导出中…" : "导出暗标"}
              </Button>
            </>
          ) : null}
          {!hasConstraint ? (
            <p className="mt-2 text-xs text-amber-700">
              请先在「解析与决策」上传并解析招标文件，再生成大纲。
              {onNavigateTab ? (
                <button
                  type="button"
                  className="ml-2 font-medium underline decoration-amber-300 underline-offset-2 hover:text-amber-900"
                  onClick={() => onNavigateTab("parse")}
                >
                  去上传招标文件
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>

      {sections.data?.some((s) => s.generation_mode === "rules") && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          含规则草稿章节，请逐条补充技术方案、报价和证明材料，交标前核对自查清单。
        </p>
      )}
      {generate.isPending ? (
        <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
          {generate.variables === "llm"
            ? "正在调用 LLM 逐章生成，通常需要 1–3 分钟；请勿刷新或关闭页面。"
            : "正在生成规则骨架，通常几秒完成。"}
        </div>
      ) : null}
      {message ? <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">{message}</div> : null}

      {blockedExport ? (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3">
          <p className="text-sm font-medium text-amber-900">
            {blockedExport.kind === "sections"
              ? "导出仅包含已审批章节"
              : "导出前需完成逐条响应表"}
          </p>
          <p className="mt-1 text-sm text-amber-800">{blockedExport.reason}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {blockedExport.kind === "sections" ? (
              <>
                <Button
                  onClick={() =>
                    exportDocx.mutate({
                      dark: blockedExport.dark,
                      force: blockedExport.force,
                      partial: true,
                    })
                  }
                  disabled={exportDocx.isPending}
                >
                  仅导出已审批章节
                </Button>
                <Button variant="secondary" onClick={() => setBlockedExport(null)}>
                  返回审批
                </Button>
              </>
            ) : (
              <>
                <Button
                  onClick={async () => {
                    // 强制导出会绕过响应表闸门，属于「知风险仍要交付」，必须二次确认。
                    const confirmed = await confirm({
                      title: "确认强制导出？",
                      // 把闸门给出的具体缺口（如「14 条待逐条确认」）带进确认框，
                      // 否则用户只看到一句「响应表未完成」，无法判断风险大小。
                      description: `${blockedExport.reason}\n该操作会记录为已确认风险，请确保已人工复核。`,
                      confirmText: "强制导出",
                      tone: "danger",
                    });
                    if (!confirmed) return;
                    exportDocx.mutate({ dark: blockedExport.dark, force: true });
                  }}
                  disabled={exportDocx.isPending}
                >
                  已确认风险，强制导出
                </Button>
                {/* 明确指引去「响应与自查」处理，而不是只给一个「返回处理」 */}
                {onNavigateTab ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setBlockedExport(null);
                      onNavigateTab("response");
                    }}
                    disabled={exportDocx.isPending}
                  >
                    去处理响应表
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  onClick={() => setBlockedExport(null)}
                  disabled={exportDocx.isPending}
                >
                  关闭提示
                </Button>
              </>
            )}
          </div>
        </div>
      ) : null}

      {sections.isLoading ? (
        <Loading />
      ) : sections.isError ? (
        <div className="mt-4">
          <ErrorState error={sections.error} onRetry={() => sections.refetch()} />
        </div>
      ) : !sections.data || sections.data.length === 0 ? (
        <div className="mt-4">
          <EmptyState text="尚未生成章节大纲。点击“生成大纲”开始。" />
        </div>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-2">
            {sections.data.map((section) => (
              <button
                key={section.id}
                className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${
                  section.id === selectedId ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white"
                }`}
                onClick={() => void switchSection(section.id)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{section.title}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {section.id === selectedId && isDirty ? (
                      <Badge tone="amber">未保存</Badge>
                    ) : null}
                    <Badge tone={SECTION_TONES[section.status] ?? "slate"}>
                      {SECTION_STATUS_LABELS[section.status] ?? section.status}
                    </Badge>
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-slate-500">
                  <Badge tone={FACT_TONES[section.factcheck_status] ?? "slate"}>
                    {FACT_STATUS_LABELS[section.factcheck_status] ?? section.factcheck_status}
                  </Badge>
                  <span>
                    {section.generation_mode
                      ? GENERATION_MODE_LABELS[section.generation_mode] ?? section.generation_mode
                      : "—"}
                  </span>
                  {section.traceability_rate !== null ? (
                    <span>可溯源 {Math.round(Number(section.traceability_rate) * 100)}%</span>
                  ) : null}
                  {section.unsourced_count > 0 ? <span>无源 {section.unsourced_count}</span> : null}
                </div>
              </button>
            ))}
          </div>

          <div className="min-w-0 lg:col-span-2">
            {selected ? (
              <div className="space-y-3">
                {draftRestored ? (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
                  >
                    <span>已恢复上次未保存的草稿（尚未保存到服务器）。</span>
                    <button type="button" className="font-medium underline" onClick={discardDraft}>
                      放弃草稿
                    </button>
                  </div>
                ) : null}
                {!canWrite ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                    当前角色为只读：可查看章节内容；编辑与保存需要「项目编辑」权限。
                  </p>
                ) : null}
                <div className="space-y-1.5">
                  <label
                    htmlFor="section-title-input"
                    className="block text-xs font-medium text-slate-600"
                  >
                    章节标题
                  </label>
                  <Input
                    id="section-title-input"
                    value={title}
                    readOnly={!canWrite}
                    onChange={(event) => {
                      if (!canWrite) return;
                      setTitle(event.target.value);
                    }}
                  />
                  {titleMissing ? (
                    <p className="text-xs text-rose-600">章节标题不能为空</p>
                  ) : null}
                </div>
                <SectionBlockEditor
                  blocks={blocks}
                  onChange={setBlocks}
                  images={knowledgeImages.data ?? []}
                  readOnly={!canWrite}
                />
                <div className="flex flex-wrap items-center gap-2">
                  {canWrite ? (
                    <>
                      <Button
                        onClick={() => void handleSave()}
                        disabled={save.isPending || !isDirty || titleMissing}
                        title={
                          titleMissing
                            ? "章节标题不能为空，请填写后再保存"
                            : !isDirty
                              ? "当前没有未保存修改"
                              : undefined
                        }
                      >
                        {save.isPending ? "保存中…" : "保存"}
                      </Button>
                      {isDirty ? (
                        <span role="status" className="text-xs font-medium text-amber-700">
                          有未保存修改
                        </span>
                      ) : null}
                      <Button
                        variant="secondary"
                        onClick={() => factcheck.mutate()}
                        disabled={factcheck.isPending || !sectionHasContent || isDirty}
                        title={
                          isDirty
                            ? "有未保存修改，请先保存后再事实核查"
                            : sectionHasContent
                              ? undefined
                              : "章节还没有正文，先填写或生成内容"
                        }
                      >
                        {factcheck.isPending ? "核查中…" : "事实核查"}
                      </Button>
                      {isDirty ? (
                        <span className="text-xs text-amber-700">
                          保存后才能事实核查、审批、导出或匿名化
                        </span>
                      ) : null}
                    </>
                  ) : null}
                  {canUseKnowledge ? (
                    <Button
                      variant="secondary"
                      onClick={() => setShowKnowledge((value) => !value)}
                      disabled={isDirty && !showKnowledge}
                      title={
                        isDirty && !showKnowledge
                          ? "有未保存修改，请先保存后再预览知识召回"
                          : undefined
                      }
                    >
                      知识召回预览
                    </Button>
                  ) : null}
                  {canApprove ? (
                    <>
                      {needsAcknowledgement ? (
                        <label className="flex items-center gap-2 text-sm text-amber-800">
                          <input
                            type="checkbox"
                            checked={acknowledge}
                            disabled={isDirty || factcheck.isPending || batchRunning}
                            onChange={(event) => setAcknowledge(event.target.checked)}
                          />
                          已人工确认无源主张（审批前必选）
                        </label>
                      ) : null}
                      <Button
                        variant="secondary"
                        onClick={() => approve.mutate()}
                        disabled={
                          approve.isPending ||
                          factcheck.isPending ||
                          batchRunning ||
                          (needsAcknowledgement && !acknowledge) ||
                          selected.factcheck_status === "pending" ||
                          !sectionHasContent ||
                          isDirty
                        }
                        title={
                          isDirty
                            ? "有未保存修改，请先保存后再审批"
                            : !sectionHasContent
                              ? "章节还没有正文，不能审批"
                              : selected.factcheck_status === "pending"
                                ? "先完成事实核查才能审批"
                                : needsAcknowledgement && !acknowledge
                                  ? "请核对下方核查明细，勾选人工确认后再审批"
                                  : undefined
                        }
                      >
                        {approve.isPending ? "审批中…" : "审批章节"}
                      </Button>
                      {!sectionHasContent ? (
                        <span className="text-xs text-amber-700">
                          本章还没有正文：填写或生成内容后才能核查与审批
                        </span>
                      ) : selected.factcheck_status === "pending" ? (
                        <span className="text-xs text-slate-500">审批前需先完成事实核查</span>
                      ) : null}
                    </>
                  ) : null}
                </div>
                {showKnowledge ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">本节知识召回</h3>
                      {sectionKnowledge.data ? (
                        <span className="text-xs text-slate-400">
                          {sectionKnowledge.data.chunks.length} 片段 ·{" "}
                          {sectionKnowledge.data.images.length} 图片
                        </span>
                      ) : null}
                    </div>
                    {isDirty ? (
                      <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-800">
                        当前有未保存修改：以下召回基于上次保存的章节内容，保存后会刷新。
                      </p>
                    ) : null}
                    {sectionKnowledge.isLoading ? <Loading /> : null}
                    {sectionKnowledge.error ? (
                      <p className="mt-2 text-xs text-rose-600">{sectionKnowledge.error.message}</p>
                    ) : null}
                    {sectionKnowledge.data ? (
                      <p className="mt-1 break-all text-[11px] text-slate-400">
                        召回查询：{sectionKnowledge.data.query}
                      </p>
                    ) : null}
                    {sectionKnowledge.data ? (
                      <div className="mt-2 space-y-2">
                        {sectionKnowledge.data.chunks.length === 0 &&
                        sectionKnowledge.data.images.length === 0 ? (
                          <p className="text-xs text-slate-400">
                            知识库暂无匹配。可在“企业知识库”上传产品资料或图片。
                          </p>
                        ) : null}
                        {sectionKnowledge.data.chunks.map((hit, index) => (
                          <div
                            key={`${hit.document_id}-${index}`}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-medium text-slate-700">{hit.title}</span>
                              <Badge tone="blue">{hit.score}</Badge>
                            </div>
                            <p className="mt-1 line-clamp-2 text-xs text-slate-500">{hit.chunk}</p>
                          </div>
                        ))}
                        {sectionKnowledge.data.images.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {sectionKnowledge.data.images.map((image) => (
                              <span
                                key={image.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600"
                              >
                                {image.title}
                                {image.sensitive ? <Badge tone="amber">敏感</Badge> : null}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <p className="mt-2 text-[11px] text-slate-400">
                      生成时只会使用上述召回内容；敏感图片不会进入暗标生成。
                    </p>
                  </div>
                ) : null}
                {evidence.length > 0 ? (
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold">核查明细</h3>
                    {evidence.map((link, index) => (
                      <div key={`${link.claim}-${index}`} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{link.claim}</span>
                          <Badge
                            tone={EVIDENCE_TONES[link.status] ?? "rose"}
                          >
                            {EVIDENCE_STATUS_LABELS[link.status] ?? link.status}
                          </Badge>
                        </div>
                        {link.claim_type === "commitment" && link.status === "unsourced" ? (
                          <p className="mt-1 text-xs text-rose-700">
                            该承诺可能增加额外义务。请人工核实招标依据和履约能力，无法兑现时请改写并重新核查。
                          </p>
                        ) : link.source_quote ? (
                          <p className="mt-1 text-xs text-slate-500">
                            来源 {sourceTypeLabel(link.source_type)} / {link.source_ref}：{link.source_quote}
                          </p>
                        ) : (
                          <p className="mt-1 text-xs text-rose-600">未找到引用源，需补充证据或改写。</p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <EmptyState text="选择一个章节开始编辑。" />
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
