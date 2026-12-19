import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import ProjectPage from "./page";

const confirmMock = vi.hoisted(() => vi.fn());
const routerPush = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: routerPush }) }));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a>,
}));
vi.mock("@/components/confirm-dialog", () => ({ useConfirm: () => confirmMock }));
vi.mock("@/components/workspace-stages", () => ({
  ProjectStageNav: ({ onTabChange }: { onTabChange: (tab: "produce" | "deliver") => void }) => (
    <div>
      <button onClick={() => onTabChange("produce")}>标书生产</button>
      <button onClick={() => onTabChange("deliver")}>合规与交付</button>
    </div>
  ),
}));
vi.mock("@/components/compliance-panel", () => ({ CompliancePanel: () => null }));
vi.mock("@/components/commitments-panel", () => ({ CommitmentsPanel: () => null }));
vi.mock("@/components/contract-review-card", () => ({ ContractReviewCard: () => null }));
vi.mock("@/components/policy-qa-panel", () => ({ PolicyQaPanel: () => null }));
vi.mock("@/components/pricing-cost-settings", () => ({ PricingCostSettings: () => null }));
vi.mock("@/components/pricing-strategy-panel", () => ({ PricingStrategyPanel: () => null }));
vi.mock("@/components/quote-sheet-panel", () => ({ QuoteSheetPanel: () => null }));
vi.mock("@/components/compliance-responses", () => ({ ComplianceResponses: () => null }));
vi.mock("@/components/decision-card", () => ({ DecisionCardPanel: () => null }));
vi.mock("@/components/defense-outline", () => ({ DefenseOutlinePanel: () => null }));
vi.mock("@/components/document-diff-panel", () => ({ DocumentDiffPanel: () => null }));
vi.mock("@/components/bid-risk-panel", () => ({ BidRiskPanel: () => null }));
vi.mock("@/components/bidder-similarity-panel", () => ({ BidderSimilarityPanel: () => null }));
vi.mock("@/components/bidder-verification-panel", () => ({ BidderVerificationPanel: () => null }));
vi.mock("@/components/project-status-actions", () => ({ ProjectStatusActions: () => null }));
vi.mock("@/components/project-sections", () => ({
  ProjectSections: ({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) => (
    <button type="button" onClick={() => onDirtyChange?.(true)}>
      模拟章节未保存
    </button>
  ),
}));
vi.mock("@/components/readiness-panel", () => ({ ReadinessPanel: () => null }));
vi.mock("@/components/submission-receipt-panel", () => ({ SubmissionReceiptPanel: () => null }));
vi.mock("@/components/self-check", () => ({ SelfCheckPanel: () => null }));
vi.mock("@/lib/api", () => ({ apiFetch: vi.fn(), ApiError: class ApiError extends Error {} }));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProjectPage params={{ id: "p1" }} />
    </QueryClientProvider>,
  );
}

