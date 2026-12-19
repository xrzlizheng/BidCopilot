import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import ContractsPage from "./page";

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

vi.mock("@/components/contract-lifecycle-panel", () => ({
  ContractLifecyclePanel: () => <div>合同面板</div>,
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ContractsPage />
    </QueryClientProvider>,
  );
}

describe("ContractsPage 新建合同表单", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["project:read", "project:write"],
      tenant_name: "演示投标企业",
    });
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/contract-records")) {
        return { items: [], total: 0, limit: 100, offset: 0 };
      }
      if (path === "/projects") {
        return [
          { id: "p1", name: "某政务云项目", buyer: "某采购人", status: "active" },
          { id: "p2", name: "某运维项目", buyer: "某单位", status: "active" },
        ];
      }
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("空表单提交时，错误提示位于固定底部操作区，而不是滚动区尾部", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /新建合同/ }));

    const dialog = screen.getByRole("dialog", { name: "新建合同" });
    fireEvent.click(within(dialog).getByRole("button", { name: "创建合同" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("请选择关联投标项目");
    const footer = screen.getByRole("region", { name: "合同创建操作" });
    expect(within(footer).getByRole("alert")).toBe(alert);
  });

  it("Tab 与 Shift+Tab 在抽屉内循环，Escape 关闭后焦点回到触发按钮", async () => {
    renderPage();
    const trigger = await screen.findByRole("button", { name: /新建合同/ });
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "新建合同" });
    const close = within(dialog).getByRole("button", { name: "关闭" });
    const cancel = within(dialog).getByRole("button", { name: "取消" });
    await waitFor(() => {
      expect(document.activeElement).toHaveAttribute("id", "contract-project-search");
    });

    // 最后一个控件再 Tab，应回到抽屉内第一个控件，而不是逃到背景页面。
    cancel.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(close);

    // 第一个控件 Shift+Tab，应回到最后一个控件。
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(cancel);

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "新建合同" })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });
  });

  it("状态筛选无记录时显示筛选空态，并可清除筛选", async () => {
    renderPage();
    const filter = await screen.findByLabelText("按合同状态筛选");
    fireEvent.change(filter, { target: { value: "active" } });

    expect(await screen.findByText("当前筛选条件下没有合同记录。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(filter).toHaveValue("all");
    expect(await screen.findByText(/暂无合同台账记录/)).toBeTruthy();
  });

  it("合同详情容器加 min-w-0，防止宽表撑破窄屏网格", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/contract-records")) {
        return {
          items: [
            {
              id: "r1",
              project_id: "p1",
              contract_no: "HT-1",
              title: "某政务云运维合同",
              party_a: "某市大数据局",
              party_b: "测试科技有限公司",
              currency: "CNY",
              amount: "1000.00",
              status: "draft",
              expiry_date: null,
            },
          ],
          total: 1,
          limit: 100,
          offset: 0,
        };
      }
      if (path === "/projects") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();

    await screen.findByText("某政务云运维合同");
    const detail = document.getElementById("contract-detail");
    expect(detail).not.toBeNull();
    expect(detail).toHaveClass("min-w-0");
  });
});
