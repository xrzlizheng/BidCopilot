import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import DataOpsPage from "./page";

vi.mock("@/lib/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { permissions: string[] } }) => unknown) =>
    selector({ user: { permissions: [] } }),
  hasPermission: () => false,
}));

vi.mock("@/components/confirm-dialog", () => ({
  useConfirm: () => vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DataOpsPage />
    </QueryClientProvider>,
  );
}

const STATUSES = ["ok", "empty", "failed", "rate_limited", "unauthorized", "unavailable", "contract_error"];

describe("DataOpsPage 调用状态", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/analytics/data-ops?days=30") {
        return {
          period_days: 30,
          costs: {
            total_calls: STATUSES.length,
            charged_calls: 1,
            failed_calls: 4,
            rows: 10,
            by_pcode: [],
            by_day: [],
            recent: STATUSES.map((status, index) => ({
              pcode: "search",
              operation: "测试调用",
              status,
              order_no: null,
              charged: false,
              rows: 1,
              created_at: `2026-12-15T00:00:0${index}Z`,
            })),
          },
          sources: [
            {
              source: "keeprisk",
              pcode: "search",
              runs: 1,
              succeeded: 0,
              failed: 1,
              success_rate: 0,
              last_status: "rate_limited",
              last_error: "rate limited",
              last_failed_error: "rate limited",
              last_failed_at: "2026-12-15T00:00:00Z",
              last_run_at: "2026-12-15T00:00:00Z",
            },
          ],
        };
      }
      if (path === "/analytics/paid-call-quota") return { periods: [] };
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("最近调用与筛选项显示中文状态，不暴露后端枚举", async () => {
    renderPage();
    const table = await screen.findByRole("table");
    const view = within(table);
    expect(view.getByText("成功")).toBeInTheDocument();
    expect(view.getByText("无数据")).toBeInTheDocument();
    expect(view.getByText("失败")).toBeInTheDocument();
    expect(view.getByText("限流")).toBeInTheDocument();
    expect(view.getByText("未授权")).toBeInTheDocument();
    expect(view.getByText("不可用")).toBeInTheDocument();
    expect(view.getByText("契约错误")).toBeInTheDocument();
    for (const status of STATUSES) {
      expect(view.queryByText(status)).not.toBeInTheDocument();
    }
    expect(screen.getByRole("option", { name: "契约错误" })).toBeInTheDocument();
    expect(screen.getAllByText("限流").length).toBeGreaterThan(1);
    expect(screen.queryByText("rate_limited")).toBeNull();
    expect(screen.getByText(/最近失败：上游限流（rate limited）/)).toBeInTheDocument();
  });

  it("pcode 与同步来源显示中文，并保留原始码供排查", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/analytics/data-ops?days=30") {
        return {
          period_days: 30,
          costs: {
            total_calls: 1,
            charged_calls: 1,
            failed_calls: 0,
            rows: 5,
            by_pcode: [{ pcode: "E_007_1271", calls: 1, charged_calls: 1, failed_calls: 0, rows: 5 }],
            by_day: [],
            recent: [
              {
                pcode: "E_007_1271",
                operation: "opportunity.list",
                status: "ok",
                order_no: null,
                charged: true,
                rows: 5,
                created_at: "2026-12-15T00:00:00Z",
              },
            ],
          },
          sources: [
            {
              source: "keeprisk:E_007_1271",
              pcode: "E_007_1271",
              runs: 1,
              succeeded: 1,
              failed: 0,
              success_rate: 100,
              last_status: "succeeded",
              last_error: null,
              last_failed_error: null,
              last_failed_at: null,
              last_run_at: "2026-12-15T00:00:00Z",
            },
          ],
        };
      }
      if (path === "/analytics/paid-call-quota") return { periods: [] };
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();

    const tables = await screen.findAllByRole("table");
    expect(tables.length).toBe(2);
    expect(within(tables[0]).getByText("KeepRisk 商机数据")).toBeInTheDocument();
    expect(within(tables[0]).getByText("E_007_1271")).toBeInTheDocument();
    expect(within(tables[1]).getByText("KeepRisk 商机数据")).toBeInTheDocument();
    expect(within(tables[1]).getByText("E_007_1271")).toBeInTheDocument();
    // 操作列显示中文用途，并保留原始 operation 码
    expect(within(tables[1]).getByText("商机列表拉取")).toBeInTheDocument();
    expect(within(tables[1]).getByText("opportunity.list")).toBeInTheDocument();
    // 下拉显示中文来源名，提交值仍是原始 pcode（表格里同时展示中文与原始码）
    const pcodeOption = screen.getByRole("option", { name: "KeepRisk 商机数据" });
    expect(pcodeOption).toBeInTheDocument();
    expect(pcodeOption).toHaveAttribute("value", "E_007_1271");
    // 同步健康显示中文来源；原始 source 仅留在 title
    expect(screen.getByTitle("keeprisk:E_007_1271")).toBeInTheDocument();
    expect(screen.queryByText("keeprisk:E_007_1271")).toBeNull();
    // 窄屏宽表不压缩列：两张表保留最小表宽，由外层 overflow-x-auto 横向滚动；
    // 卡片 min-w-0 防止网格项被表格撑破页面，xl 以下单列避免 1024 宽度下两列挤压。
    expect(tables[0]).toHaveClass("min-w-[420px]");
    expect(tables[1]).toHaveClass("min-w-[640px]");
    const pcodeCard = screen.getByRole("heading", { name: "按 pcode 汇总" }).closest("section");
    expect(pcodeCard).toHaveClass("min-w-0");
    expect(pcodeCard?.parentElement).toHaveClass("xl:grid-cols-2");
  });
});
