import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import AssetsPage from "./page";

vi.mock("@/lib/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { permissions: string[] } }) => unknown) =>
    selector({ user: { permissions: ["asset:read", "asset:write"] } }),
  hasPermission: () => true,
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
      <AssetsPage />
    </QueryClientProvider>,
  );
}

const COMPANY = { id: "c1", name: "测试企业", credit_code: "91000000TEST" };

function mockBase(profile: unknown, sync?: unknown) {
  vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
    if (path === "/companies") return [COMPANY];
    if (path === "/org-units/tree") return [];
    if (path === "/assets/expiring?days=90") return { items: [], total: 0 };
    if (path.startsWith("/assets/qualifications")) return { items: [], total: 0 };
    if (path === "/companies/c1/bids?page_size=10") return { items: [], total: 0 };
    if (path === "/companies/c1/profile") return profile;
    if (path === "/companies/c1/bids/sync" && init.method === "POST") return sync;
    if (path === "/company-intel/watchlist") return [];
    throw new Error(`unexpected path: ${path}`);
  });
}

describe("AssetsPage 上游状态", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("企业概况状态显示中文，不暴露后端枚举", async () => {
    mockBase({
      status: "unavailable",
      company_id: "c1",
      company_name: "测试企业",
      source: "keeprisk",
      fetched_at: "2026-12-15T00:00:00Z",
      order_no: null,
      charged: false,
      total: 0,
      entries: [],
      warnings: [],
      error: { code: "unavailable", message: "企业概况暂不可用" },
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /工商自检/ }));
    fireEvent.click(screen.getByRole("button", { name: "查询企业概况" }));

    expect(await screen.findByText("不可用")).toBeTruthy();
    expect(screen.getByText(/数据源返回 不可用/)).toBeTruthy();
    expect(screen.queryByText("unavailable")).toBeNull();
  });

  it("历史同步结果状态显示中文", async () => {
    mockBase(null, {
      company_id: "c1",
      company_name: "测试企业",
      upserted: 2,
      results: [
        {
          role: "winner",
          status: "ok",
          fetched: 2,
          upserted: 2,
          order_no: null,
          charged: false,
          warnings: [],
          error: null,
        },
      ],
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /工商自检/ }));
    fireEvent.click(screen.getByRole("button", { name: "同步中标历史" }));

    await waitFor(() => expect(screen.getByText(/同步完成（成功）/)).toBeTruthy());
    expect(screen.queryByText(/同步完成（ok）/)).toBeNull();
  });

  it("资产来源显示中文，不暴露 manual / import", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/companies") return [COMPANY];
      if (path === "/org-units/tree") return [];
      if (path === "/assets/expiring?days=90") return { items: [], total: 0 };
      if (path.startsWith("/assets/qualifications")) {
        return {
          items: [
            {
              id: "a1",
              kind: "qualifications",
              name: "集成资质",
              level: "二级",
              cert_no: "SEC-001",
              valid_to: "2027-01-01",
              source: "manual",
              org_unit_id: null,
            },
            {
              id: "a2",
              kind: "qualifications",
              name: "涉密资质",
              level: "乙级",
              cert_no: "SEC-002",
              valid_to: "2027-01-01",
              source: "import",
              org_unit_id: null,
            },
          ],
          total: 2,
        };
      }
      if (path === "/company-intel/watchlist") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();
    expect((await screen.findAllByText("集成资质")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("手工录入").length).toBeGreaterThan(0);
    expect(screen.getAllByText("批量导入").length).toBeGreaterThan(0);
    expect(screen.queryByText("manual")).toBeNull();
    expect(screen.queryByText("import")).toBeNull();
  });

  it("台账窄屏以卡片展示并可编辑", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/companies") return [COMPANY];
      if (path === "/org-units/tree") return [];
      if (path === "/assets/expiring?days=90") return { items: [], total: 0 };
      if (path === "/assets/qualifications?company_id=c1") {
        return {
          items: [
            {
              id: "a1",
              kind: "qualifications",
              name: "集成资质",
              level: "二级",
              cert_no: "SEC-001",
              issuer: "住建厅",
              valid_to: "2027-01-01",
              source: "manual",
              org_unit_id: null,
            },
          ],
          total: 1,
        };
      }
      if (path === "/company-intel/watchlist") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();

    const cards = await screen.findByRole("region", { name: "资产台账卡片" });
    expect(within(cards).getByText("集成资质")).toBeInTheDocument();
    expect(within(cards).getByText(/明细：二级 · SEC-001 · 住建厅/)).toBeInTheDocument();
    expect(within(cards).getByText(/时间：2027-01-01/)).toBeInTheDocument();
    expect(within(cards).getByText("企业共享")).toBeInTheDocument();
    expect(within(cards).getByText("手工录入")).toBeInTheDocument();

    fireEvent.click(within(cards).getByRole("button", { name: "编辑" }));
    expect(await screen.findByDisplayValue("集成资质")).toBeInTheDocument();
  });

  it("演示资产来源显示演示数据，不暴露 demo", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/companies") return [COMPANY];
      if (path === "/org-units/tree") return [];
      if (path === "/assets/expiring?days=90") return { items: [], total: 0 };
      if (path === "/assets/qualifications?company_id=c1") {
        return {
          items: [
            {
              id: "a1",
              kind: "qualifications",
              name: "演示资质",
              level: "二级",
              cert_no: "DEMO-001",
              valid_to: "2027-12-31",
              source: "demo",
              org_unit_id: null,
            },
          ],
          total: 1,
        };
      }
      if (path === "/company-intel/watchlist") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();

    const cards = await screen.findByRole("region", { name: "资产台账卡片" });
    expect(within(cards).getByText("演示数据")).toBeInTheDocument();
    expect(screen.queryByText("demo")).toBeNull();
  });

  it("中标历史表保留最小表宽与短列不换行", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/companies") return [COMPANY];
      if (path === "/org-units/tree") return [];
      if (path === "/assets/expiring?days=90") return { items: [], total: 0 };
      if (path === "/assets/qualifications?company_id=c1") return { items: [], total: 0 };
      if (path === "/companies/c1/bids?page_size=10") {
        return {
          items: [
            {
              id: "b1",
              company_id: "c1",
              role: "winner",
              title: "某政务云项目中标公告",
              project_name: null,
              project_code: null,
              buyer: null,
              agency: null,
              winner: null,
              budget_amount: null,
              win_bid_amount: "1200000",
              publish_at: "2026-12-01T00:00:00Z",
              info_type: "award",
              source_url: null,
            },
          ],
          total: 1,
        };
      }
      if (path === "/company-intel/watchlist") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /工商自检/ }));
    const table = (await screen.findByText("某政务云项目中标公告")).closest(
      "table",
    ) as HTMLTableElement;
    expect(table).toHaveClass("min-w-[520px]");
    const historyCard = screen.getByText("投标/中标历史").closest("div.rounded-xl");
    expect(historyCard).toHaveClass("min-w-0");
    expect(historyCard?.parentElement).toHaveClass("2xl:grid-cols-2");
    for (const header of within(table).getAllByRole("columnheader")) {
      expect(header).toHaveClass("whitespace-nowrap");
    }
    const cells = within(within(table).getAllByRole("row")[1]).getAllByRole("cell");
    expect(cells[0]).toHaveClass("whitespace-nowrap"); // 日期
    expect(cells[1]).not.toHaveClass("whitespace-nowrap"); // 标题允许换行
    expect(cells[2]).toHaveClass("whitespace-nowrap"); // 角色
    expect(cells[3]).toHaveClass("whitespace-nowrap"); // 金额
  });
});
