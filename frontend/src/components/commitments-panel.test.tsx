import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { CommitmentsPanel } from "./commitments-panel";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CommitmentsPanel projectId="p1" />
    </QueryClientProvider>,
  );
}

describe("CommitmentsPanel 来源标签", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("承诺来源显示中文，不暴露 manual / decision-card / quote", async () => {
    vi.mocked(apiFetch).mockResolvedValue([
      {
        id: "c1",
        kind: "price",
        label: "报价",
        value_text: "1000000 元",
        value_amount: "1000000",
        value_days: null,
        source: "manual",
        confirmed_at: null,
      },
      {
        id: "c2",
        kind: "schedule",
        label: "工期",
        value_text: "90 天",
        value_amount: null,
        value_days: 90,
        source: "decision-card",
        confirmed_at: null,
      },
      {
        id: "c3",
        kind: "warranty",
        label: "质保",
        value_text: "365 天",
        value_amount: null,
        value_days: 365,
        source: "quote",
        confirmed_at: null,
      },
    ]);
    renderPanel();

    expect(await screen.findByText("手工录入")).toBeInTheDocument();
    expect(screen.getByText("决策卡")).toBeInTheDocument();
    expect(screen.getByText("报价单")).toBeInTheDocument();
    expect(screen.queryByText("manual")).toBeNull();
    expect(screen.queryByText("decision-card")).toBeNull();
    expect(screen.queryByText("quote")).toBeNull();
  });

  it("承诺标题直接展示后端标签，不再重复拼接类型前缀", async () => {
    vi.mocked(apiFetch).mockResolvedValue([
      {
        id: "c1",
        kind: "price",
        label: "投标报价",
        value_text: "1000000 元",
        value_amount: "1000000",
        value_days: null,
        source: "quote",
        confirmed_at: null,
      },
      {
        id: "c2",
        kind: "schedule",
        label: "承诺工期",
        value_text: "90 天",
        value_amount: null,
        value_days: 90,
        source: "manual",
        confirmed_at: null,
      },
      {
        id: "c3",
        kind: "personnel",
        label: "拟派人员：张三",
        value_text: "张三",
        value_amount: null,
        value_days: null,
        source: "manual",
        confirmed_at: null,
      },
    ]);
    renderPanel();

    expect(await screen.findByText("投标报价")).toBeInTheDocument();
    expect(screen.getByText("承诺工期")).toBeInTheDocument();
    expect(screen.getByText("拟派人员：张三")).toBeInTheDocument();
    expect(screen.queryByText("报价：投标报价")).toBeNull();
    expect(screen.queryByText("工期：承诺工期")).toBeNull();
    expect(screen.queryByText("人员：拟派人员：张三")).toBeNull();
  });
});
