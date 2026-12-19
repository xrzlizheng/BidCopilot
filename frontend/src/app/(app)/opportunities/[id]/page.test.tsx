import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import OpportunityDetailPage from "./page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/lib/auth-store", () => ({
  useAuthStore: (selector: (state: { user: null }) => unknown) => selector({ user: null }),
  hasPermission: (_: unknown, cap: string) => cap.startsWith("project:"),
}));
vi.mock("@/components/confirm-dialog", () => ({ useConfirm: () => async () => false }));

vi.mock("@/components/buyer-intel-card", () => ({ BuyerIntelCard: () => null }));
vi.mock("@/components/enterprise-intel-panel", () => ({ EnterpriseIntelPanel: () => null }));
vi.mock("@/components/opportunity-match-panel", () => ({ OpportunityMatchPanel: () => null }));
vi.mock("@/lib/api", () => ({ apiFetch: vi.fn() }));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OpportunityDetailPage params={{ id: "o1" }} />
    </QueryClientProvider>,
  );
}

describe("OpportunityDetailPage 时间展示", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockResolvedValue({
      id: "o1",
      title: "测试招标公告",
      project_code: "P-001",
      project_name: "测试项目",
      buyer: "测试采购人",
      agency: null,
      winner: null,
      region: "上海",
      industry: ["信息化"],
      budget_amount: null,
      win_bid_amount: null,
      publish_at: "2026-12-15T09:30:00Z",
      bid_deadline: "2026-12-16T10:00:00Z",
      info_type: "tender",
      source: "测试来源",
      source_url: null,
      detail_status: "full",
      fetched_at: "2026-12-14T18:00:00Z",
      content_html: null,
      content_text: null,
      content_fetched_at: null,
      awards: [
        {
          winner: "测试中标人",
          win_amount: 100,
          award_at: "2026-12-15T17:30:00Z",
          source_url: null,
        },
      ],
      is_favorite: false,
      detail_error: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("立项不覆盖结构化项目名，超额原位显示原因", async () => {
    renderPage();
    const button = await screen.findByRole("button", { name: "转为投标项目" });
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error("项目数已达套餐上限，请联系平台调整"));
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("项目数已达套餐上限");
    const request = vi.mocked(apiFetch).mock.calls.find(([path]) => path === "/projects");
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ opportunity_id: "o1" });
  });

  it("已有项目直接打开，取消另立不会发送请求", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ id: "o1", title: "样本", linked_project_id: "p1", industry: [], awards: [] });
    renderPage();
    expect(await screen.findByRole("link", { name: "打开已有项目" })).toHaveAttribute("href", "/projects/p1");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "另立项目" })); });
    expect(vi.mocked(apiFetch).mock.calls.some(([path]) => path === "/projects")).toBe(false);
  });

  it("抓取、发布、截止与中标时间按北京时间展示", async () => {
    renderPage();
    expect(await screen.findByText(/抓取于 2026-12-15 02:00/)).toBeInTheDocument();
    expect(screen.getByText("2026-12-15 17:30")).toBeInTheDocument();
    expect(screen.getByText("2026-12-16 18:00")).toBeInTheDocument();
    expect(screen.getByText("2026-12-16 01:30")).toBeInTheDocument();
  });

  it("详情失败显示中文错误说明并保留原始错误码", async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      id: "o1",
      title: "测试招标公告",
      project_code: "P-001",
      project_name: "测试项目",
      buyer: "测试采购人",
      agency: null,
      winner: null,
      region: "上海",
      industry: ["信息化"],
      budget_amount: null,
      win_bid_amount: null,
      publish_at: "2026-12-15T09:30:00Z",
      bid_deadline: "2026-12-16T10:00:00Z",
      info_type: "tender",
      source: "测试来源",
      source_url: null,
      detail_status: "list_only",
      fetched_at: "2026-12-14T18:00:00Z",
      content_html: null,
      content_text: null,
      content_fetched_at: null,
      awards: [],
      is_favorite: false,
      detail_error: { code: "config_missing", message: "尚未配置 KeepRisk 接入" },
    });
    renderPage();
    expect(await screen.findByText("详情拉取失败：接入配置缺失（config_missing） · 尚未配置 KeepRisk 接入")).toBeInTheDocument();
  });

  it("详情来源显示中文，不暴露 keeprisk 内部编码", async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      id: "o1",
      title: "测试招标公告",
      project_code: "P-001",
      project_name: "测试项目",
      buyer: "测试采购人",
      agency: null,
      winner: null,
      region: "上海",
      industry: ["信息化"],
      budget_amount: null,
      win_bid_amount: null,
      publish_at: "2026-12-15T09:30:00Z",
      bid_deadline: "2026-12-16T10:00:00Z",
      info_type: "tender",
      source: "keeprisk:E_007_1271",
      source_url: null,
      detail_status: "full",
      fetched_at: "2026-12-14T18:00:00Z",
      content_html: null,
      content_text: null,
      content_fetched_at: null,
      awards: [],
      is_favorite: false,
      detail_error: null,
    });
    renderPage();
    expect(await screen.findByText(/KeepRisk 商机数据 · 抓取于/)).toBeInTheDocument();
    expect(screen.queryByText(/keeprisk:E_007_1271/)).toBeNull();
  });

  it("中标记录表保留最小表宽与短列不换行，避免窄屏挤压", async () => {
    renderPage();

    const table = (await screen.findByText("测试中标人")).closest("table") as HTMLTableElement;
    expect(table).toHaveClass("min-w-[520px]");
    expect(table.parentElement).toHaveClass("overflow-x-auto");
    for (const header of within(table).getAllByRole("columnheader")) {
      expect(header).toHaveClass("whitespace-nowrap");
    }
    const cells = within(within(table).getAllByRole("row")[1]).getAllByRole("cell");
    expect(cells[0]).not.toHaveClass("whitespace-nowrap"); // 中标人允许换行
    expect(cells[1]).toHaveClass("whitespace-nowrap"); // 金额
    expect(cells[2]).toHaveClass("whitespace-nowrap"); // 时间
    expect(cells[3]).toHaveClass("whitespace-nowrap"); // 来源
  });
});
