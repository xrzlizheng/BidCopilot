import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiDownload, apiFetch } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { CompliancePanel } from "./compliance-panel";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  apiDownload: vi.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

const REPORT = {
  id: "report1",
  project_id: "p1",
  status: "completed",
  rule_version: "v1",
  file_hash: "abcdef123456",
  summary_json: { hard: 1, soft: 1 },
  created_at: "2026-12-15T00:00:00Z",
  findings: [
    {
      id: "f1",
      rule_id: "dark-cover",
      category: "dark_bid",
      severity: "high",
      finding_type: "HARD",
      message: "暗标封面包含企业名称",
      location: { section_title: "封面" },
      expected: "无企业名称",
      actual: "存在企业名称",
      basis: null,
      suggestion: "删除企业名称",
      auto_fixable: false,
      needs_review: true,
      status: "open",
      evidence_ref: null,
      created_at: "2026-12-15T00:00:00Z",
    },
    {
      id: "f2",
      rule_id: "format-font",
      category: "format",
      severity: "low",
      finding_type: "SOFT",
      message: "字体格式建议",
      location: { section_title: "正文" },
      expected: "宋体",
      actual: "黑体",
      basis: null,
      suggestion: "统一字体",
      auto_fixable: true,
      needs_review: false,
      status: "fixed",
      evidence_ref: null,
      created_at: "2026-12-15T00:00:00Z",
    },
  ],
};

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CompliancePanel projectId="p1" />
    </QueryClientProvider>,
  );
}

describe("CompliancePanel 状态文案", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiDownload).mockReset();
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["project:read", "project:approve", "compliance:export"],
      tenant_name: "演示企业",
    });
    vi.mocked(apiFetch).mockResolvedValue(REPORT);
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("规则类型与处置状态显示中文，不暴露后端枚举", async () => {
    renderPanel();
    expect((await screen.findAllByText("硬性规则")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("提示规则").length).toBeGreaterThan(0);
    expect(screen.getAllByText("待处理").length).toBeGreaterThan(0);
    expect(screen.getAllByText("已修复").length).toBeGreaterThan(0);
    expect(screen.queryByText("HARD")).toBeNull();
    expect(screen.queryByText("SOFT")).toBeNull();
    expect(screen.queryByText("open")).toBeNull();
    expect(screen.queryByText("fixed")).toBeNull();
  });

  it("导出按钮明确说明会导出全部问题", async () => {
    renderPanel();
    expect(await screen.findByRole("button", { name: "导出全部 Excel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出全部 PDF" })).toBeInTheDocument();
  });

  it("移动端卡片视图同时展示问题、建议与处置状态", async () => {
    renderPanel();
    const mobile = await screen.findByRole("region", { name: "合规预检问题卡片" });
    expect(within(mobile).getByText("暗标封面包含企业名称")).toBeInTheDocument();
    expect(within(mobile).getByText(/建议：删除企业名称/)).toBeInTheDocument();
    expect(within(mobile).getAllByText("待处理").length).toBeGreaterThan(0);
    expect(within(mobile).getByText(/位置：封面/)).toBeInTheDocument();
  });

  it("按处置状态筛选，并显示筛选空态", async () => {
    renderPanel();
    const filter = await screen.findByLabelText("按处置状态筛选");
    fireEvent.change(filter, { target: { value: "fixed" } });
    expect(screen.queryByText("暗标封面包含企业名称")).toBeNull();
    expect(screen.getAllByText("字体格式建议").length).toBeGreaterThan(0);

    fireEvent.change(filter, { target: { value: "accepted" } });
    expect(screen.getByText("当前筛选条件下没有合规问题。")).toBeInTheDocument();
  });
});
