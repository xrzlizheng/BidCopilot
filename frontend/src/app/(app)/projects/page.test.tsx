import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import ProjectsPage from "./page";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProjectsPage />
    </QueryClientProvider>,
  );
}

describe("ProjectsPage 新建项目对话框", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    push.mockReset();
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
      if (path === "/projects") return [];
      if (path === "/analytics/bid-results") {
        return { summary: { won: 0, lost: 0 }, by_loss_reason: [] };
      }
      if (path === "/companies") return [];
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("初始聚焦名称输入框，Tab 循环，Escape 关闭后焦点回到新建项目按钮", async () => {
    renderPage();
    const trigger = await screen.findByRole("button", { name: /新建项目/ });
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "新建投标项目" });
    const close = within(dialog).getByRole("button", { name: "关闭" });
    const cancel = within(dialog).getByRole("button", { name: "取消" });
    const nameInput = within(dialog).getByPlaceholderText("如：某市政务云系统集成项目");
    await waitFor(() => expect(document.activeElement).toBe(nameInput));

    cancel.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(cancel);

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "新建投标项目" })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });
  });

  it("展示在投项目已逾期徽标并支持关键词与状态筛选", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/projects") {
        return [
          {
            id: "p-overdue",
            name: "已逾期政务云项目",
            code: "PRJ-OVER-01",
            buyer: "甲市大数据局",
            status: "active",
            bid_deadline: "2020-01-01T00:00:00Z",
            decision_status: "Go",
            source_industry: ["软件和信息技术服务业"],
            created_at: "2026-01-01T00:00:00Z",
          },
          {
            id: "p-won",
            name: "已中标校园网项目",
            code: "PRJ-WON-02",
            buyer: "乙市教育局",
            status: "won",
            bid_deadline: "2020-01-01T00:00:00Z",
            decision_status: "Go",
            source_industry: ["软件和信息技术服务业"],
            created_at: "2026-01-02T00:00:00Z",
          },
        ];
      }
      if (path === "/analytics/bid-results") {
        return { summary: { won: 1, lost: 0, cancelled: 0, total: 1, win_rate: 100, win_amount: 100000 }, by_loss_reason: [] };
      }
      if (path === "/companies") return [];
      throw new Error(`unexpected path: ${path}`);
    });

    renderPage();
    expect((await screen.findAllByText("已逾期政务云项目")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("已逾期").length).toBeGreaterThan(0);

    // 按状态筛选为“已中标”：仅保留乙市教育局项目，已逾期项目消失
    fireEvent.change(screen.getByLabelText("按状态筛选项目"), { target: { value: "won" } });
    expect(screen.queryByText("已逾期政务云项目")).toBeNull();
    expect(screen.getAllByText("已中标校园网项目").length).toBeGreaterThan(0);

    // 重置状态后按采购人关键词筛选
    fireEvent.change(screen.getByLabelText("按状态筛选项目"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("搜索项目名称、编号或采购人"), {
      target: { value: "大数据局" },
    });
    expect(screen.getAllByText("已逾期政务云项目").length).toBeGreaterThan(0);
    expect(screen.queryByText("已中标校园网项目")).toBeNull();
  });

  it("无 project:read 权限时不发起项目与复盘请求，直接提示无权限", async () => {
    useAuthStore.getState().setSession("token", {
      id: "u-plat",
      tenant_id: "t-plat",
      email: "plat@example.com",
      display_name: "平台管理员",
      roles: ["platform_admin"],
      permissions: ["platform:*", "audit:read"],
      tenant_name: "平台运营中心",
    });

    renderPage();
    expect(await screen.findByText(/当前账号没有投标项目查看权限/)).toBeInTheDocument();
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
