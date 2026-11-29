import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmProvider } from "@/components/confirm-dialog";
import { apiFetch } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { IntelWatchlistPanel } from "./intel-watchlist-panel";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

const WATCH_ITEM = {
  id: "w1",
  ent_name: "示例科技有限公司",
  label: "示例采购人",
  sections: "enforced",
  active: true,
  last_checked_at: null,
  last_status: null,
  last_error: null,
  last_digest: null,
  created_at: "2026-11-28T00:00:00Z",
};

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <IntelWatchlistPanel companyName="另一家企业" />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe("IntelWatchlistPanel", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockResolvedValue([WATCH_ITEM]);
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
    vi.mocked(apiFetch).mockReset();
  });

  it("hides mutation controls when user lacks asset:write", async () => {
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "eng@example.com",
      display_name: "标书工程师",
      roles: ["bid_engineer"],
      permissions: ["asset:read"],
      tenant_name: "测试企业",
    });

    renderPanel();
    await screen.findByText("示例采购人");
    expect(screen.queryByRole("button", { name: /监控当前主体/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /立即检查/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /停用/ })).toBeNull();
  });

  it("renders mutation controls when user has asset:write", async () => {
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "admin@example.com",
      display_name: "管理员",
      roles: ["tenant_admin"],
      permissions: ["asset:*"],
      tenant_name: "测试企业",
    });

    renderPanel();
    await screen.findByText("示例采购人");
    expect(screen.getByRole("button", { name: /监控当前主体/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /立即检查/ })).toBeInTheDocument();
  });
});
