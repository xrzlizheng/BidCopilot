import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { ConfirmProvider } from "@/components/confirm-dialog";
import { useAuthStore } from "@/lib/auth-store";
import type { ReadinessResponse } from "@/lib/types";
import { ReadinessPanel } from "./readiness-panel";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  apiFetchBlob: vi.fn(),
}));

const DATA: ReadinessResponse = {
  template: { code: "default", name: "默认清单", version: 1, description: "" },
  bid_deadline: null,
  internal_deadline: null,
  items: [
    {
      id: "i1",
      item_key: "qualification",
      template_code: "default",
      template_version: 1,
      category: "资格",
      label: "资质证书",
      source_type: "manual",
      rule_id: null,
      is_blocking: true,
      applicability: "required",
      evidence_required: true,
      status: "pending",
      owner_id: null,
      collaborator_ids: [],
      due_at: null,
      completed_at: null,
      evidence_refs: ["资质证书", "审计报告"],
      note: null,
      waived_reason: null,
      confirmed_by: null,
      confirmed_at: null,
      source_state: "fresh",
      synced_at: null,
      stage: "投标准备",
      sort_order: 1,
    },
  ],
  summary: {
    total: 1,
    done: 0,
    blocked: 0,
    pending: 1,
    not_applicable: 0,
    waived: 0,
    blocking_open: 1,
    completion_rate: 0,
  },
};

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <ReadinessPanel projectId="p1" />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe("ReadinessPanel 证据引用", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/readiness") && !init.method) return DATA;
      return {};
    });
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["project:write", "project:export"],
      tenant_name: "演示企业",
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("更新状态时保留已登记的多个证据引用", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "完成" }));
    await waitFor(() => {
      const call = vi.mocked(apiFetch).mock.calls.find(([path, init]) => path.includes("/readiness/i1") && init?.method === "PATCH");
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body)).evidence_refs).toEqual(["资质证书", "审计报告"]);
    });
  });

  it("手动输入的证据按中英文逗号与顿号拆分", async () => {
    renderPanel();
    const field = await screen.findByPlaceholderText("证据：文件名 / 链接 / 资产编号");
    fireEvent.change(field, { target: { value: "新证书，验收报告、保修承诺" } });
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    await waitFor(() => {
      const call = vi.mocked(apiFetch).mock.calls.find(([path, init]) => path.includes("/readiness/i1") && init?.method === "PATCH");
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body)).evidence_refs).toEqual(["新证书", "验收报告", "保修承诺"]);
    });
  });
});
