import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { ConfirmProvider } from "@/components/confirm-dialog";
import { useAuthStore } from "@/lib/auth-store";
import type { OpportunityBuyerIntel } from "@/lib/types";
import { BuyerIntelCard } from "./buyer-intel-card";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const DATA: OpportunityBuyerIntel = {
  id: "b1",
  opportunity_id: "o1",
  buyer_name: "测试采购人",
  status: "rate_limited",
  rows_fetched: 0,
  recent_wins_12m: 0,
  top_winners: [],
  existing_suppliers: [],
  winner_rows: [],
  synced_at: null,
  snapshot_ref: null,
  gateway_order_no: null,
  charged: false,
  error_code: "RATE_LIMITED",
  error_message: null,
  created_at: "2026-12-15T00:00:00Z",
};

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <BuyerIntelCard opportunityId="o1" buyer="测试采购人" />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe("BuyerIntelCard 上游状态", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockResolvedValue(DATA);
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["opportunity:read"],
      tenant_name: "演示企业",
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("上游状态显示中文释义，错误码保留供诊断", async () => {
    renderCard();
    expect((await screen.findAllByText(/请求限流/)).length).toBeGreaterThan(0);
    expect(screen.getByText((_, element) => element?.textContent === "上游返回 RATE_LIMITED：请求限流")).toBeInTheDocument();
    expect(screen.queryByText("上游状态 rate_limited")).toBeNull();
  });

  it("中标情报表保留最小表宽与短列不换行", async () => {
    const winner = {
      winner: "某科技有限公司",
      wins: 3,
      latest_at: "2026-12-01T00:00:00Z",
      total_amount: "1280000",
      tracked: true,
      competitor_noted: true,
    };
    vi.mocked(apiFetch).mockResolvedValue({
      ...DATA,
      status: "ok",
      rows_fetched: 2,
      recent_wins_12m: 4,
      top_winners: [
        winner,
        {
          winner: "另一家科技有限公司",
          wins: 1,
          latest_at: "2026-11-01T00:00:00Z",
          total_amount: "500000",
          tracked: false,
          competitor_noted: false,
        },
      ],
      existing_suppliers: [winner],
      synced_at: "2026-12-16T00:00:00Z",
    });
    renderCard();

    const table = (await screen.findByText("某科技有限公司")).closest("table") as HTMLTableElement;
    expect(table).toHaveClass("min-w-[560px]");
    for (const header of within(table).getAllByRole("columnheader")) {
      expect(header).toHaveClass("whitespace-nowrap");
    }
    const cells = within(within(table).getAllByRole("row")[1]).getAllByRole("cell");
    expect(cells[0]).not.toHaveClass("whitespace-nowrap"); // 中标厂商可换行
    expect(cells[1]).toHaveClass("whitespace-nowrap"); // 中标次数
    expect(cells[2]).toHaveClass("whitespace-nowrap"); // 最近中标
    expect(cells[3]).toHaveClass("whitespace-nowrap"); // 累计中标额
    expect(cells[4]).not.toHaveClass("whitespace-nowrap"); // 标记徽标可换行
  });
});