describe("ProjectPage 结果复盘时间", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    confirmMock.mockReset();
    routerPush.mockReset();
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path === "/projects/p1") {
        return {
          project: {
            id: "p1",
            opportunity_id: null,
            company_id: null,
            name: "测试项目",
            code: "P-001",
            buyer: "测试采购人",
            status: "active",
            bid_deadline: null,
            decision_status: null,
            decision_json: {},
            created_at: "2026-12-14T18:00:00Z",
          },
          latest_constraint: {
            version: 1,
            payload: {
              scoring_items: [],
              qualification_requirements: [],
              timeline: [
                {
                  event: "投标截止",
                  at: "自公告发布之日起 5 个工作日",
                  needs_confirmation: true,
                },
              ],
              parse_meta: {
                timeline_notes: ["相对时间需人工确认"],
              },
            },
          },
          documents: [],
          scoring_item_count: 0,
        };
      }
      if (path === "/companies") return [];
      if (path === "/projects/p1/matrix") {
        return [
          {
            scoring_item_id: "s1",
            item: "项目方案",
            score: 20,
            coverage_status: "covered",
            evidence_required: [],
            matched_assets: [],
            missing_evidence: [],
            response_strategy: "直接响应",
            risk_note: null,
            section_mapping: "技术方案",
          },
          {
            scoring_item_id: "s2",
            item: "售后方案",
            score: 10,
            coverage_status: "partial",
            matched_assets: [],
            missing_evidence: ["服务承诺"],
            response_strategy: "补充材料",
            risk_note: null,
            section_mapping: "服务方案",
          },
          {
            scoring_item_id: "s3",
            item: "财务方案",
            score: 5,
            coverage_status: "missing",
            matched_assets: [],
            missing_evidence: ["财务报表"],
            response_strategy: "补充材料",
            risk_note: null,
            section_mapping: null,
          },
        ];
      }
      if (path === "/projects/p1/decision") {
        return { status: "Conditional Go", summary: "需补充一项资格材料。", factors: [] };
      }
      if (path === "/projects/p1/evaluations/latest") {
        return {
          id: "e1",
          project_id: "p1",
          status: "completed",
          model: "deepseek-flash",
          prompt_version: "v1",
          result_json: {
            summary: {
              total_score: 18,
              max_score: 20,
              percentage: 90,
              band: "strong",
              overall_summary: "整体方案较强",
              risks: [],
              improvements: [],
              needs_review_count: 0,
              coverage: { evaluated_items: 1, expected_items: 1, ratio: 1 },
            },
            items: [],
            warnings: [],
          },
          error_code: null,
          error_message: null,
          created_at: "2026-12-15T00:00:00Z",
          finished_at: "2026-12-15T00:01:00Z",
        };
      }
      if (path === "/projects/p1/qualification-check" && init.method === "POST") {
        return {
          summary: { PASS: 1, FAIL: 1, UNKNOWN: 1 },
          items: [
            {
              requirement_index: 0,
              category: "QUALIFICATION",
              text: "具备一项通过要求",
              level: null,
              quantity: null,
              status: "PASS",
              reason: "材料齐全",
              matched_asset_ids: [],
            },
            {
              requirement_index: 1,
              category: "PERSONNEL",
              text: "具备一项不满足要求",
              level: null,
              quantity: null,
              status: "FAIL",
              reason: "缺少资质",
              matched_asset_ids: [],
            },
            {
              requirement_index: 2,
              category: "PERFORMANCE",
              text: "具备一项待确认要求",
              level: null,
              quantity: null,
              status: "UNKNOWN",
              reason: "需人工确认",
              matched_asset_ids: [],
            },
          ],
        };
      }
      if (path === "/projects/p1/ai-usage") return { pieces: 0, words: 0 };
      if (path === "/projects/p1/result") {
        return {
          id: "r1",
          project_id: "p1",
          outcome: "won",
          win_amount: 100,
          loss_reason: null,
          competitor: null,
          notes: null,
          recorded_by: null,
          recorded_at: "2026-12-14T18:00:00Z",
        };
      }
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("复盘最近记录按北京时间展示", async () => {
    const baseImpl = vi.mocked(apiFetch).getMockImplementation()!;
    vi.mocked(apiFetch).mockImplementation(async (path: string, init?: RequestInit) => {
      const res = await baseImpl(path, init);
      if (path === "/projects/p1" && res && typeof res === "object" && "project" in res) {
        return {
          ...res,
          project: { ...(res as { project: Record<string, unknown> }).project, status: "won" },
        };
      }
      return res;
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "合规与交付" }));
    expect(await screen.findByText(/最近记录：2026-12-15 02:00/)).toBeInTheDocument();
  });

  it("资格预审与 Bid-No-Bid 状态显示中文", async () => {
    renderPage();
    expect(await screen.findByText("有条件投标")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "运行资格预审" }));
    expect(await screen.findByText("通过 1")).toBeInTheDocument();
    expect(screen.getByText("不满足 1")).toBeInTheDocument();
    expect(screen.getByText("待确认 1")).toBeInTheDocument();
    expect(screen.getAllByText("通过").length).toBeGreaterThan(0);
    expect(screen.getAllByText("不满足").length).toBeGreaterThan(0);
    expect(screen.getAllByText("待确认").length).toBeGreaterThan(0);
    expect(screen.queryByText("PASS")).toBeNull();
    expect(screen.queryByText("FAIL")).toBeNull();
    expect(screen.queryByText("UNKNOWN")).toBeNull();
    expect(screen.queryByText("Conditional Go")).toBeNull();
    expect(screen.getAllByText("资质").length).toBeGreaterThan(0);
    expect(screen.getAllByText("人员").length).toBeGreaterThan(0);
    expect(screen.getAllByText("业绩").length).toBeGreaterThan(0);
    expect(screen.queryByText("QUALIFICATION")).toBeNull();
    expect(screen.queryByText("PERSONNEL")).toBeNull();
    expect(screen.queryByText("PERFORMANCE")).toBeNull();
  });

  it("评分矩阵覆盖状态显示中文", async () => {
    renderPage();
    expect((await screen.findAllByText("需正文响应")).length).toBeGreaterThan(0);
    expect(screen.queryByText("有证据")).toBeNull();
    expect(screen.getAllByText("证据不完整").length).toBeGreaterThan(0);
    expect(screen.getAllByText("缺证据").length).toBeGreaterThan(0);
    expect(screen.queryByText("covered")).toBeNull();
    expect(screen.queryByText("partial")).toBeNull();
    expect(screen.queryByText("missing")).toBeNull();
  });

  it("AI 评标计量按评分项显示，不误写为篇", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "合规与交付" }));
    expect(await screen.findByText(/按已评 1 项计量/)).toBeInTheDocument();
    expect(screen.queryByText(/按已评 1 篇计量/)).toBeNull();
  });

  it("时间节点显示人工确认标记与解析警告", async () => {
    renderPage();
    expect(await screen.findByText("投标截止：自公告发布之日起 5 个工作日（需人工确认）")).toBeInTheDocument();
    expect(screen.getByText("相对时间需人工确认")).toBeInTheDocument();
  });

  it("约束集空列表与解析器版本缺失有明确兜底", async () => {
    renderPage();
    expect(await screen.findByText("未识别到评分项。")).toBeInTheDocument();
    expect(screen.getByText("未识别到资格要求。")).toBeInTheDocument();
    expect(screen.getByText(/解析器 未知/)).toBeInTheDocument();
  });

  it("章节未保存时切换页签先确认，取消停留、确认后离开", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "标书生产" }));
    fireEvent.click(await screen.findByRole("button", { name: "模拟章节未保存" }));

    confirmMock.mockResolvedValue(false);
    fireEvent.click(screen.getByRole("button", { name: "合规与交付" }));
    await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(1));
    expect(confirmMock.mock.calls[0][0]).toMatchObject({ title: "离开章节编辑？" });
    // 取消后仍停留在标书生产页签
    expect(screen.getByRole("button", { name: "模拟章节未保存" })).toBeInTheDocument();

    confirmMock.mockResolvedValue(true);
    fireEvent.click(screen.getByRole("button", { name: "合规与交付" }));
    await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "模拟章节未保存" })).toBeNull(),
    );
  });

  it("章节未保存时点击站内链接先确认，取消不跳转、确认后路由跳转", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "标书生产" }));
    fireEvent.click(await screen.findByRole("button", { name: "模拟章节未保存" }));
    const link = await screen.findByRole("link", { name: "去模板与技能" });

    confirmMock.mockResolvedValue(false);
    fireEvent.click(link);
    await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(1));
    expect(confirmMock.mock.calls[0][0]).toMatchObject({ title: "离开当前页面？" });
    expect(routerPush).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "模拟章节未保存" })).toBeInTheDocument();

    confirmMock.mockResolvedValue(true);
    fireEvent.click(link);
    await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/templates?project_id=p1"));
  });

  it("在投项目不预先请求 /result，避免未开标 404 控制台噪音", async () => {
    renderPage();
    expect(await screen.findByText("有条件投标")).toBeInTheDocument();
    expect(vi.mocked(apiFetch).mock.calls.some(([path]) => path === "/projects/p1/result")).toBe(
      false,
    );
  });
});
