import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import AccessGovernancePage from "./page";

vi.mock("@/lib/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { permissions: string[] } }) => unknown) =>
    selector({ user: { permissions: ["audit:read", "user:manage"] } }),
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
      <AccessGovernancePage />
    </QueryClientProvider>,
  );
}

const REQUEST = {
  id: "r1",
  resource_type: "knowledge_base",
  resource_id: "d1",
  requester_id: "u1",
  approver_id: null,
  reason: "投标文件编制需要调阅",
  status: "pending",
  requested_minutes: 30,
  expires_at: null,
  decided_at: null,
  created_at: "2026-12-15T00:00:00Z",
};

describe("AccessGovernancePage 调阅申请状态", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/compliance/access-requests") {
        return [
          REQUEST,
          { ...REQUEST, id: "r2", status: "approved", resource_type: "knowledge_pack" },
          { ...REQUEST, id: "r3", status: "denied" },
        ];
      }
      if (path === "/compliance/personal-resources") return [];
      if (path === "/org-units/tree" || path === "/users" || path === "/roles" || path === "/asset-field-policies") return [];
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("申请状态显示中文，不暴露后端枚举", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /调阅与交接/ }));
    expect(await screen.findByText(/待审批/)).toBeInTheDocument();
    expect(screen.getByText(/已批准/)).toBeInTheDocument();
    expect(screen.getByText(/已拒绝/)).toBeInTheDocument();
    expect(screen.getByText(/知识库 · 待审批/)).toBeInTheDocument();
    expect(screen.getByText(/知识模板 · 已批准/)).toBeInTheDocument();
    expect(screen.queryByText(/knowledge_base/)).not.toBeInTheDocument();
    expect(screen.queryByText(/knowledge_pack/)).not.toBeInTheDocument();
    expect(screen.queryByText("pending")).not.toBeInTheDocument();
    expect(screen.queryByText("approved")).not.toBeInTheDocument();
    expect(screen.queryByText("denied")).not.toBeInTheDocument();
  });

  it("角色作用域显示中文，不暴露后端枚举", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/roles") {
        return [
          {
            id: "role1",
            code: "reviewer",
            name: "复核员",
            permissions: ["project:read"],
            scope_types: ["tenant", "org_unit"],
            is_system: false,
          },
        ];
      }
      if (path === "/compliance/access-requests" || path === "/compliance/personal-resources") return [];
      if (path === "/org-units/tree" || path === "/users" || path === "/asset-field-policies") return [];
      throw new Error(`unexpected path: ${path}`);
    });

    renderPage();
    expect(await screen.findByText("企业级")).toBeInTheDocument();
    expect(screen.getAllByText("部门级").length).toBeGreaterThan(0);
    expect(screen.queryByText("tenant")).toBeNull();
    expect(screen.queryByText("org_unit")).toBeNull();
  });

  it("个人资源状态与密级显示中文，不暴露后端枚举", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/compliance/access-requests") return [];
      if (path === "/compliance/personal-resources") {
        return [
          {
            id: "r1",
            resource_type: "knowledge_base",
            name: "个人知识库",
            owner_email: "a@example.com",
            owner_status: "active",
            classification: "internal",
            document_count: 2,
            size_bytes: 2048,
            version: null,
          },
          {
            id: "r2",
            resource_type: "knowledge_pack",
            name: "个人模板",
            owner_email: "b@example.com",
            owner_status: "orphaned",
            classification: "confidential",
            document_count: 0,
            size_bytes: 0,
            version: 2,
          },
        ];
      }
      if (path === "/org-units/tree" || path === "/users" || path === "/roles" || path === "/asset-field-policies") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /调阅与交接/ }));

    expect(await screen.findByText("正常")).toBeInTheDocument();
    expect(screen.getByText("待移交")).toBeInTheDocument();
    expect(screen.getByText("内部")).toBeInTheDocument();
    expect(screen.getByText("机密")).toBeInTheDocument();
    expect(screen.queryByText("active")).toBeNull();
    expect(screen.queryByText("orphaned")).toBeNull();
    expect(screen.queryByText("internal")).toBeNull();
    expect(screen.queryByText("confidential")).toBeNull();
  });

  it("字段策略的密级与脱敏策略显示中文", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/asset-field-policies") {
        return [
          {
            id: "p1",
            resource_type: "qualifications",
            field_name: "cert_no",
            min_clearance: "confidential",
            mask_strategy: "mask",
          },
        ];
      }
      if (path === "/compliance/access-requests" || path === "/compliance/personal-resources") return [];
      if (path === "/org-units/tree" || path === "/users" || path === "/roles") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /字段策略/ }));

    expect(await screen.findByText(/≥ 机密 · 掩码/)).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "机密" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "掩码" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "confidential" })).toBeNull();
    expect(screen.queryByRole("option", { name: "mask" })).toBeNull();
  });
});
