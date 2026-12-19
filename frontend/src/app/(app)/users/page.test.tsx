import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import UsersPage from "./page";

vi.mock("@/lib/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) =>
    selector({ user: { id: "u1" } }),
}));

vi.mock("@/components/confirm-dialog", () => ({
  useConfirm: () => vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

const USERS = [
  {
    id: "u1",
    email: "admin@example.com",
    display_name: "演示管理员",
    status: "active",
    roles: ["tenant_admin"],
    last_login_at: "2026-12-16T02:00:00Z",
    created_at: "2026-12-01T00:00:00Z",
  },
  {
    id: "u2",
    email: "bid@example.com",
    display_name: "投标工程师",
    status: "disabled",
    roles: ["bid_engineer"],
    last_login_at: null,
    created_at: "2026-12-02T00:00:00Z",
  },
];

const ROLES = [
  { code: "tenant_admin", name: "企业管理员", permissions: [] },
  { code: "bid_engineer", name: "投标工程师", permissions: [] },
];

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <UsersPage />
    </QueryClientProvider>,
  );
}

describe("UsersPage 用户表窄屏适配", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/users") return USERS;
      if (path === "/roles") return ROLES;
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => cleanup());

  it("用户表保留最小表宽与单行短字段，避免窄屏挤压", async () => {
    renderPage();

    const table = (await screen.findByText("演示管理员")).closest("table") as HTMLTableElement;
    expect(table).toHaveClass("min-w-[700px]");
    for (const header of within(table).getAllByRole("columnheader")) {
      expect(header).toHaveClass("whitespace-nowrap");
    }

    const firstRow = within(table).getAllByRole("row")[1];
    const cells = within(firstRow).getAllByRole("cell");
    expect(cells[2]).toHaveClass("whitespace-nowrap"); // 状态
    expect(cells[3]).toHaveClass("whitespace-nowrap"); // 最近登录
    expect(cells[4]).toHaveClass("whitespace-nowrap"); // 操作
    // 角色复选框允许换行，避免窄列把角色名挤成竖排
    expect(cells[1]).not.toHaveClass("whitespace-nowrap");
  });
});
