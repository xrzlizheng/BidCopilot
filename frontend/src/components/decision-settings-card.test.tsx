import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { DecisionSettingsCard } from "./decision-settings-card";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

const SETTINGS = {
  weights: { qualification: 25, economics: 20, cost: 15, risk: 15, resource: 10, competition: 15 },
  thresholds: { invest_min: 70, pending_min: 50 },
  cost_model: { direct_rate: null, indirect_rate: null, tax_rate: null, person_day_rate: null },
  reminders: { enabled: true, offsets: [7, 3, 1], buffer_days: 2 },
  source: {
    weights: "tool-default",
    thresholds: "tool-default",
    cost_model: "missing",
    reminders: "tool-default",
  },
};

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DecisionSettingsCard />
    </QueryClientProvider>,
  );
}

describe("DecisionSettingsCard 来源标签", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["tenant:settings:manage"],
      tenant_name: "演示投标企业",
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("成本模型未配置时来源显示未校准，不暴露 missing", async () => {
    vi.mocked(apiFetch).mockResolvedValue(SETTINGS);
    renderCard();

    expect(await screen.findByText("来源 未校准")).toBeInTheDocument();
    expect(screen.queryByText("来源 missing")).toBeNull();
    expect(screen.getByText(/权重\/阈值使用工具默认/)).toBeInTheDocument();
    expect(screen.queryByText(/tool-default/)).toBeNull();
  });

  it("租户自定义成本模型时来源显示企业自定义", async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      ...SETTINGS,
      source: { ...SETTINGS.source, cost_model: "tenant-setting" },
    });
    renderCard();

    expect(await screen.findByText("来源 企业自定义")).toBeInTheDocument();
    expect(screen.queryByText("来源 tenant-setting")).toBeNull();
  });
});
