import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import type { AuditVerify } from "@/lib/types";
import AuditPage from "./page";

const searchParams = new URLSearchParams();
const router = { push: vi.fn(), replace: vi.fn() };

vi.mock("next/navigation", () => ({
  usePathname: () => "/audit",
  useRouter: () => router,
  useSearchParams: () => searchParams,
}));

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AuditPage />
    </QueryClientProvider>,
  );
}

describe("AuditPage 校验状态", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    router.push.mockReset();
    router.replace.mockReset();
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/audit/events")) {
        return { items: [], total: 0, unfiltered_total: 0 };
      }
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("重新校验时显示 loading，并清除上次成功结果", async () => {
    let resolveSecond!: (value: AuditVerify) => void;
    const second = new Promise<AuditVerify>((resolve) => {
      resolveSecond = resolve;
    });
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/audit/events")) {
        return { items: [], total: 0, unfiltered_total: 0 };
      }
      if (path === "/audit/verify") {
        return vi.mocked(apiFetch).mock.calls.filter(([url]) => url === "/audit/verify").length === 1
          ? { valid: true, events: 4, first_bad_seq: null, missing_seqs: [] }
          : second;
      }
      throw new Error(`unexpected path: ${path}`);
    });

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "验证哈希链" }));
    expect(await screen.findByText(/哈希链完整/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "验证哈希链" }));
    expect(await screen.findByText(/正在校验哈希链/)).toBeInTheDocument();
    expect(screen.queryByText(/哈希链完整/)).not.toBeInTheDocument();

    resolveSecond({
      valid: false,
      events: 4,
      first_bad_seq: 4,
      missing_seq_ranges: [[2, 3]],
      missing_seqs: [2, 3],
      missing_seqs_truncated: false,
    });
    expect(await screen.findByText(/哈希链校验失败/)).toBeInTheDocument();
    expect(screen.getByText(/缺失 seq=2–3/)).toBeInTheDocument();
  });

  it("网络错误显示为校验未完成，而不是链已损坏", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/audit/events")) {
        return { items: [], total: 0, unfiltered_total: 0 };
      }
      if (path === "/audit/verify") throw new Error("网络连接失败");
      throw new Error(`unexpected path: ${path}`);
    });

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "验证哈希链" }));

    expect(await screen.findByText(/校验未完成/)).toBeInTheDocument();
    expect(screen.getByText(/服务暂时不可用/)).toBeInTheDocument();
    expect(screen.getByText(/网络连接失败/)).toBeInTheDocument();
    expect(screen.queryByText(/哈希链校验失败/)).not.toBeInTheDocument();
  });

  it("取消校验后显示已取消，不显示服务故障", async () => {
    const request = { signal: null as AbortSignal | null };
    vi.mocked(apiFetch).mockImplementation((path: string, init: RequestInit = {}) => {
      if (path.startsWith("/audit/events")) {
        return Promise.resolve({ items: [], total: 0, unfiltered_total: 0 });
      }
      if (path === "/audit/verify") {
        return new Promise((_resolve, reject) => {
          request.signal = init.signal ?? null;
          request.signal?.addEventListener(
            "abort",
            () => {
              const error = new Error("校验已取消");
              error.name = "AbortError";
              reject(error);
            },
            { once: true },
          );
        });
      }
      return Promise.reject(new Error(`unexpected path: ${path}`));
    });

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "验证哈希链" }));
    expect(await screen.findByText(/正在校验哈希链/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "取消校验" }));
    expect(await screen.findByText(/校验已取消/)).toBeInTheDocument();
    expect(request.signal?.aborted).toBe(true);
    expect(screen.queryByText(/校验未完成/)).not.toBeInTheDocument();
    expect(screen.queryByText(/哈希链校验失败/)).not.toBeInTheDocument();
  });

  it("审计动作与资源类型显示中文，展开后仍可看到原始码", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/audit/events")) {
        return {
          items: [
            {
              id: "e1",
              seq: 12,
              tenant_id: "t1",
              target_tenant_id: null,
              actor_id: "u1",
              action: "project.status.change",
              resource_type: "bid_project",
              resource_id: "abcdef12-3456-7890-abcd-ef1234567890",
              data: {},
              created_at: "2026-12-15T00:00:00Z",
            },
          ],
          total: 1,
          unfiltered_total: 1,
          actors: {
            u1: { email: "a@example.com", display_name: "演示管理员", status: "active" },
          },
        };
      }
      throw new Error(`unexpected path: ${path}`);
    });

    renderPage();

    await screen.findByRole("table");
    expect(screen.getAllByText("变更项目状态").length).toBeGreaterThan(0);
    expect(screen.getAllByText("投标项目").length).toBeGreaterThan(0);
    // 默认只显示中文标签；原始码通过 title 与展开行保留
    expect(screen.queryByText("project.status.change")).toBeNull();
    expect(screen.queryByText("bid_project")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "变更项目状态" }));
    expect(screen.getByText(/动作 project\.status\.change/)).toBeInTheDocument();
    expect(screen.getByText(/资源 投标项目（bid_project）/)).toBeInTheDocument();
    // 窄屏无法悬停：展开行必须能看到操作人邮箱，重名/核对账号时才认得出是谁。
    const expandedLine = screen.getByText(/动作 project\.status\.change/).closest("p");
    expect(expandedLine?.textContent).toContain("操作人 演示管理员（a@example.com）");
  });

  it("无操作人的事件显示系统，资源类型可用中文下拉筛选", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/audit/events")) {
        return {
          items: [
            {
              id: "e2",
              seq: 3,
              tenant_id: "t1",
              target_tenant_id: null,
              actor_id: null,
              action: "auth.login",
              resource_type: "bid_project",
              resource_id: null,
              data: {},
              created_at: "2026-12-15T00:00:00Z",
            },
          ],
          total: 1,
          unfiltered_total: 1,
          actors: {},
        };
      }
      throw new Error(`unexpected path: ${path}`);
    });

    renderPage();

    expect(await screen.findByText("系统")).toBeInTheDocument();
    expect(screen.queryByText("system")).toBeNull();
    const select = screen.getByRole("combobox", { name: "按资源类型过滤" });
    expect(screen.getByRole("option", { name: "投标项目" })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "bid_project" } });
    await waitFor(() => {
      expect(vi.mocked(apiFetch)).toHaveBeenCalledWith(
        expect.stringContaining("resource_type=bid_project"),
      );
    });
  });

  it("动作筛选提供中文选项与按模块前缀筛选", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/audit/events")) {
        return {
          items: [
            {
              id: "e3",
              seq: 4,
              tenant_id: "t1",
              target_tenant_id: null,
              actor_id: "u1",
              action: "project.readiness.init",
              resource_type: "bid_project",
              resource_id: null,
              data: {},
              created_at: "2026-12-15T00:00:00Z",
            },
          ],
          total: 1,
          unfiltered_total: 1,
          actors: {
            u1: { email: "a@example.com", display_name: "演示管理员", status: "active" },
          },
        };
      }
      throw new Error(`unexpected path: ${path}`);
    });

    renderPage();

    await screen.findByRole("table");
    const select = await screen.findByRole("combobox", { name: "按动作过滤" });
    expect(screen.getByRole("option", { name: "初始化交标自查" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "全部项目动作" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "project.readiness.init" })).toBeNull();

    fireEvent.change(select, { target: { value: "project.readiness.init" } });
    await waitFor(() => {
      expect(vi.mocked(apiFetch)).toHaveBeenCalledWith(
        expect.stringContaining("action=project.readiness.init"),
      );
    });

    fireEvent.change(select, { target: { value: "project." } });
    await waitFor(() => {
      expect(vi.mocked(apiFetch)).toHaveBeenCalledWith(expect.stringContaining("action=project."));
    });
  });

  it("窄屏展开行可点操作人按成员筛选", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.startsWith("/audit/events")) {
        return {
          items: [
            {
              id: "e4",
              seq: 5,
              tenant_id: "t1",
              target_tenant_id: null,
              actor_id: "u1",
              action: "auth.login",
              resource_type: "user",
              resource_id: null,
              data: {},
              created_at: "2026-12-15T00:00:00Z",
            },
          ],
          total: 1,
          unfiltered_total: 1,
          actors: {
            u1: { email: "a@example.com", display_name: "演示管理员", status: "active" },
          },
        };
      }
      throw new Error(`unexpected path: ${path}`);
    });

    renderPage();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    const actorButtons = screen.getAllByRole("button", { name: "演示管理员" });
    expect(actorButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(actorButtons[actorButtons.length - 1]);

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(expect.stringContaining("actor_id=u1"), {
        scroll: false,
      });
    });
    expect(await screen.findByText(/操作人：演示管理员/)).toBeInTheDocument();
  });
});
