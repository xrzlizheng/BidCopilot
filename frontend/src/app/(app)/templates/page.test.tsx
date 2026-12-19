import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import TemplatesPage from "./page";

vi.mock("@/lib/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { permissions: string[] } }) => unknown) =>
    selector({ user: { permissions: [] } }),
  hasPermission: () => false,
}));

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TemplatesPage />
    </QueryClientProvider>,
  );
}

describe("TemplatesPage 技能状态", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/knowledge-packs" || path === "/projects") return [];
      if (path === "/skills") {
        return [
          { code: "outline", name: "生成大纲", category: "generation", status: "ready", description: "按招标文件生成章节骨架" },
          { code: "future", name: "未来能力", category: "generation", status: "planned", description: "尚未开放" },
        ];
      }
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("技能目录状态显示中文，不暴露后端枚举", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /技能目录/ }));
    expect(await screen.findByText("可用")).toBeInTheDocument();
    expect(screen.getByText("规划中")).toBeInTheDocument();
    expect(screen.queryByText("ready")).toBeNull();
    expect(screen.queryByText("planned")).toBeNull();
  });
});
