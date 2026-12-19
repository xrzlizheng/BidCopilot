import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { ConfirmProvider } from "@/components/confirm-dialog";
import KnowledgePage from "./page";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const DOCUMENT = {
  id: "d1",
  title: "测试产品资料",
  filename: "product.docx",
  kind: "product",
  status: "parsed",
  tags: [],
  text_chars: 100,
  size_bytes: 1024,
};

const IMAGE = {
  id: "i1",
  title: "测试架构图",
  caption: null,
  tags: [],
  filename: "architecture.png",
  content_type: "image/png",
  size_bytes: 1024,
  width: 100,
  height: 100,
  sensitive: false,
  created_at: "2026-12-15T00:00:00Z",
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <KnowledgePage />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe("KnowledgePage 上传反馈", () => {
  let scrollSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy as unknown as typeof Element.prototype.scrollIntoView;
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["knowledge:read", "knowledge:write", "knowledge:use"],
      tenant_name: "演示投标企业",
    });
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path === "/knowledge/bases") return [];
      if (path === "/knowledge/documents" && init.method === "POST") return DOCUMENT;
      if (path === "/knowledge/documents") return [];
      if (path === "/knowledge/images" && init.method === "POST") return IMAGE;
      if (path === "/knowledge/images") return [];
      throw new Error(`unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("文档上传成功后滚动并聚焦已入库文档列表", async () => {
    renderPage();
    const input = await screen.findByLabelText("文件（可多选）");
    fireEvent.change(input, {
      target: { files: [new File(["doc"], "product.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: /上传并解析/ }));

    await screen.findByText(/已入库 1 篇/);
    await waitFor(() => {
      const target = document.getElementById("knowledge-documents");
      expect(target).not.toBeNull();
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
      expect(document.activeElement).toBe(target);
    });
  });

  it("文档列表状态显示中文，不暴露后端枚举", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/knowledge/bases") return [];
      if (path === "/knowledge/documents") return [DOCUMENT];
      if (path === "/knowledge/images") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();
    expect((await screen.findAllByText("已解析")).length).toBeGreaterThan(0);
    expect(screen.queryByText("parsed")).not.toBeInTheDocument();
  });

  it("窄屏以卡片展示已入库文档并可点选与删除", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === "/knowledge/bases") return [];
      if (path === "/knowledge/documents") return [DOCUMENT];
      if (path === "/knowledge/images") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();

    const cards = await screen.findByRole("region", { name: "已入库文档卡片" });
    expect(within(cards).getByText("测试产品资料")).toBeInTheDocument();
    expect(within(cards).getByText("product.docx")).toBeInTheDocument();
    expect(within(cards).getByText("产品资料")).toBeInTheDocument();
    expect(within(cards).getByText("已解析")).toBeInTheDocument();
    expect(within(cards).getByText(/字数 100/)).toBeInTheDocument();
    expect(within(cards).getByText(/大小 1 KB/)).toBeInTheDocument();

    fireEvent.click(within(cards).getByRole("button", { name: "测试产品资料" }));
    expect(await screen.findByText("DOCUMENT DETAIL")).toBeInTheDocument();

    fireEvent.click(within(cards).getByRole("button", { name: "删除文档" }));
    expect(within(cards).getByRole("button", { name: "确认删除" })).toBeInTheDocument();
    fireEvent.click(within(cards).getByRole("button", { name: "取消" }));
    expect(within(cards).getByRole("button", { name: "删除文档" })).toBeInTheDocument();
  });

  it("图片上传成功后滚动并聚焦图片资产列表", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /^图片/ }));
    const input = await screen.findByLabelText("文件（可多选）");
    fireEvent.change(input, {
      target: { files: [new File(["png"], "architecture.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: /上传图片/ }));

    await screen.findByText(/已入库 1 张/);
    await waitFor(() => {
      const target = document.getElementById("knowledge-images");
      expect(target).not.toBeNull();
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
      expect(document.activeElement).toBe(target);
    });
  });

  it("多文档上传显示当前文件与进度", async () => {
    let resolveFirst!: (value: typeof DOCUMENT) => void;
    let resolveSecond!: (value: typeof DOCUMENT) => void;
    const first = new Promise<typeof DOCUMENT>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<typeof DOCUMENT>((resolve) => { resolveSecond = resolve; });
    let postCount = 0;
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path === "/knowledge/bases") return [];
      if (path === "/knowledge/documents" && init.method === "POST") {
        postCount += 1;
        return postCount === 1 ? first : second;
      }
      if (path === "/knowledge/documents") return [];
      if (path === "/knowledge/images") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();
    const input = await screen.findByLabelText("文件（可多选）");
    fireEvent.change(input, {
      target: {
        files: [
          new File(["a"], "a.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
          new File(["b"], "b.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /上传并解析/ }));

    expect(await screen.findByText("正在解析 1/2：a.docx · 成功 0 · 失败 0")).toBeInTheDocument();
    resolveFirst(DOCUMENT);
    expect(await screen.findByText("正在解析 2/2：b.docx · 成功 1 · 失败 0")).toBeInTheDocument();
    resolveSecond(DOCUMENT);
    await screen.findByText(/已入库 2 篇/);
    expect(screen.queryByText(/正在解析/)).not.toBeInTheDocument();
  });

  it("多图片上传显示当前文件与进度", async () => {
    let resolveFirst!: (value: typeof IMAGE) => void;
    let resolveSecond!: (value: typeof IMAGE) => void;
    const first = new Promise<typeof IMAGE>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<typeof IMAGE>((resolve) => { resolveSecond = resolve; });
    let postCount = 0;
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path === "/knowledge/bases") return [];
      if (path === "/knowledge/documents") return [];
      if (path === "/knowledge/images" && init.method === "POST") {
        postCount += 1;
        return postCount === 1 ? first : second;
      }
      if (path === "/knowledge/images") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /^图片/ }));
    const input = await screen.findByLabelText("文件（可多选）");
    fireEvent.change(input, {
      target: {
        files: [
          new File(["a"], "a.png", { type: "image/png" }),
          new File(["b"], "b.png", { type: "image/png" }),
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /上传图片/ }));

    expect(await screen.findByText("正在上传 1/2：a.png · 成功 0 · 失败 0")).toBeInTheDocument();
    resolveFirst(IMAGE);
    expect(await screen.findByText("正在上传 2/2：b.png · 成功 1 · 失败 0")).toBeInTheDocument();
    resolveSecond(IMAGE);
    await screen.findByText(/已入库 2 张/);
    expect(screen.queryByText(/正在上传/)).not.toBeInTheDocument();
  });

  it("多文档上传在下一个文件开始前显示已失败数量", async () => {
    let resolveSecond!: (value: typeof DOCUMENT) => void;
    const second = new Promise<typeof DOCUMENT>((resolve) => { resolveSecond = resolve; });
    let postCount = 0;
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path === "/knowledge/bases") return [];
      if (path === "/knowledge/documents" && init.method === "POST") {
        postCount += 1;
        if (postCount === 1) throw new Error("解析失败");
        return second;
      }
      if (path === "/knowledge/documents") return [];
      if (path === "/knowledge/images") return [];
      throw new Error(`unexpected path: ${path}`);
    });
    renderPage();
    const input = await screen.findByLabelText("文件（可多选）");
    fireEvent.change(input, {
      target: {
        files: [
          new File(["a"], "a.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
          new File(["b"], "b.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /上传并解析/ }));

    expect(await screen.findByText("正在解析 2/2：b.docx · 成功 0 · 失败 1")).toBeInTheDocument();
    resolveSecond(DOCUMENT);
    await screen.findByText(/已入库 1 篇.*失败 1 篇/);
  });
});
