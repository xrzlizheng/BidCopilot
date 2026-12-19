"use client";

import Link from "next/link";
import { useEffect, useState, type ChangeEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Upload } from "lucide-react";

import { CompliancePanel } from "@/components/compliance-panel";
import { CommitmentsPanel } from "@/components/commitments-panel";
import { ContractReviewCard } from "@/components/contract-review-card";
import { PolicyQaPanel } from "@/components/policy-qa-panel";
import { PricingCostSettings } from "@/components/pricing-cost-settings";
import { PricingStrategyPanel } from "@/components/pricing-strategy-panel";
import { QuoteSheetPanel } from "@/components/quote-sheet-panel";
import { ComplianceResponses } from "@/components/compliance-responses";
import { DecisionCardPanel } from "@/components/decision-card";
import { DefenseOutlinePanel } from "@/components/defense-outline";
import { DocumentDiffPanel } from "@/components/document-diff-panel";
import { BidRiskPanel } from "@/components/bid-risk-panel";
import { BidderSimilarityPanel } from "@/components/bidder-similarity-panel";
import { BidderVerificationPanel } from "@/components/bidder-verification-panel";
import { ProjectStatusActions } from "@/components/project-status-actions";
import { ProjectSections } from "@/components/project-sections";
import { ReadinessPanel } from "@/components/readiness-panel";
import { SubmissionReceiptPanel } from "@/components/submission-receipt-panel";
import { SelfCheckPanel } from "@/components/self-check";
import { ScoringMatrix } from "@/components/scoring-matrix";
import { QualificationPanel, type QualificationResult } from "@/components/qualification-panel";
import { EvaluationPanel } from "@/components/evaluation-panel";
import { Metric } from "@/components/metric";
import { ResultReviewPanel, type ResultSubmitPayload } from "@/components/result-review-panel";
import { ConstraintPanel } from "@/components/constraint-panel";
import {
  ProjectStageNav,
  type ProjectWorkspaceTab,
} from "@/components/workspace-stages";
import { Badge, Button, Card, ErrorState, Input, Loading, PageHeader, Select } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { ApiError, apiFetch } from "@/lib/api";
import { hasPermission, useAuthStore } from "@/lib/auth-store";
import {
  decisionStatusLabel,
  decisionStatusTone,
  qualificationCategoryLabel,
} from "@/lib/bid-status-labels";
import { dateTimeLocalToIso, formatDateTime, toDateTimeLocalValue } from "@/lib/datetime";
import { projectStatusLabel } from "@/lib/project-status";
import { clearSectionDrafts } from "@/lib/section-drafts";
import { useUnsavedLinkGuard } from "@/lib/use-unsaved-link-guard";
import type {
  AiUsage,
  BidResult,
  BidSection,
  Company,
  Decision,
  Evaluation,
  KnowledgePack,
  MatrixRow,
  ProjectDetail,
  QualificationItem,
} from "@/lib/types";

