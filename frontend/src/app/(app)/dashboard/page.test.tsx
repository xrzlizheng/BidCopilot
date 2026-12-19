import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import DashboardPage from "./page";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

const PROJECTS = [
  {
    id: "p1",
    name: "某政务云项目",
    code: "PRJ-1",
    status: "active",
    decision_status: "Go",
    bid_deadline: "2027-01-05T00:00:00Z",
  },
];

const ANALYTICS = {
  summary: { total: 1, won: 1, lost: 0, cancelled: 0, win_rate: 100, win_amount: 1000 },
  by_loss_reason: [],
  by_month: [],
};

const DATA_OPS = {
  period_days: 30,
  costs: {
    total_calls: 3,
    charged_calls: 2,
    failed_calls: 0,
    rows: 5,
    by_pcode: [],
    by_day: [],
    recent: [],
  },
  sources: [
    {
      source: "keeprisk",
      pcode: "E_007_1271",
      runs: 2,
      succeeded: 2,
      failed: 0,
      success_rate: 100,
      last_status: "ok",
      last_error: null,
      last_failed_error: null,
      last_failed_at: null,
      last_run_at: "2026-12-15T00:00:00Z",
    },
    {
      source: "llm",
      pcode: "llm",
      runs: 1,
      succeeded: 1,
      failed: 0,
      success_rate: 100,
      last_status: "ok",
      last_error: null,
      last_failed_error: null,
      last_failed_at: null,
      last_run_at: "2026-12-15T00:00:00Z",
    },
  ],
};

const AI_STATUS = {
  llm: { configured: true, model: "deepseek-flash", host: null },
  judge: { configured: true, model: "judge-model", host: null },
  judge_fallback_to_main: false,
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DashboardPage />
    </QueryClientProvider>,
  );
}

describe("DashboardPage 数据健康来源", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["project:read", "audit:read"],
      tenant_name: "演示企业",
    });
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/projects") return PROJECTS;
      if (path === "/analytics/bid-results") return ANALYTICS;
      if (path === "/analytics/data-ops?days=30") return DATA_OPS;
      if (path === "/system/ai-status") return AI_STATUS;
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("工程师看不到无权限的审计和数据运营快捷入口", async () => {
    useAuthStore.getState().setUser({ ...useAuthStore.getState().user!, permissions: ["project:read"] });
    renderPage();
    await screen.findByText("某政务云项目");
    expect(screen.queryByRole("link", { name: "审计日志" })).toBeNull();
    expect(screen.queryByRole("link", { name: "打开数据运营" })).toBeNull();
    expect(screen.queryByRole("link", { name: "浏览机会" })).toBeNull();
  });

  it("非业务账号没有投标或商机行动按钮", () => {
    useAuthStore.getState().setUser({ ...useAuthStore.getState().user!, permissions: ["audit:read"] });
    renderPage();
    expect(screen.queryByRole("link", { name: "进入投标项目" })).toBeNull();
    expect(screen.queryByRole("link", { name: "浏览机会" })).toBeNull();
  });

  it("数据健康来源显示中文并保留 pcode 供排查", async () => {
    renderPage();

    expect(await screen.findByText("KeepRisk 商机数据")).toBeInTheDocument();
    expect(screen.getByText("大模型调用")).toBeInTheDocument();
    expect(screen.queryByText("E_007_1271")).toBeNull();
    expect(screen.getByText("KeepRisk 商机数据")).toHaveAttribute("title", "E_007_1271");
  });

  it("最近项目表格的状态与决策列不换行，避免中文被拆成两行", async () => {
    renderPage();

    await screen.findByText("某政务云项目");
    expect(screen.getByText("在投").closest("td")).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("建议投标").closest("td")).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("2027-01-05").closest("td")).toHaveClass("whitespace-nowrap");
  });
});
