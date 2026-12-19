import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import DeliverySummaryPage from "./page";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DeliverySummaryPage params={{ id: "p1" }} />
    </QueryClientProvider>,
  );
}

describe("DeliverySummaryPage 时间展示", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockResolvedValue({
      project: {
        id: "p1",
        name: "测试项目",
        code: "P-001",
        buyer: "测试采购人",
        status: "active",
        bid_deadline: null,
      },
      brand: { name: "测试企业", logo_url: null },
      client: null,
      readiness: { total: 4, done: 2, pending: 1, blocked: 1, blocking_open: 1, completion_rate: 0.5 },
      template: { name: "标准模板", version: 1 },
      latest_receipt: {
        submitted_at: "2026-12-15T09:30:00Z",
        platform: "测试平台",
        receipt_no: "R-001",
        notes: null,
      },
      generated_at: "2026-12-14T18:00:01.420344Z",
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("生成时间与递交时间按北京时间展示", async () => {
    renderPage();
    expect(await screen.findByText(/生成于 2026-12-15 02:00:01/)).toBeInTheDocument();
    expect(screen.getByText(/递交时间 2026-12-15 17:30:00/)).toBeInTheDocument();
    expect(screen.getByText(/状态 在投/)).toBeInTheDocument();
  });
});
