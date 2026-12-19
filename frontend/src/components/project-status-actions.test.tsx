import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { ConfirmProvider } from "./confirm-dialog";
import { ProjectStatusActions } from "./project-status-actions";
import type { Project } from "@/lib/types";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

function renderActions(status: string) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <ProjectStatusActions project={{ id: "p1", status } as Project} />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe("ProjectStatusActions 状态变更", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockResolvedValue({ id: "p1", status: "active" });
  });

  afterEach(() => {
    cleanup();
  });

  it("重新激活必须先确认，确认后才写库", async () => {
    renderActions("lost");
    fireEvent.click(screen.getByRole("button", { name: "重新激活" }));

    const dialog = await screen.findByRole("dialog", { name: "重新激活项目？" });
    expect(apiFetch).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "确认重新激活" }));

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith("/projects/p1/status", {
        method: "POST",
        body: JSON.stringify({ status: "active", reason: null }),
      });
    });
  });

  it("标记已中标必须先确认，避免误触写库", async () => {
    renderActions("active");
    fireEvent.click(screen.getByRole("button", { name: "标记已中标" }));

    const dialog = await screen.findByRole("dialog", { name: "确认标记已中标？" });
    expect(apiFetch).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "确认已中标" }));

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith("/projects/p1/status", {
        method: "POST",
        body: JSON.stringify({ status: "won", reason: null }),
      });
    });
  });

  it("标记未中标必须填写原因，空原因不能提交", async () => {
    renderActions("active");
    fireEvent.click(screen.getByRole("button", { name: "标记未中标" }));

    const reason = screen.getByPlaceholderText("填写未中标原因（必填）");
    const confirm = screen.getByRole("button", { name: "确认" });
    expect(confirm).toBeDisabled();
    expect(apiFetch).not.toHaveBeenCalled();

    fireEvent.change(reason, { target: { value: "报价高于预算" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith("/projects/p1/status", {
        method: "POST",
        body: JSON.stringify({ status: "lost", reason: "报价高于预算" }),
      });
    });
  });

  it("已中标可更正为未中标，但必须填写原因", async () => {
    renderActions("won");
    fireEvent.click(screen.getByRole("button", { name: "更正为未中标" }));
    const reason = screen.getByPlaceholderText("填写未中标原因（必填）");
    const confirm = screen.getByRole("button", { name: "确认" });
    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: "中标信息录入有误" } });
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith("/projects/p1/status", {
        method: "POST",
        body: JSON.stringify({ status: "lost", reason: "中标信息录入有误" }),
      });
    });
  });

  it("未中标可更正为已中标，但必须先确认", async () => {
    renderActions("lost");
    fireEvent.click(screen.getByRole("button", { name: "更正为已中标" }));
    const dialog = await screen.findByRole("dialog", { name: "确认更正为已中标？" });
    expect(apiFetch).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "确认已中标" }));
    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith("/projects/p1/status", {
        method: "POST",
        body: JSON.stringify({ status: "won", reason: null }),
      });
    });
  });

  it("在投项目取消投标必须填写原因，空原因禁用确认", async () => {
    renderActions("active");
    fireEvent.click(screen.getByRole("button", { name: "取消投标" }));

    const reason = screen.getByPlaceholderText("填写取消/放弃原因（必填）");
    const confirm = screen.getByRole("button", { name: "确认" });
    expect(confirm).toBeDisabled();
    expect(apiFetch).not.toHaveBeenCalled();

    fireEvent.change(reason, { target: { value: "客户预算取消" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith("/projects/p1/status", {
        method: "POST",
        body: JSON.stringify({ status: "cancelled", reason: "客户预算取消" }),
      });
    });
  });
});