export default function ProjectPage({ params }: { params: { id: string } }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const user = useAuthStore((state) => state.user);
  const canWrite = !user || hasPermission(user.permissions, "project:write");
  const [companyId, setCompanyId] = useState("");
  const [packageCode, setPackageCode] = useState("");
  const [documentKind, setDocumentKind] = useState("tender");
  const [message, setMessage] = useState<string | null>(null);
  const [qualification, setQualification] = useState<QualificationResult | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<ProjectWorkspaceTab>("parse");
  const [sectionsDirty, setSectionsDirty] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [selectedTemplateCode, setSelectedTemplateCode] = useState("");
  const [selectedFormatCode, setSelectedFormatCode] = useState("");
  const [editingMeta, setEditingMeta] = useState(false);
  const [metaForm, setMetaForm] = useState({
    name: "",
    code: "",
    buyer: "",
    bid_deadline: "",
    internal_deadline: "",
  });

  // 侧边栏/页内链接是 Next 客户端跳转，不触发 beforeunload；有未保存章节时先确认。
  useUnsavedLinkGuard({
    enabled: sectionsDirty,
    title: "离开当前页面？",
    description: "当前章节的标题或内容尚未保存，离开后这些修改会丢失。",
    confirmText: "放弃修改并离开",
    onLeave: () => {
      clearSectionDrafts(params.id);
      setSectionsDirty(false);
    },
  });

  async function changeWorkspaceTab(next: ProjectWorkspaceTab) {
    if (next === workspaceTab) return;
    if (workspaceTab === "produce" && sectionsDirty) {
      const ok = await confirm({
        title: "离开章节编辑？",
        description: "当前章节的标题或内容尚未保存，切换页签后这些修改会丢失。",
        confirmText: "放弃修改并离开",
        tone: "danger",
      });
      if (!ok) return;
      clearSectionDrafts(params.id);
      setSectionsDirty(false);
    }
    setWorkspaceTab(next);
  }

  const detail = useQuery({
    queryKey: ["project", params.id],
    queryFn: () => apiFetch<ProjectDetail>(`/projects/${params.id}`),
  });
  const companies = useQuery({
    queryKey: ["companies"],
    queryFn: () => apiFetch<Company[]>("/companies"),
  });
  const matrix = useQuery({
    queryKey: ["project-matrix", params.id],
    queryFn: () => apiFetch<MatrixRow[]>(`/projects/${params.id}/matrix`),
  });
  const decision = useQuery({
    queryKey: ["project-decision", params.id],
    queryFn: () => apiFetch<Decision | null>(`/projects/${params.id}/decision`),
    retry: false,
  });
  const bidResult = useQuery({
    queryKey: ["project-result", params.id],
    queryFn: () => apiFetch<BidResult>(`/projects/${params.id}/result`),
    enabled: Boolean(detail.data?.project && detail.data.project.status !== "active"),
    retry: false,
  });
  const evaluation = useQuery({
    queryKey: ["project-evaluation", params.id],
    queryFn: () => apiFetch<Evaluation | null>(`/projects/${params.id}/evaluations/latest`),
    retry: false,
  });
  // AI 用量来自 ai_usage_ledger 聚合：只有真实 llm 生成/评标才计数，
  // rules 模式与大纲生成不计（避免同一批章节被重复计入套餐）。
  const aiUsage = useQuery({
    queryKey: ["project-ai-usage", params.id],
    queryFn: () => apiFetch<AiUsage>(`/projects/${params.id}/ai-usage`),
    retry: false,
  });
  // 仅当用户点击「本页切换模板」展开选择器时才拉取模板目录，保持默认零多余请求。
  const packsQuery = useQuery({
    queryKey: ["knowledge-packs"],
    queryFn: () => apiFetch<KnowledgePack[]>("/knowledge-packs"),
    enabled: templatePickerOpen,
    staleTime: 60_000,
  });
  const structurePacks = (packsQuery.data ?? []).filter(
    (pack) => pack.category === "structure" && pack.enabled,
  );
  const formatPacks = (packsQuery.data ?? []).filter(
    (pack) => pack.category === "format" && pack.enabled,
  );

  useEffect(() => {
    if (!templatePickerOpen) return;
    if (!selectedTemplateCode && structurePacks.length) {
      setSelectedTemplateCode(detail.data?.project.template_code || structurePacks[0].code);
    }
    if (!selectedFormatCode && formatPacks.length) {
      setSelectedFormatCode(detail.data?.project.format_code || formatPacks[0].code);
    }
  }, [
    templatePickerOpen,
    selectedTemplateCode,
    selectedFormatCode,
    structurePacks,
    formatPacks,
    detail.data?.project.template_code,
    detail.data?.project.format_code,
  ]);

  const applyTemplateInline = useMutation({
    mutationFn: () =>
      apiFetch<{ sections: unknown[] }>(`/projects/${params.id}/template`, {
        method: "PUT",
        body: JSON.stringify({
          template_code: selectedTemplateCode,
          format_code: selectedFormatCode || null,
        }),
      }),
    onSuccess: (result) => {
      setTemplatePickerOpen(false);
      setMessage(`模板已应用，共 ${result.sections.length} 个章节。`);
      queryClient.invalidateQueries({ queryKey: ["project", params.id] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-sections", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-materials", params.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "模板应用失败"),
  });

  useEffect(() => {
    if (detail.data?.project.company_id) setCompanyId(detail.data.project.company_id);
  }, [detail.data?.project.company_id]);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  const saveMeta = useMutation({
    mutationFn: () =>
      apiFetch(`/projects/${params.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: metaForm.name.trim(),
          code: metaForm.code.trim() || null,
          buyer: metaForm.buyer.trim() || null,
          bid_deadline: dateTimeLocalToIso(metaForm.bid_deadline),
          internal_deadline: dateTimeLocalToIso(metaForm.internal_deadline),
        }),
      }),
    onSuccess: () => {
      setEditingMeta(false);
      setMessage("项目信息与截止时间已保存。");
      queryClient.invalidateQueries({ queryKey: ["project-decision", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-decision-card", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project", params.id] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-readiness", params.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "项目信息保存失败"),
  });

  const savePackage = useMutation({
    mutationFn: () =>
      apiFetch(`/projects/${params.id}`, {
        method: "PATCH",
        body: JSON.stringify({ package_code: packageCode }),
      }),
    onSuccess: () => {
      setMessage("投标标包已保存。");
      queryClient.invalidateQueries({ queryKey: ["project", params.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "保存失败"),
  });

  const saveCompany = useMutation({
    mutationFn: () =>
      apiFetch(`/projects/${params.id}`, {
        method: "PATCH",
        body: JSON.stringify({ company_id: companyId }),
      }),
    onSuccess: () => {
      setMessage("投标企业已保存。");
      setQualification(null);
      queryClient.invalidateQueries({ queryKey: ["project", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-matrix", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-materials", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-decision-card", params.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "保存失败"),
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const data = new FormData();
      data.append("file", file);
      data.append("document_kind", documentKind);
      return apiFetch<{
        document: {
          parse_status: string;
          parse_error: string | null;
          ocr_used: boolean;
          document_kind: string;
        };
        constraint: { parse_meta: Record<string, unknown> } | null;
      }>(
        `/projects/${params.id}/documents`,
        { method: "POST", body: data },
      );
    },
    onSuccess: (result) => {
      const ocrProvider = result.constraint?.parse_meta?.ocr_provider;
      const deadlineSource = result.constraint?.parse_meta?.bid_deadline_source as
        | { previous?: string | null; current?: string }
        | undefined;
      const ocrLabel =
        ocrProvider === "mineru"
          ? "MinerU 本地识别"
          : ocrProvider === "minimax"
            ? "MiniMax 图片理解"
            : "OCR";
      const deadlineNote = deadlineSource?.current
        ? `，投标截止时间已按招标文件更新为 ${formatDateTime(deadlineSource.current)}`
        : "";
      setMessage(
        result.document.parse_status === "parsed"
          ? result.document.ocr_used
            ? `OCR 解析完成（${ocrLabel}）${deadlineNote}。`
            : `招标文件解析完成${deadlineNote}。`
          : `解析失败：${result.document.parse_error ?? result.document.parse_status}`,
      );
      setQualification(null);
      queryClient.invalidateQueries({ queryKey: ["project", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-matrix", params.id] });
      // 阶段条与「下一步」提示由 /workspace 派生；上传后不刷新会一直显示"等待上传招标文件"。
      queryClient.invalidateQueries({ queryKey: ["project-workspace", params.id] });
      // 上传招标文件可能更新投标截止时间，进而联动重算交标自查截止日。
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["project-decision", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-decision-card", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-readiness", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-document-diff", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-responses", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-materials", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-decision-evidence", params.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "上传失败"),
  });

  const buildMatrix = useMutation({
    mutationFn: () => apiFetch<MatrixRow[]>(`/projects/${params.id}/matrix`, { method: "POST" }),
    onSuccess: () => {
      setMessage("评分矩阵已生成。");
      queryClient.invalidateQueries({ queryKey: ["project-matrix", params.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "矩阵生成失败"),
  });

  const runQualification = useMutation({
    mutationFn: () =>
      apiFetch<QualificationResult>(
        `/projects/${params.id}/qualification-check`,
        { method: "POST" },
      ),
    onSuccess: (result) => setQualification(result),
    onError: (error) => setMessage(error instanceof Error ? error.message : "资格预审失败"),
  });

  const runDecision = useMutation({
    mutationFn: () =>
      apiFetch<{ decision: Decision }>(`/projects/${params.id}/decision`, { method: "POST" }),
    onSuccess: (result) => {
      setMessage(`Bid-No-Bid：${decisionStatusLabel(result.decision.status)}`);
      queryClient.invalidateQueries({ queryKey: ["project-decision", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace", params.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "决策生成失败"),
  });

  const saveResult = useMutation({
    mutationFn: (payload: ResultSubmitPayload) =>
      apiFetch<BidResult>(`/projects/${params.id}/result`, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setMessage("投标结果复盘已保存。");
      queryClient.invalidateQueries({ queryKey: ["project", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-workspace", params.id] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["project-result", params.id] });
      queryClient.invalidateQueries({ queryKey: ["bid-analytics"] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "复盘保存失败"),
  });

  const runEvaluation = useMutation({
    mutationFn: () =>
      apiFetch<Evaluation>(`/projects/${params.id}/evaluations`, { method: "POST" }),
    onSuccess: () => {
      setMessage("AI 评标完成。");
      queryClient.invalidateQueries({ queryKey: ["project-evaluation", params.id] });
      queryClient.invalidateQueries({ queryKey: ["project-ai-usage", params.id] });
    },
    onError: (error) =>
      setMessage(
        error instanceof ApiError
          ? `${error.message}（${error.code}）`
          : error instanceof Error
            ? error.message
            : "AI 评标失败",
      ),
  });

  function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) upload.mutate(file);
    event.target.value = "";
  }

  /** 评标会调用付费模型：未审批/占位章节先确认，避免为“全 0 分”结果付费。 */
  async function handleRunEvaluation() {
    const sections = await queryClient
      .fetchQuery({
        queryKey: ["project-sections", params.id],
        queryFn: () => apiFetch<BidSection[]>(`/projects/${params.id}/sections`),
      })
      .catch(() => null);
    const approved = (sections ?? []).filter((section) => section.status === "approved").length;
    if (sections && sections.length > 0 && approved < sections.length) {
      const ok = await confirm({
        title: "仍有章节未审批，确定运行 AI 评标？",
        description: `当前 ${approved}/${sections.length} 章已审批；未审批或占位内容会拉低评分，并产生一次 AI 评标计费。`,
        confirmText: "仍要评标",
        tone: "primary",
      });
      if (!ok) return;
    }
    runEvaluation.mutate();
  }

  /** 评标证据若带「章节·第N段」，点击跳到标书生产的章节面板复核。 */
  function locateEvidence() {
    setWorkspaceTab("produce");
    window.setTimeout(() => {
      document
        .getElementById("sections-panel")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
  }

  if (detail.isLoading) return <Loading />;
  if (detail.error) return <div className="text-sm text-rose-600">{detail.error.message}</div>;
  if (!detail.data) return null;

  const project = detail.data.project;
  const isFrozen = project.status !== "active";
  const canAuthor = canWrite && !isFrozen;
  const rawConstraint = detail.data.latest_constraint?.payload;
  const constraint = rawConstraint
    ? {
        ...rawConstraint,
        scoring_items: rawConstraint.scoring_items ?? [],
        reject_clauses: rawConstraint.reject_clauses ?? [],
        qualification_requirements: rawConstraint.qualification_requirements ?? [],
        timeline: rawConstraint.timeline ?? [],
        submission_checklist: rawConstraint.submission_checklist ?? [],
        format_rules: rawConstraint.format_rules ?? [],
        budget: rawConstraint.budget ?? { amount: null, currency: "CNY" },
        dark_bid: rawConstraint.dark_bid ?? { required: false, rules: [] },
        bid_risks: rawConstraint.bid_risks,
      }
    : undefined;
  const packageInfo = (
    constraint as
      | { packages?: { declared_count?: number | null; items?: { code: string; name?: string }[] } }
      | null
      | undefined
  )?.packages;
  const packageItems = Array.isArray(packageInfo?.items) ? packageInfo!.items! : [];
  const showPackages = (packageInfo?.declared_count ?? 0) > 1 || packageItems.length >= 2;
  const currentDecision = decision.data;

  const boundCompanyName =
    companies.data?.find((company) => company.id === (project.company_id ?? companyId))?.name ?? "";
  const createContractHref = `/contracts?create_for=${encodeURIComponent(project.id)}&party_b=${encodeURIComponent(boundCompanyName)}&amount=${encodeURIComponent(
    bidResult.data?.win_amount != null ? String(bidResult.data.win_amount) : "",
  )}`;

  return (
    <>
      <PageHeader
        eyebrow="PROJECT / WORKSPACE"
        title={project.name}
        subtitle={[project.buyer, project.code].filter(Boolean).join(" · ") || "投标项目工作台"}
        actions={
          <div className="flex items-center gap-2">
            {/* 行业来自来源商机（只读）；项目表本身没有行业列。 */}
            {(project.source_industry ?? []).map((industry) => (
              <Badge key={industry} tone="blue">
                {industry}
              </Badge>
            ))}
            {project.decision_status ? (
              <Badge tone={decisionStatusTone(project.decision_status)}>
                {decisionStatusLabel(project.decision_status)}
              </Badge>
            ) : null}
            {canAuthor ? (
              <Button
                variant="secondary"
                onClick={() => {
                  if (!editingMeta) {
                    setMetaForm({
                      name: project.name ?? "",
                      code: project.code ?? "",
                      buyer: project.buyer ?? "",
                      bid_deadline: toDateTimeLocalValue(project.bid_deadline),
                      internal_deadline: toDateTimeLocalValue(project.internal_deadline),
                    });
                  }
                  setEditingMeta((value) => !value);
                }}
              >
                {editingMeta ? "收起编辑" : "编辑项目信息"}
              </Button>
            ) : null}
            <Link className="rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-sm shadow-sm" href="/projects">
              返回项目
            </Link>
          </div>
        }
      />
      {isFrozen ? (
        <div
          className="mb-4 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900"
          role="status"
        >
          当前项目已处于「{projectStatusLabel(project.status)}」状态，标前投标编制与报价档案已只读冻结（防止事后篡改历史投标记录）；标后复盘与合同审查不受影响
          {project.status === "lost" ? "；如属废标重招，可在状态栏点击「重新激活」恢复编辑" : ""}。
        </div>
      ) : null}
      {editingMeta && canAuthor ? (
        <Card className="mb-4 p-5" aria-label="编辑项目信息">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">编辑项目信息与双截止时间</h2>
              <p className="mt-1 text-xs text-slate-500">
                「内部封标截止」优先作为交标自查与内部提醒的倒推基准（默认提前投标截止数日）；修改后未手工覆盖的自查项截止日期会自动重算。
              </p>
            </div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs text-slate-500 sm:col-span-2 lg:col-span-1">
              项目名称 *
              <Input
                className="mt-1"
                value={metaForm.name}
                onChange={(event) => setMetaForm((prev) => ({ ...prev, name: event.target.value }))}
              />
            </label>
            <label className="text-xs text-slate-500">
              项目编号
              <Input
                className="mt-1"
                value={metaForm.code}
                placeholder="可留空"
                onChange={(event) => setMetaForm((prev) => ({ ...prev, code: event.target.value }))}
              />
            </label>
            <label className="text-xs text-slate-500">
              采购人
              <Input
                className="mt-1"
                value={metaForm.buyer}
                placeholder="可留空"
                onChange={(event) => setMetaForm((prev) => ({ ...prev, buyer: event.target.value }))}
              />
            </label>
            <label className="text-xs text-slate-500">
              投标截止时间
              <Input
                className="mt-1"
                type="datetime-local"
                value={metaForm.bid_deadline}
                onChange={(event) =>
                  setMetaForm((prev) => ({ ...prev, bid_deadline: event.target.value }))
                }
              />
            </label>
            <label className="text-xs text-slate-500">
              内部封标截止时间
              <Input
                className="mt-1"
                type="datetime-local"
                value={metaForm.internal_deadline}
                onChange={(event) =>
                  setMetaForm((prev) => ({ ...prev, internal_deadline: event.target.value }))
                }
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditingMeta(false)}>
              取消
            </Button>
            <Button
              onClick={() => saveMeta.mutate()}
              disabled={!metaForm.name.trim() || saveMeta.isPending}
            >
              {saveMeta.isPending ? "保存中…" : "保存项目信息"}
            </Button>
          </div>
        </Card>
      ) : null}
      <ProjectStageNav
        projectId={params.id}
        project={project}
        activeTab={workspaceTab}
        onTabChange={changeWorkspaceTab}
      />

      {message ? (
        <div className="fixed right-6 top-20 z-50 max-w-sm rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 shadow-lg">
          <div className="flex items-start justify-between gap-3">
            <span>{message}</span>
            <button
              type="button"
              onClick={() => setMessage(null)}
              className="text-slate-400 transition hover:text-slate-600"
              aria-label="关闭提示"
            >
              ×
            </button>
          </div>
        </div>
      ) : null}

      <div id="project-stage-content" className="scroll-mt-24 lg:scroll-mt-[280px]">
        {workspaceTab === "parse" ? (
          <>
      <div className="mb-4 flex justify-end">
        <Link
          href="/file-check"
          className="text-xs text-blue-600 hover:underline"
          title="检查招标文件是否指定品牌、限制地域、设置不合理门槛"
        >
          招标文件体检（买方侧工具）
        </Link>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">投标企业</h2>
          <p className="mt-1 text-xs text-slate-500">用于评分证据匹配与资格预审。</p>
          <div className="mt-3 flex gap-2">
            <Select className="min-w-0 flex-1" value={companyId} onChange={(event) => setCompanyId(event.target.value)}>
              <option value="">选择企业</option>
              {companies.data?.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </Select>
            <Button
              className="shrink-0 whitespace-nowrap"
              variant="secondary"
              onClick={() => saveCompany.mutate()}
              disabled={!canAuthor || !companyId || saveCompany.isPending}
              title={!canAuthor ? (isFrozen ? "项目已结案冻结，禁止修改" : "当前角色缺少项目编辑权限") : undefined}
            >
              保存
            </Button>
          </div>
          {!project.company_id ? (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
              尚未绑定投标企业：评分矩阵与资格预审无法比对资产库，结论只会是「待确认」。
              请选择企业并保存后再生成。
            </p>
          ) : (companies.data?.length ?? 0) === 1 && companies.data?.[0]?.id === project.company_id ? (
            // 单企业租户从商机立项时会自动绑定，这里说明来源，避免用户以为是手动设置的。
            <p className="mt-3 text-[11px] leading-5 text-slate-400">
              租户只有一家投标企业，已自动关联；如需更换请在上面重新选择。
            </p>
          ) : null}
          {companies.data && companies.data.length === 0 ? (
            <Link className="mt-2 inline-block text-xs text-blue-600 hover:underline" href="/assets">
              先到企业资产库创建企业
            </Link>
          ) : null}
        </Card>

        {showPackages ? (
          <Card className="p-5">
            <h2 className="text-sm font-semibold">投标标包</h2>
            <p className="mt-1 text-xs text-slate-500">
              招标文件划分为多个标包，请指定本次投标的包件。
            </p>
            <div className="mt-3 flex gap-2">
              <Select value={packageCode} onChange={(event) => setPackageCode(event.target.value)}>
                <option value="">未指定</option>
                {packageItems.map((item) => (
                  <option key={item.code} value={item.code}>
                    标包{item.code} {item.name ?? ""}
                  </option>
                ))}
              </Select>
              <Button
                variant="secondary"
                onClick={() => savePackage.mutate()}
                disabled={!canAuthor || savePackage.isPending}
                title={!canAuthor ? (isFrozen ? "项目已结案冻结，禁止修改" : "当前角色缺少项目编辑权限") : undefined}
              >
                保存
              </Button>
            </div>
            <p className="mt-2 text-xs text-slate-500">当前：{packageCode || "未指定"}</p>
          </Card>
        ) : null}

        <Card className="p-5 lg:col-span-2" id="tender-upload">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">招标文件</h2>
              <p className="mt-1 text-xs text-slate-500">
                支持 docx / pdf（文本层或 OCR）/ txt / md / 图片 / pptx / xlsx / epub / html / ofd 等 MinerU 全集类型。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm"
                value={documentKind}
                onChange={(event) => setDocumentKind(event.target.value)}
              >
                <option value="tender">招标文件</option>
                <option value="clarification">澄清/答疑</option>
                <option value="amendment">补遗/更正</option>
                <option value="final">最终标书（装配体检）</option>
              </select>
              {canAuthor ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-electric-500 to-electric-600 px-3.5 py-2 text-sm font-medium text-white shadow-[0_12px_30px_-16px_rgba(99,102,241,0.9)] transition hover:from-electric-400 hover:to-electric-500">
                  <Upload size={14} />
                  {upload.isPending ? "上传解析中…" : "上传文件"}
                  <input
                    className="sr-only"
                    type="file"
                    accept=".docx,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff,.gif,.doc,.ppt,.pptx,.xls,.xlsx,.csv,.rtf,.odt,.ods,.odp,.epub,.html,.mhtml,.ofd"
                    onChange={handleUpload}
                    disabled={upload.isPending}
                  />
                </label>
              ) : null}
            </div>
          </div>
          <div className="mt-3 space-y-2">
            {detail.data.documents.length === 0 ? (
              <p className="text-sm text-slate-500">尚未上传招标文件。</p>
            ) : (
              detail.data.documents.map((document) => (
                <div key={document.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{document.filename}</span>
                    <div className="flex items-center gap-2">
                      <Badge tone="slate">
                        {document.document_kind === "amendment"
                          ? "补遗/更正"
                          : document.document_kind === "clarification"
                            ? "澄清/答疑"
                            : document.document_kind === "final"
                              ? "最终标书"
                              : "招标文件"}
                      </Badge>
                      {document.ocr_used ? <Badge tone="blue">OCR</Badge> : null}
                      <Badge tone={document.parse_status === "parsed" ? "green" : "rose"}>
                        {document.parse_status}
                      </Badge>
                    </div>
                  </div>
                  {document.parse_error ? (
                    <p className="mt-1 text-xs text-rose-600">{document.parse_error}</p>
                  ) : null}
                  {document.document_kind === "final" && document.assembly_meta?.analyzed ? (
                    <p className="mt-1 text-xs text-slate-500">
                      装配体检：封面 {document.assembly_meta.has_cover_name ? "✓" : "✗"} · 目录{" "}
                      {document.assembly_meta.has_toc ? "✓" : "✗"} · 页码{" "}
                      {document.assembly_meta.has_page_numbers === null
                        ? "PDF 需人工核对"
                        : document.assembly_meta.has_page_numbers
                          ? "✓"
                          : "✗"}
                      {document.assembly_meta.page_count
                        ? ` · ${document.assembly_meta.page_count} 页`
                        : ""}
                    </p>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <BidderVerificationPanel
        ownCompanyName={companies.data?.find((company) => company.id === companyId)?.name ?? null}
        competitor={bidResult.data?.competitor ?? null}
      />

      <ConstraintPanel
        constraint={constraint ?? null}
        version={detail.data.latest_constraint?.version ?? null}
        buildingMatrix={buildMatrix.isPending}
        runningQualification={runQualification.isPending}
        canWrite={canAuthor}
        onBuildMatrix={() => buildMatrix.mutate()}
        onRunQualification={() => runQualification.mutate()}
      />

      <Card className="mt-4 p-5">
        <h2 className="text-sm font-semibold">评分响应矩阵</h2>
        {matrix.isLoading ? (
          <p className="mt-2 text-sm text-slate-500">加载中…</p>
        ) : matrix.isError ? (
          <ErrorState error={matrix.error} onRetry={() => matrix.refetch()} />
        ) : !matrix.data || matrix.data.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">尚未生成。点击“生成评分矩阵”。</p>
        ) : (
          <ScoringMatrix rows={matrix.data} />
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white/70 px-4 py-2">
        <ProjectStatusActions project={project} />
        {project.status === "won" && canWrite ? (
          <Link
            href={createContractHref}
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-emerald-500"
          >
            去建立合同台账 <ArrowRight size={13} />
          </Link>
        ) : null}
      </div>
          </>
        ) : null}

        {workspaceTab === "parse" ? (
          <>
            <DocumentDiffPanel projectId={params.id} />
            <MoreTools title="更多决策工具">
              <BidRiskPanel risks={constraint?.bid_risks} />
              <DecisionCardPanel projectId={params.id} bidDeadline={project.bid_deadline} />
              <PricingStrategyPanel projectId={params.id} />
              <PricingCostSettings />
              <QuoteSheetPanel projectId={params.id} />
            </MoreTools>
          </>
        ) : null}

        {workspaceTab === "produce" ? (
          <>
            <Card className="mt-4 p-5" id="outline-panel">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">模板与大纲</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    结构模板决定章节骨架，格式模板决定导出版式；应用模板会重建未审批章节。
                  </p>
                  <p className="mt-2 text-xs text-slate-600">
                    当前：{project.template_code ?? "未选结构模板"} / {project.format_code ?? "未选格式模板"}
                  </p>
                  {!project.template_code ? (
                    <p className="mt-1 text-[11px] leading-5 text-slate-400">
                      不选模板也可以直接「生成大纲」：系统会按招标文件条款与已解析的实质性要求推断章节骨架；
                      需要固定骨架时再去模板库应用。
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canAuthor ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        if (!templatePickerOpen) {
                          setSelectedTemplateCode(project.template_code ?? "");
                          setSelectedFormatCode(project.format_code ?? "");
                        }
                        setTemplatePickerOpen((value) => !value);
                      }}
                    >
                      {templatePickerOpen ? "收起模板选择" : "本页切换模板"}
                    </Button>
                  ) : null}
                  <Link
                    href={`/templates?project_id=${encodeURIComponent(params.id)}`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-sm text-slate-700 shadow-sm"
                  >
                    去模板与技能 <ArrowRight size={14} />
                  </Link>
                </div>
              </div>
              {templatePickerOpen ? (
                <div className="mt-4 border-t border-slate-100 pt-4">
                  {packsQuery.isLoading ? (
                    <Loading />
                  ) : packsQuery.error ? (
                    <ErrorState error={packsQuery.error} onRetry={() => packsQuery.refetch()} />
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="text-xs text-slate-500">
                        结构模板
                        <Select
                          className="mt-1 w-full"
                          value={selectedTemplateCode}
                          onChange={(event) => setSelectedTemplateCode(event.target.value)}
                        >
                          {structurePacks.map((pack) => (
                            <option key={pack.code} value={pack.code}>
                              {pack.name}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <label className="text-xs text-slate-500">
                        格式模板
                        <Select
                          className="mt-1 w-full"
                          value={selectedFormatCode}
                          onChange={(event) => setSelectedFormatCode(event.target.value)}
                        >
                          <option value="">不指定格式模板</option>
                          {formatPacks.map((pack) => (
                            <option key={pack.code} value={pack.code}>
                              {pack.name}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <div className="flex items-end gap-2">
                        <Button
                          onClick={async () => {
                            if (!selectedTemplateCode) return;
                            const existingSections = queryClient.getQueryData<BidSection[]>([
                              "project-sections",
                              params.id,
                            ]);
                            if (existingSections?.length) {
                              const ok = await confirm({
                                title: "确认应用新模板？",
                                description:
                                  "应用模板将重建未审批章节；若已有已审批章节，请先处理或到模板库确认。",
                                confirmText: "确认应用",
                                tone: "danger",
                              });
                              if (!ok) return;
                            }
                            applyTemplateInline.mutate();
                          }}
                          disabled={!selectedTemplateCode || applyTemplateInline.isPending}
                        >
                          {applyTemplateInline.isPending ? "应用中…" : "应用所选模板"}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
            </Card>
            <ProjectSections
              projectId={params.id}
              onNavigateTab={changeWorkspaceTab}
              onDirtyChange={setSectionsDirty}
              hasConstraint={Boolean(detail.data.latest_constraint)}
            />
            <Card className="mt-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">AI 用量</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    按实际 AI 产出计量：章节生成、AI 评标、合同深审、报价叙述与制度问答计入，规则模式与大纲展开不计。
                  </p>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => aiUsage.refetch()}
                  disabled={aiUsage.isFetching}
                >
                  {aiUsage.isFetching ? "刷新中…" : "刷新用量"}
                </Button>
              </div>
              {aiUsage.data ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Metric label="AI 篇数" value={`${aiUsage.data.pieces} 篇`} />
                  <Metric label="AI 字数" value={`${aiUsage.data.words} 字`} />
                </div>
              ) : (
                <p className="mt-3 text-sm text-slate-500">
                  {aiUsage.error ? "暂无法读取 AI 用量。" : "加载中…"}
                </p>
              )}
            </Card>
            <MoreTools title="更多生产工具">
              <DefenseOutlinePanel projectId={params.id} />
              <PolicyQaPanel projectId={params.id} />
            </MoreTools>
          </>
        ) : null}

        {workspaceTab === "response" ? (
          <>
            <div className="mt-4 flex justify-end">
              <Link
                href={`/projects/${params.id}/delivery`}
                className="text-xs text-blue-600 hover:underline"
              >
                客户交付摘要
              </Link>
            </div>
            <ReadinessPanel projectId={params.id} />
            <SubmissionReceiptPanel projectId={params.id} />
            <SelfCheckPanel projectId={params.id} />
            <BidderSimilarityPanel />
            <ComplianceResponses projectId={params.id} />
          </>
        ) : null}

        {workspaceTab === "deliver" ? (
          <>
            <CompliancePanel projectId={params.id} />
            <ContractReviewCard projectId={params.id} />
            <CommitmentsPanel projectId={params.id} />
          </>
        ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {workspaceTab === "parse" ? (
          <>
        <QualificationPanel result={qualification} />

        <Card className="p-5" id="decision-card">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Bid-No-Bid</h2>
            <Button
              variant="secondary"
              onClick={() => runDecision.mutate()}
              disabled={!canAuthor || !constraint || runDecision.isPending}
              title={!canAuthor ? (isFrozen ? "项目已结案冻结，禁止修改" : "当前角色缺少项目编辑权限") : undefined}
            >
              {runDecision.isPending ? "生成中…" : "生成决策"}
            </Button>
          </div>
          {!currentDecision ? (
            <p className="mt-2 text-sm text-slate-500">尚未生成决策报告。</p>
          ) : (
            <div className="mt-3">
                    <Badge tone={decisionStatusTone(currentDecision.status)}>
                      {decisionStatusLabel(currentDecision.status)}
                    </Badge>
              <p className="mt-2 text-sm text-slate-700">{currentDecision.summary}</p>
              <dl className="mt-3 space-y-2 text-sm">
                {currentDecision.factors.map((factor) => (
                  <div key={factor.name} className="flex justify-between gap-3">
                    <dt className="text-slate-500">{factor.name}</dt>
                    <dd className="text-right">{factor.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </Card>
          </>
        ) : null}

        {workspaceTab === "deliver" ? (
          <>
        <EvaluationPanel
          evaluation={evaluation.data ?? null}
          pending={runEvaluation.isPending}
          canWrite={canWrite}
          onRun={() => void handleRunEvaluation()}
          onLocateEvidence={locateEvidence}
        />

        <ResultReviewPanel
          result={bidResult.data ?? null}
          pending={saveResult.isPending}
          canWrite={canWrite}
          onSave={(payload) => saveResult.mutateAsync(payload)}
        />
        {project.status === "won" && canWrite ? (
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-900 lg:col-span-2">
            <span>本项目已中标，可一键把采购人、企业名称与中标金额带入合同台账建立履约记录。</span>
            <Link
              href={createContractHref}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-emerald-500"
            >
              去建立合同台账 <ArrowRight size={13} />
            </Link>
          </div>
        ) : null}
          </>
        ) : null}
      </div>
      </div>
    </>
  );
}

function MoreTools({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4 rounded-2xl border border-slate-200/70 bg-white/70 p-4">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span>
          <span className="text-sm font-semibold text-slate-800">{title}</span>
          <span className="ml-2 text-xs text-slate-400">按需展开，避免干扰主流程</span>
        </span>
        <span className="text-xs font-medium text-electric-600">{open ? "收起" : "展开"}</span>
      </button>
      {open ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}
