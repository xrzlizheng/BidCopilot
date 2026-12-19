import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { WebIntelPanel } from "./web-intel-panel";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WebIntelPanel />
    </QueryClientProvider>,
  );
}

describe("WebIntelPanel 状态文案", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/system/ai-status") {
        return { web_search: { configured: true, provider: "deepseek", host: null } };
      }
      return {
        query: "测试检索",
        provider: "deepseek",
        status: "ok",
        results: [],
        charged: false,
      };
    });
  });

  afterEach(cleanup);

  it("检索状态显示中文，不暴露 ok/empty", async () => {
    renderPanel();
    fireEvent.change(screen.getByPlaceholderText("例如：某市 政务云 运维 中标 厂商"), {
      target: { value: "测试检索" },
    });
    fireEvent.click(screen.getByRole("button", { name: /联网检索/ }));
    expect(await screen.findByText("成功")).toBeInTheDocument();
    expect(screen.queryByText("ok")).toBeNull();
  });

  it("无结果状态显示中文", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/system/ai-status") {
        return { web_search: { configured: true, provider: "deepseek", host: null } };
      }
      return { query: "测试检索", provider: "deepseek", status: "empty", results: [], charged: false };
    });
    renderPanel();
    fireEvent.change(screen.getByPlaceholderText("例如：某市 政务云 运维 中标 厂商"), {
      target: { value: "测试检索" },
    });
    fireEvent.click(screen.getByRole("button", { name: /联网检索/ }));
    expect(await screen.findByText("无结果")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("empty")).toBeNull());
  });
});
