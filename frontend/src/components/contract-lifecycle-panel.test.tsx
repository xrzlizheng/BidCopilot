import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch, apiFetchBlob } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { ConfirmProvider } from "./confirm-dialog";
import { ContractLifecyclePanel } from "./contract-lifecycle-panel";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  apiFetchBlob: vi.fn(),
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

const DETAIL = {
  id: "r1",
  project_id: "p1",
  review_id: null,
  contract_no: "HT-2026-001",
  title: "某政务云运维合同",
  party_a: "某市大数据局",
  party_b: "投标人科技有限公司",
  signed_date: null,
  effective_date: "2026-11-01",
  expiry_date: "2027-10-31",
  amount: "1000000.00",
  currency: "CNY",
  status: "draft" as const,
  owner_id: null,
  created_by: "u1",
  draft_generated_at: "2026-10-28T10:00:00+00:00",
  draft_disclaimer: "机器生成草稿，需法务复核",
  expiry_reminded_at: null,
  created_at: "2026-10-28T09:00:00+00:00",
  draft: [
    {
      id: "c1",
      seq: 1,
      title: "合同价款（依据投标承诺）",
      text: "依据投标承诺，合同总价为人民币 1000000.00 元。",
      category: "price",
      source_json: { type: "bid_commitment", commitment_id: "cm1" },
    },
  ],
};

const LEDGER = {
  record_id: "r1",
  currency: "CNY",
  summary: {
    contract_amount: "1000000.00",
    invoice_total: "0.30",
    payment_total: "0.10",
    deposit_total: "0.00",
    retention_total: "0.00",
    outstanding: "0.20",
  },
  entries: [
    {
      id: "le1",
      record_id: "r1",
      entry_type: "invoice",
      amount: "0.10",
      occurred_on: "2026-11-02",
      note: "首期开票",
      voucher_ref: "FP-001",
      created_by: "u1",
      created_at: "2026-11-02T09:00:00+00:00",
    },
  ],
};

const CHANGES = {
  items: [
    {
      id: "ch1",
      record_id: "r1",
      change_type: "change",
      amount_before: "1000000.00",
      amount_after: "1200000.50",
      expiry_before: "2027-10-31",
      expiry_after: null,
      reason: "增加运维范围",
      approval_status: "pending",
      requested_by: "u1",
      approved_by: null,
      approved_at: null,
      created_at: "2026-10-29T09:00:00+00:00",
    },
  ],
};

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <ContractLifecyclePanel recordId="r1" />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe("ContractLifecyclePanel", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetchBlob).mockReset();
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["project:read", "project:write", "project:approve", "project:export"],
      tenant_name: "演示投标企业",
    });
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/ledger")) return LEDGER;
      if (path.endsWith("/changes")) return CHANGES;
      return DETAIL;
    });
    vi.mocked(apiFetchBlob).mockResolvedValue(new Blob(["xlsx-bytes"]));
    Object.defineProperty(URL, "createObjectURL", { value: vi.fn(() => "blob:mock"), writable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), writable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("renders master data, draft disclaimer, source tracing and ledger summary", async () => {
    renderPanel();

    await screen.findByText("某政务云运维合同");
    // 概览页签：主数据与草稿免责声明
    expect(screen.getByText("CNY 1,000,000.00")).toBeInTheDocument();
    expect(screen.getByText(/机器生成草稿，需法务复核/)).toBeInTheDocument();

    // 条款页签：草稿条款与来源追溯
    fireEvent.click(screen.getByRole("button", { name: /^条款/ }));
    expect(screen.getByText("合同价款（依据投标承诺）", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("来源：投标承诺")).toBeInTheDocument();

    // 履约页签：台账汇总
    fireEvent.click(screen.getByRole("button", { name: /^履约/ }));
    expect(screen.getByText("CNY 0.30")).toBeInTheDocument();
    expect(screen.getByText("CNY 0.20")).toBeInTheDocument();
    // 流水行金额与 KPI 同口径（带币种 + 两位小数），不能只显示裸数字 0.1
    expect(screen.getAllByText("CNY 0.10").length).toBeGreaterThan(1);
    // 保证金/质保金也要带币种，不能只有这一格没有单位
    expect(screen.getByText("CNY 0.00 / 0.00")).toBeInTheDocument();

    // 变更页签：变更记录
    fireEvent.click(screen.getByRole("button", { name: /^变更/ }));
    expect(screen.getByText("增加运维范围")).toBeInTheDocument();
  });

  it("submits draft for approval through POST and sends only the comment field", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "提交审批" }));

    await waitFor(() => {
      const call = vi
        .mocked(apiFetch)
        .mock.calls.find(
          ([path, init]) => path === "/contract-records/r1/submit" && init?.method === "POST",
        );
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ comment: null });
    });
  });

  it("exports ledger through authenticated blob request", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "导出台账（xlsx）" }));

    await waitFor(() => {
      expect(vi.mocked(apiFetchBlob)).toHaveBeenCalledWith("/contract-records/r1/export");
    });
    expect(document.querySelector('a[href*="/contract-records/r1/export"]')).toBeNull();
  });

  it("可以修改合同金额（变更增额后同步）", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "修改金额" }));

    const input = await screen.findByLabelText("合同金额");
    fireEvent.change(input, { target: { value: "1200000" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      const call = vi
        .mocked(apiFetch)
        .mock.calls.find(
          ([path, init]) => path === "/contract-records/r1" && init?.method === "PATCH",
        );
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ amount: "1200000" });
    });
  });

  it("合同金额非法时不提交", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "修改金额" }));
    const input = await screen.findByLabelText("合同金额");
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByText("合同金额需要是大于 0 的数字")).toBeInTheDocument();
    expect(
      vi
        .mocked(apiFetch)
        .mock.calls.some(([path, init]) => path === "/contract-records/r1" && init?.method === "PATCH"),
    ).toBe(false);
  });

  it("hides export ledger button when lacking project:export permission", async () => {
    useAuthStore.getState().setSession("token", {
      id: "u2",
      tenant_id: "t1",
      email: "engineer@example.com",
      display_name: "标书工程师",
      roles: ["bid_engineer"],
      permissions: ["project:read", "project:write"],
      tenant_name: "演示投标企业",
    });
    renderPanel();
    await screen.findByText("某政务云运维合同");
    expect(screen.queryByRole("button", { name: "导出台账（xlsx）" })).toBeNull();
  });

  it("履约流水表保留最小表宽与短列不换行", async () => {
    renderPanel();
    await screen.findByText("某政务云运维合同");
    fireEvent.click(screen.getByRole("button", { name: /^履约/ }));

    const table = (await screen.findByText("首期开票")).closest("table") as HTMLTableElement;
    expect(table).toHaveClass("min-w-[520px]");
    expect(table.parentElement).toHaveClass("overflow-x-auto");
    for (const header of within(table).getAllByRole("columnheader")) {
      expect(header).toHaveClass("whitespace-nowrap");
    }
    const cells = within(within(table).getAllByRole("row")[1]).getAllByRole("cell");
    expect(cells[0]).toHaveClass("whitespace-nowrap"); // 类型
    expect(cells[1]).toHaveClass("whitespace-nowrap"); // 金额
    expect(cells[2]).toHaveClass("whitespace-nowrap"); // 发生日
    expect(cells[3]).not.toHaveClass("whitespace-nowrap"); // 备注可换行
    expect(cells[4]).toHaveClass("whitespace-nowrap"); // 凭证
  });
});
