import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import PoliciesPage from "./page";

vi.mock("@/lib/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { permissions: string[] } }) => unknown) =>
    selector({ user: { permissions: ["project:approve"] } }),
  hasPermission: () => true,
}));

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PoliciesPage />
    </QueryClientProvider>,
  );
}

describe("PoliciesPage 规则类型", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockResolvedValue([
      {
        rule_id: "dark-cover",
        name: "暗标封面检查",
        category: "dark_bid",
        type: "HARD",
        default_severity: "high",
        effective_severity: "high",
        enabled: true,
        overridden: false,
      },
      {
        rule_id: "format-font",
        name: "字体格式建议",
        category: "format",
        type: "SOFT",
        default_severity: "low",
        effective_severity: "low",
        enabled: true,
        overridden: false,
      },
    ]);
  });

  afterEach(() => {
    cleanup();
  });

  it("规则类型显示中文，不暴露后端枚举", async () => {
    renderPage();
    expect(await screen.findByText("硬性规则")).toBeInTheDocument();
    expect(screen.getByText("提示规则")).toBeInTheDocument();
    expect(screen.queryByText("HARD")).toBeNull();
    expect(screen.queryByText("SOFT")).toBeNull();
  });
});
