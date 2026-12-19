import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiDownload, apiFetch, apiFetchBlob } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { ConfirmProvider } from "./confirm-dialog";
import { ProjectSections } from "./project-sections";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  apiFetchBlob: vi.fn(),
  apiDownload: vi.fn(),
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

const SECTION = {
  id: "s1",
  project_id: "p1",
  title: "技术方案响应",
  status: "approved",
  factcheck_status: "passed",
  generation_mode: "rules",
  traceability_rate: 1,
  unsourced_count: 0,
  content_text: "正文",
  content_json: [{ type: "paragraph", text: "正文" }],
};

function renderPanel(options: { hasConstraint?: boolean; onNavigateTab?: (tab: "parse" | "produce" | "response" | "deliver") => void } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <ProjectSections
          projectId="p1"
          hasConstraint={options.hasConstraint ?? true}
          onNavigateTab={options.onNavigateTab}
        />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

function draftKeys(): string[] {
  const keys: string[] = [];
  for (let index = 0; index < window.sessionStorage.length; index += 1) {
    const key = window.sessionStorage.key(index);
    if (key?.includes("bidcopilot.section-draft:")) keys.push(key);
  }
  return keys;
}

describe("ProjectSections 导出动作", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetchBlob).mockReset();
    vi.mocked(apiDownload).mockReset();
    useAuthStore.getState().setSession("token", {
      id: "u1",
      tenant_id: "t1",
      email: "owner@example.com",
      display_name: "演示管理员",
      roles: ["tenant_admin"],
      permissions: ["project:write", "project:approve", "project:export", "knowledge:use"],
      tenant_name: "演示投标企业",
    });
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [SECTION];
      if (path.endsWith("/knowledge/images")) return [];
      return SECTION;
    });
    vi.mocked(apiFetchBlob).mockResolvedValue(new Blob(["docx"]));
    vi.mocked(apiDownload).mockResolvedValue({ blob: new Blob(["docx"]), filename: "bid.docx" });
    Object.defineProperty(URL, "createObjectURL", { value: vi.fn(() => "blob:mock"), writable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), writable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clear();
  });

  it("一键匿名化走 POST 下载通道，而不是 GET blob", async () => {
    renderPanel();
    const button = await screen.findByRole("button", { name: "一键匿名化" });
    // 没有章节时导出类按钮会被禁用（避免点了没反应），这里等章节加载完再点。
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    // 回归 D2：后端 /anonymize 只注册了 POST，GET 必然 405
    await waitFor(() => {
      expect(vi.mocked(apiDownload)).toHaveBeenCalledWith("/projects/p1/anonymize", {});
    });
    expect(vi.mocked(apiFetchBlob)).not.toHaveBeenCalled();
  });

  it("章节编辑区网格项带 min-w-0，防止表格块撑破窄屏", async () => {
    renderPanel();

    const titleInput = await screen.findByDisplayValue("技术方案响应");
    const grid = titleInput.closest("div.grid");
    expect(grid).not.toBeNull();
    for (const child of Array.from(grid!.children)) {
      expect(child).toHaveClass("min-w-0");
    }
  });

  it("修改章节标题后切换章节需确认，取消保留编辑、确认后切换", async () => {
    const second = { ...SECTION, id: "s2", title: "商务响应" };
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [SECTION, second];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return SECTION;
    });
    renderPanel();

    const titleInput = await screen.findByDisplayValue("技术方案响应");
    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    // 有未保存改动时，刷新/关闭页面前应提示
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /商务响应/ }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("切换章节？")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByDisplayValue("技术方案响应（改）")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /商务响应/ }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "放弃修改并切换" }));
    expect(await screen.findByDisplayValue("商务响应")).toBeInTheDocument();
    // 切换后回到已保存基线，不再提示未保存
    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);
  });

  it("无修改时禁用保存并隐藏未保存提示，编辑后才允许保存", async () => {
    let savedTitle = "技术方案响应";
    let savedBlocks: Array<Record<string, unknown>> = [{ type: "paragraph", text: "正文" }];
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as {
          title: string;
          content_json: Array<Record<string, unknown>>;
        };
        savedTitle = body.title;
        savedBlocks = body.content_json;
        return {
          ...SECTION,
          title: savedTitle,
          content_json: savedBlocks,
          status: "draft",
          factcheck_status: "pending",
        };
      }
      if (path.endsWith("/sections")) {
        return [
          {
            ...SECTION,
            title: savedTitle,
            content_json: savedBlocks,
            status: "draft",
            factcheck_status: "pending",
          },
        ];
      }
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return SECTION;
    });
    renderPanel();

    const titleInput = await screen.findByDisplayValue("技术方案响应");
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
    expect(screen.queryByText("有未保存修改")).toBeNull();

    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    expect(screen.getByText("有未保存修改")).toBeInTheDocument();
    const saveButton = screen.getByRole("button", { name: "保存" });
    expect(saveButton).toBeEnabled();

    fireEvent.click(saveButton);
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("有未保存修改")).toBeNull());
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
  });

  it("当前章节未保存时列表显示未保存徽标，保存后消失", async () => {
    const second = { ...SECTION, id: "s2", title: "商务响应" };
    let first = { ...SECTION, status: "draft", factcheck_status: "pending" };
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as {
          title: string;
          content_json: Array<Record<string, unknown>>;
        };
        first = {
          ...first,
          title: body.title,
          content_json: body.content_json as typeof first.content_json,
        };
        return first;
      }
      if (path.endsWith("/sections")) return [first, second];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return first;
    });
    renderPanel();
    const titleInput = await screen.findByDisplayValue("技术方案响应");
    expect(screen.queryByText("未保存")).toBeNull();

    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    const firstButton = screen.getByRole("button", { name: /技术方案响应/ });
    expect(within(firstButton).getByText("未保存")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /商务响应/ })).queryByText("未保存")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("未保存")).toBeNull());
  });

  it("切换章节后清理上一章节的操作消息", async () => {
    const second = { ...SECTION, id: "s2", title: "商务响应" };
    let first = { ...SECTION, status: "draft", factcheck_status: "pending" };
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as {
          title: string;
          content_json: Array<Record<string, unknown>>;
        };
        first = {
          ...first,
          title: body.title,
          content_json: body.content_json as typeof first.content_json,
        };
        return first;
      }
      if (path.endsWith("/sections")) return [first, second];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return first;
    });
    renderPanel();
    const titleInput = await screen.findByDisplayValue("技术方案响应");
    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("有未保存修改")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /商务响应/ }));
    expect(await screen.findByDisplayValue("商务响应")).toBeInTheDocument();
    expect(screen.queryByText("章节已保存，核查状态已重置。")).toBeNull();
  });

  it("章节标题为空时禁用保存并提示，填写后恢复", async () => {
    let saved = { ...SECTION, status: "draft", factcheck_status: "pending" };
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as {
          title: string;
          content_json: Array<Record<string, unknown>>;
        };
        saved = {
          ...saved,
          title: body.title,
          content_json: body.content_json as typeof saved.content_json,
        };
        return saved;
      }
      if (path.endsWith("/sections")) return [saved];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return saved;
    });
    renderPanel();
    const titleInput = await screen.findByLabelText("章节标题");
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
    expect(screen.queryByText("章节标题不能为空")).toBeNull();

    fireEvent.change(titleInput, { target: { value: "   " } });
    const saveButton = screen.getByRole("button", { name: "保存" });
    expect(saveButton).toBeDisabled();
    expect(saveButton).toHaveAttribute("title", "章节标题不能为空，请填写后再保存");
    expect(screen.getByText("章节标题不能为空")).toBeInTheDocument();
    expect(screen.getByText("有未保存修改")).toBeInTheDocument();

    fireEvent.change(titleInput, { target: { value: "新的章节名" } });
    expect(screen.queryByText("章节标题不能为空")).toBeNull();
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("有未保存修改")).toBeNull());
  });

  it("章节标题输入框有可见标签并与输入框关联", async () => {
    renderPanel();
    const titleInput = await screen.findByLabelText("章节标题");
    expect(titleInput).toHaveValue("技术方案响应");
    expect(titleInput.id).toBe("section-title-input");
    const label = screen.getByText("章节标题");
    expect(label.tagName).toBe("LABEL");
    expect(label).toHaveAttribute("for", "section-title-input");
  });

  it("只读角色不能编辑章节，也不显示保存入口", async () => {
    useAuthStore.getState().setSession("token", {
      id: "u2",
      tenant_id: "t1",
      email: "viewer@example.com",
      display_name: "只读观察员",
      roles: ["viewer"],
      permissions: ["project:read"],
      tenant_name: "演示投标企业",
    });
    renderPanel();

    const titleInput = await screen.findByDisplayValue("技术方案响应");
    expect(titleInput).toHaveAttribute("readonly");
    expect(screen.getByText(/当前角色为只读/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("正文")).toBeDisabled();
    expect(screen.getByRole("button", { name: "段落" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
    expect(screen.queryByText("有未保存修改")).toBeNull();

    // 只读时即使触发 change 也不进入未保存态
    fireEvent.change(titleInput, { target: { value: "试图修改" } });
    expect(screen.queryByText("有未保存修改")).toBeNull();
    expect(titleInput).toHaveValue("技术方案响应");
  });

  it("有未保存修改时禁用事实核查与审批，保存后恢复", async () => {
    let saved = {
      ...SECTION,
      title: "技术方案响应",
      content_text: "正文",
      content_json: [{ type: "paragraph", text: "正文" }],
      factcheck_status: "passed",
    };
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as {
          title: string;
          content_json: Array<Record<string, unknown>>;
        };
        saved = {
          ...saved,
          title: body.title,
          content_json: body.content_json as typeof saved.content_json,
          factcheck_status: "pending",
        };
        return saved;
      }
      if (path.endsWith("/sections")) return [saved];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return saved;
    });
    renderPanel();

    const titleInput = await screen.findByDisplayValue("技术方案响应");
    const factcheckButton = screen.getByRole("button", { name: "事实核查" });
    const approveButton = screen.getByRole("button", { name: "审批章节" });
    expect(factcheckButton).toBeEnabled();
    expect(approveButton).toBeEnabled();

    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    expect(factcheckButton).toBeDisabled();
    expect(approveButton).toBeDisabled();
    expect(factcheckButton).toHaveAttribute("title", "有未保存修改，请先保存后再事实核查");
    expect(approveButton).toHaveAttribute("title", "有未保存修改，请先保存后再审批");
    expect(screen.getByText("保存后才能事实核查、审批、导出或匿名化")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("保存并重置核查与审批状态？")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "保存并重置" }));
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("保存后才能事实核查、审批、导出或匿名化")).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "事实核查" })).toBeEnabled();
    // 保存会重置核查状态：审批仍需先完成事实核查
    const approveAfterSave = screen.getByRole("button", { name: "审批章节" });
    expect(approveAfterSave).toBeDisabled();
    expect(approveAfterSave).toHaveAttribute("title", "先完成事实核查才能审批");
  });

  it("保存已核查/已审批章节前先确认，取消不提交、确认后重置；未核查章节直接保存", async () => {
    let saved: Record<string, unknown> = {
      ...SECTION,
      title: "技术方案响应",
      content_text: "正文",
      content_json: [{ type: "paragraph", text: "正文" }],
      status: "approved",
      factcheck_status: "passed",
      approved_at: "2026-12-15T00:00:00Z",
    };
    let patchCalls = 0;
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        patchCalls += 1;
        const body = JSON.parse(String(init.body)) as {
          title: string;
          content_json: Array<Record<string, unknown>>;
        };
        saved = {
          ...saved,
          title: body.title,
          content_json: body.content_json,
          status: "draft",
          factcheck_status: "pending",
          approved_at: null,
        };
        return saved;
      }
      if (path.endsWith("/sections")) return [saved];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return saved;
    });
    renderPanel();
    const titleInput = await screen.findByDisplayValue("技术方案响应");

    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("保存并重置核查与审批状态？")).toBeInTheDocument();
    expect(within(dialog).getByText(/清空事实核查结果/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(patchCalls).toBe(0);
    expect(screen.getByText("有未保存修改")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "保存并重置" }));
    await waitFor(() => expect(patchCalls).toBe(1));
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("有未保存修改")).toBeNull());

    // 保存后已回到 draft/pending：再次修改保存不应再弹重置确认
    fireEvent.change(await screen.findByDisplayValue("技术方案响应（改）"), {
      target: { value: "技术方案响应（再改）" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(patchCalls).toBe(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
  });

  it("有未保存修改时禁用导出与匿名化，保存后恢复", async () => {
    let saved = {
      ...SECTION,
      title: "技术方案响应",
      content_text: "正文",
      content_json: [{ type: "paragraph", text: "正文" }],
      status: "draft",
      factcheck_status: "pending",
    };
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as {
          title: string;
          content_json: Array<Record<string, unknown>>;
        };
        saved = {
          ...saved,
          title: body.title,
          content_json: body.content_json as typeof saved.content_json,
        };
        return saved;
      }
      if (path.endsWith("/sections")) return [saved];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return saved;
    });
    renderPanel();

    const titleInput = await screen.findByDisplayValue("技术方案响应");
    const anonymizeButton = screen.getByRole("button", { name: "一键匿名化" });
    const exportDocxButton = screen.getByRole("button", { name: "导出 docx" });
    const exportDarkButton = screen.getByRole("button", { name: "导出暗标" });
    expect(anonymizeButton).toBeEnabled();
    expect(exportDocxButton).toBeEnabled();
    expect(exportDarkButton).toBeEnabled();

    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    expect(anonymizeButton).toBeDisabled();
    expect(exportDocxButton).toBeDisabled();
    expect(exportDarkButton).toBeDisabled();
    expect(anonymizeButton).toHaveAttribute("title", "有未保存修改，请先保存后再匿名化");
    expect(exportDocxButton).toHaveAttribute("title", "有未保存修改，请先保存后再导出");
    expect(exportDarkButton).toHaveAttribute("title", "有未保存修改，请先保存后再导出");
    expect(screen.getByText("保存后才能事实核查、审批、导出或匿名化")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "导出 docx" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "一键匿名化" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "导出暗标" })).toBeEnabled();
    expect(screen.queryByText("保存后才能事实核查、审批、导出或匿名化")).toBeNull();
  });

  it("未保存时禁用知识召回预览，已展开时提示基于旧内容，保存后刷新", async () => {
    let saved = {
      ...SECTION,
      title: "技术方案响应",
      content_text: "正文",
      content_json: [{ type: "paragraph", text: "正文" }],
      status: "draft",
      factcheck_status: "pending",
    };
    let contextCalls = 0;
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as {
          title: string;
          content_json: Array<Record<string, unknown>>;
        };
        saved = {
          ...saved,
          title: body.title,
          content_json: body.content_json as typeof saved.content_json,
        };
        return saved;
      }
      if (path.endsWith("/sections")) return [saved];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      if (path.endsWith("/knowledge-context")) {
        contextCalls += 1;
        return { query: saved.title, chunks: [], images: [] };
      }
      return saved;
    });
    renderPanel();
    const titleInput = await screen.findByDisplayValue("技术方案响应");
    const previewButton = screen.getByRole("button", { name: "知识召回预览" });
    expect(previewButton).toBeEnabled();
    fireEvent.click(previewButton);
    expect(await screen.findByText(/召回查询：技术方案响应/)).toBeInTheDocument();
    expect(contextCalls).toBe(1);

    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    expect(
      screen.getByText(/当前有未保存修改：以下召回基于上次保存的章节内容/),
    ).toBeInTheDocument();
    // 面板已展开时允许关闭；关闭后在未保存状态下不能再打开
    expect(previewButton).toBeEnabled();
    fireEvent.click(previewButton);
    expect(screen.queryByText("本节知识召回")).toBeNull();
    expect(previewButton).toBeDisabled();
    expect(previewButton).toHaveAttribute("title", "有未保存修改，请先保存后再预览知识召回");

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "知识召回预览" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "知识召回预览" }));
    expect(await screen.findByText(/召回查询：技术方案响应（改）/)).toBeInTheDocument();
    expect(
      screen.queryByText(/当前有未保存修改：以下召回基于上次保存的章节内容/),
    ).toBeNull();
    expect(contextCalls).toBeGreaterThanOrEqual(2);
  });

  it("未保存草稿在重新进入章节时恢复，并可放弃草稿", async () => {
    const first = renderPanel();
    const titleInput = await screen.findByDisplayValue("技术方案响应");
    fireEvent.change(titleInput, { target: { value: "技术方案响应（草稿）" } });
    await waitFor(() => expect(draftKeys()).toHaveLength(1));
    first.unmount();

    renderPanel();
    expect(await screen.findByDisplayValue("技术方案响应（草稿）")).toBeInTheDocument();
    expect(screen.getByText(/已恢复上次未保存的草稿/)).toBeInTheDocument();
    expect(screen.getByText("有未保存修改")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "放弃草稿" }));
    await waitFor(() => expect(screen.queryByText(/已恢复上次未保存的草稿/)).toBeNull());
    expect(screen.getByDisplayValue("技术方案响应")).toBeInTheDocument();
    expect(screen.queryByText("有未保存修改")).toBeNull();
    expect(draftKeys()).toHaveLength(0);
  });

  it("确认放弃修改切换章节会清除草稿，切回不恢复", async () => {
    const second = { ...SECTION, id: "s2", title: "商务响应" };
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [SECTION, second];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return SECTION;
    });
    renderPanel();

    const titleInput = await screen.findByDisplayValue("技术方案响应");
    fireEvent.change(titleInput, { target: { value: "技术方案响应（草稿）" } });
    await waitFor(() => expect(draftKeys()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /商务响应/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "放弃修改并切换" }));
    expect(await screen.findByDisplayValue("商务响应")).toBeInTheDocument();
    expect(draftKeys()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /技术方案响应/ }));
    expect(await screen.findByDisplayValue("技术方案响应")).toBeInTheDocument();
    expect(screen.queryByText(/已恢复上次未保存的草稿/)).toBeNull();
    expect(screen.queryByText("有未保存修改")).toBeNull();
  });

  it("保存成功后清除草稿，重新进入不再恢复", async () => {
    let savedTitle = "技术方案响应";
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections/s1") && init.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { title: string };
        savedTitle = body.title;
        return {
          ...SECTION,
          title: savedTitle,
          content_json: [{ type: "paragraph", text: "正文" }],
          status: "draft",
          factcheck_status: "pending",
        };
      }
      if (path.endsWith("/sections")) {
        return [{ ...SECTION, title: savedTitle, status: "draft", factcheck_status: "pending" }];
      }
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return SECTION;
    });
    const first = renderPanel();
    const titleInput = await screen.findByDisplayValue("技术方案响应");
    fireEvent.change(titleInput, { target: { value: "技术方案响应（已存）" } });
    await waitFor(() => expect(draftKeys()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("章节已保存，核查状态已重置。")).toBeInTheDocument();
    await waitFor(() => expect(draftKeys()).toHaveLength(0));
    first.unmount();

    renderPanel();
    expect(await screen.findByDisplayValue("技术方案响应（已存）")).toBeInTheDocument();
    expect(screen.queryByText(/已恢复上次未保存的草稿/)).toBeNull();
  });

  it("章节状态与事实核查状态显示中文，不暴露后端枚举", async () => {
    renderPanel();
    expect(await screen.findByText("已审批")).toBeInTheDocument();
    expect(screen.getByText("事实核查通过")).toBeInTheDocument();
    expect(screen.queryByText("approved")).not.toBeInTheDocument();
    expect(screen.queryByText("passed")).not.toBeInTheDocument();
  });

  it("章节生成方式显示中文，不暴露 rules / llm / manual", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) {
        return [
          { ...SECTION, id: "s1", title: "规则章节", generation_mode: "rules" },
          { ...SECTION, id: "s2", title: "LLM 章节", generation_mode: "llm" },
          { ...SECTION, id: "s3", title: "人工章节", generation_mode: "manual" },
        ];
      }
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return SECTION;
    });
    renderPanel();
    const ruleButton = await screen.findByRole("button", { name: /规则章节/ });
    expect(within(ruleButton).getByText("规则草稿")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /LLM 章节/ })).getByText("LLM 生成")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /人工章节/ })).getByText("人工编辑")).toBeInTheDocument();
    expect(screen.queryByText("rules")).toBeNull();
    expect(screen.queryByText("llm")).toBeNull();
    expect(screen.queryByText("manual")).toBeNull();
  });

  it("章节生成失败显示中文错误说明并保留原始码", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [SECTION];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/generate")) {
        return {
          ...SECTION,
          status: "failed",
          error_code: "config_missing",
          error_message: "尚未配置模型网关",
        };
      }
      return SECTION;
    });
    renderPanel();
    const button = await screen.findByRole("button", { name: "LLM 生成" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByText("生成失败：接入配置缺失（config_missing） 尚未配置模型网关")).toBeInTheDocument();
  });

  it("导出 docx 仍走 POST 下载并带闸门参数", async () => {
    renderPanel();
    const button = await screen.findByRole("button", { name: "导出 docx" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    await waitFor(() => {
      expect(vi.mocked(apiDownload)).toHaveBeenCalledWith("/projects/p1/export/docx", {
        dark_bid: false,
        acknowledge_unresolved: false,
        // 默认为严格导出：只导已审批章节，不静默放宽闸门。
        allow_partial: false,
      });
    });
  });

  it("没有章节时禁用生成与导出按钮", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [];
      if (path.endsWith("/knowledge/images")) return [];
      return SECTION;
    });
    renderPanel();
    const rules = await screen.findByRole("button", { name: "规则草稿" });
    await waitFor(() => expect(rules).toBeDisabled());
    expect(screen.getByRole("button", { name: "LLM 生成" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出 docx" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "生成大纲" })).toBeEnabled();
  });

  it("尚未解析招标文件时禁用生成大纲，并引导去上传", async () => {
    const onNavigateTab = vi.fn();
    renderPanel({ hasConstraint: false, onNavigateTab });
    const outline = await screen.findByRole("button", { name: "生成大纲" });
    await waitFor(() => expect(outline).toBeDisabled());
    expect(screen.getByText(/请先在「解析与决策」上传并解析招标文件/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "去上传招标文件" }));
    expect(onNavigateTab).toHaveBeenCalledWith("parse");
  });

  it("空章节禁用事实核查与审批并给出常驻提示", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) {
        return [{ ...SECTION, content_text: "", content_json: [] }];
      }
      if (path.endsWith("/knowledge/images")) return [];
      return SECTION;
    });
    renderPanel();
    const factcheck = await screen.findByRole("button", { name: "事实核查" });
    await waitFor(() => expect(factcheck).toBeDisabled());
    expect(screen.getByRole("button", { name: "审批章节" })).toBeDisabled();
    expect(screen.getByText(/本章还没有正文/)).toBeInTheDocument();
  });

  it("额外义务明确提示人工核实，重新核查后必须重新勾选才能审批", async () => {
    const section = { ...SECTION, status: "draft", factcheck_status: "needs_review", unsourced_count: 1 };
    const evidence = [{
      claim: "迁移期间保持原系统正常运行", claim_type: "commitment", status: "unsourced",
      source_type: null, source_ref: null, source_quote: null,
    }];
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [section];
      if (path.endsWith("/evidence")) return evidence;
      if (path.endsWith("/factcheck")) return { section, evidence };
      if (path.endsWith("/approve")) return { ...section, status: "approved" };
      return [];
    });
    renderPanel();
    expect(await screen.findByText("迁移期间保持原系统正常运行")).toBeInTheDocument();
    const approve = screen.getByRole("button", { name: "审批章节" });
    expect(approve).toBeDisabled();
    expect(screen.getByText(/额外义务.*人工核实/)).toBeInTheDocument();
    const acknowledge = screen.getByRole("checkbox", { name: /已人工确认无源主张/ });
    fireEvent.click(acknowledge);
    expect(approve).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "事实核查" }));
    await waitFor(() => expect(acknowledge).not.toBeChecked());
    expect(approve).toBeDisabled();
    fireEvent.click(acknowledge);
    fireEvent.click(approve);
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith("/sections/s1/approve", {
      method: "POST", body: JSON.stringify({ acknowledge_unsourced: true }),
    }));
  });

  it("核查明细状态徽标显示中文，不暴露 sourced / unsourced", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [{ ...SECTION, factcheck_status: "needs_review", unsourced_count: 2 }];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/factcheck")) {
        return {
          section: { ...SECTION, factcheck_status: "needs_review", unsourced_count: 2 },
          evidence: [
            {
              claim: "具备集成资质二级",
              claim_type: "fact",
              status: "sourced",
              source_type: "knowledge",
              source_ref: "资质证书",
              source_quote: "资质证书编号 A-001",
            },
            {
              claim: "近三年无重大违法记录",
              claim_type: "fact",
              status: "unsourced",
              source_type: null,
              source_ref: null,
              source_quote: null,
            },
            {
              claim: "本地化服务承诺",
              claim_type: "policy",
              status: "policy_unverified",
              source_type: null,
              source_ref: null,
              source_quote: null,
            },
          ],
        };
      }
      return SECTION;
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "事实核查" }));
    expect(await screen.findByText("已找到来源")).toBeInTheDocument();
    expect(screen.getByText("未找到来源")).toBeInTheDocument();
    expect(screen.getByText("语料未收录")).toBeInTheDocument();
    expect(screen.queryByText("sourced")).toBeNull();
    expect(screen.queryByText("unsourced")).toBeNull();
  });

  it("核查明细来源类型显示中文，不暴露 knowledge / tender", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [SECTION];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/factcheck")) {
        return {
          section: { ...SECTION, factcheck_status: "passed", unsourced_count: 0 },
          evidence: [
            {
              claim: "具备集成资质二级",
              claim_type: "fact",
              status: "sourced",
              source_type: "knowledge",
              source_ref: "资质证书",
              source_quote: "资质证书编号 A-001",
            },
            {
              claim: "技术分占 40 分",
              claim_type: "fact",
              status: "sourced",
              source_type: "tender",
              source_ref: "评分办法",
              source_quote: "技术分 40 分",
            },
          ],
        };
      }
      return SECTION;
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "事实核查" }));
    expect(await screen.findByText(/来源 企业知识库 \/ 资质证书/)).toBeInTheDocument();
    expect(screen.getByText(/来源 招标文件 \/ 评分办法/)).toBeInTheDocument();
    expect(screen.queryByText(/来源 knowledge/)).toBeNull();
    expect(screen.queryByText(/来源 tender/)).toBeNull();
  });

  it("事实核查后章节状态刷新不清空核查明细", async () => {
    let checked = false;
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) {
        return [
          {
            ...SECTION,
            factcheck_status: checked ? "needs_review" : "pending",
            unsourced_count: checked ? 1 : 0,
          },
        ];
      }
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/factcheck")) {
        checked = true;
        return {
          section: { ...SECTION, factcheck_status: "needs_review", unsourced_count: 1 },
          evidence: [
            {
              claim: "999999 元",
              claim_type: "amount",
              status: "unsourced",
              source_type: null,
              source_ref: null,
              source_quote: null,
            },
          ],
        };
      }
      return SECTION;
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "事实核查" }));
    expect(await screen.findByText("未找到来源")).toBeInTheDocument();
    // 等待 sections 重新拉取、事实核查状态刷新完成；核查明细不应被清空。
    expect((await screen.findAllByText("事实核查需复核")).length).toBeGreaterThan(0);
    expect(screen.getByText("未找到来源")).toBeInTheDocument();
    expect(screen.getByText("999999 元")).toBeInTheDocument();
  });

  it("进入章节或切换回来时展示已保存的核查明细", async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [SECTION];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) {
        return [
          {
            claim: "999999 元",
            claim_type: "amount",
            status: "unsourced",
            source_type: null,
            source_ref: null,
            source_quote: null,
          },
        ];
      }
      return SECTION;
    });
    renderPanel();
    expect(await screen.findByText("未找到来源")).toBeInTheDocument();
    expect(screen.getByText("999999 元")).toBeInTheDocument();
  });

  it("切换章节后核查明细跟随当前章节", async () => {
    const second = {
      ...SECTION,
      id: "s2",
      title: "商务响应",
      factcheck_status: "needs_review",
      unsourced_count: 1,
    };
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) return [SECTION, second];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.includes("/sections/s2/evidence")) {
        return [
          {
            claim: "商务条款一",
            claim_type: "fact",
            status: "unsourced",
            source_type: null,
            source_ref: null,
            source_quote: null,
          },
        ];
      }
      if (path.endsWith("/evidence")) return [];
      return SECTION;
    });
    renderPanel();
    expect(await screen.findByText("商务响应")).toBeInTheDocument();
    expect(screen.queryByText("未找到来源")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /商务响应/ }));
    expect(await screen.findByText("未找到来源")).toBeInTheDocument();
    expect(screen.getByText("商务条款一")).toBeInTheDocument();
  });

  it("章节重新生成后编辑器刷新为新正文", async () => {
    let generated = false;
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) {
        return [
          generated
            ? {
                ...SECTION,
                content_text: "重新生成的正文",
                content_json: [{ type: "paragraph", text: "重新生成的正文" }],
              }
            : SECTION,
        ];
      }
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/generate")) {
        generated = true;
        return {
          run_id: "run1",
          status: "succeeded",
          sections_total: 1,
          sections_generated: 1,
          error_code: null,
          error_message: null,
        };
      }
      return SECTION;
    });
    renderPanel();
    const button = await screen.findByRole("button", { name: "规则草稿" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByDisplayValue("重新生成的正文")).toBeInTheDocument();
  });

  it("有未保存修改时生成章节先确认，取消保留编辑、确认后清理草稿", async () => {
    let generated = false;
    let generateCalls = 0;
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path.endsWith("/sections")) {
        return [
          generated
            ? {
                ...SECTION,
                content_text: "生成后的正文",
                content_json: [{ type: "paragraph", text: "生成后的正文" }],
              }
            : SECTION,
        ];
      }
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      if (path.endsWith("/generate")) {
        generateCalls += 1;
        generated = true;
        return {
          run_id: "run1",
          status: "succeeded",
          sections_total: 1,
          sections_generated: 1,
          error_code: null,
          error_message: null,
        };
      }
      return SECTION;
    });
    renderPanel();
    const titleInput = await screen.findByDisplayValue("技术方案响应");
    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    await waitFor(() => expect(draftKeys()).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "规则草稿" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("生成章节并覆盖未保存修改？")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(generateCalls).toBe(0);
    expect(screen.getByDisplayValue("技术方案响应（改）")).toBeInTheDocument();
    expect(draftKeys()).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "规则草稿" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "放弃修改并生成" }));
    await waitFor(() => expect(generateCalls).toBe(1));
    expect(await screen.findByDisplayValue("生成后的正文")).toBeInTheDocument();
    await waitFor(() => expect(draftKeys()).toHaveLength(0));
    expect(screen.queryByText(/已恢复上次未保存的草稿/)).toBeNull();
    expect(screen.getByDisplayValue("技术方案响应")).toBeInTheDocument();
  });

  it("有未保存修改时重建大纲先确认，确认后清理草稿", async () => {
    let rebuilt = false;
    let outlineCalls = 0;
    const rebuiltSection = {
      ...SECTION,
      title: "重建章节",
      content_text: "重建正文",
      content_json: [{ type: "paragraph", text: "重建正文" }],
    };
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.includes("/outline") && init.method === "POST") {
        outlineCalls += 1;
        rebuilt = true;
        return [rebuiltSection];
      }
      if (path.endsWith("/sections")) return [rebuilt ? rebuiltSection : SECTION];
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      return SECTION;
    });
    renderPanel();
    const titleInput = await screen.findByDisplayValue("技术方案响应");

    // 无未保存修改时沿用原有重建确认，不出现“覆盖未保存修改”提示
    fireEvent.click(screen.getByRole("button", { name: "重建大纲" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("重建大纲？")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(outlineCalls).toBe(0);

    fireEvent.change(titleInput, { target: { value: "技术方案响应（改）" } });
    await waitFor(() => expect(draftKeys()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "重建大纲" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("重建大纲并覆盖未保存修改？")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "放弃修改并重建" }));
    await waitFor(() => expect(outlineCalls).toBe(1));
    expect(await screen.findByDisplayValue("重建正文")).toBeInTheDocument();
    await waitFor(() => expect(draftKeys()).toHaveLength(0));
    expect(screen.queryByText(/已恢复上次未保存的草稿/)).toBeNull();
    expect(screen.queryByText("有未保存修改")).toBeNull();
  });

  it("逐条响应表强导遇到未审批章节闸门时展示仅导出已审批章节并携带双重放行参数", async () => {
    vi.mocked(apiDownload)
      .mockRejectedValueOnce(new ApiError(409, "conflict", "逐条响应表还有 2 条未处理"))
      .mockRejectedValueOnce(new ApiError(409, "conflict", "unapproved_sections: 商务响应"))
      .mockResolvedValueOnce({ blob: new Blob(["docx"]), filename: "partial.docx" });
    renderPanel();

    const exportBtn = await screen.findByRole("button", { name: "导出 docx" });
    await waitFor(() => expect(exportBtn).toBeEnabled());
    fireEvent.click(exportBtn);

    expect(await screen.findByText("导出前需完成逐条响应表")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "已确认风险，强制导出" }));
    const dialog = await screen.findByRole("dialog", { name: "确认强制导出？" });
    fireEvent.click(within(dialog).getByRole("button", { name: "强制导出" }));

    expect(await screen.findByText("导出仅包含已审批章节")).toBeInTheDocument();
    expect(screen.getByText("商务响应")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "仅导出已审批章节" }));

    await waitFor(() => {
      expect(vi.mocked(apiDownload)).toHaveBeenNthCalledWith(3, "/projects/p1/export/docx", {
        dark_bid: false,
        acknowledge_unresolved: true,
        allow_partial: true,
      });
    });
    expect(await screen.findByText("已导出 partial.docx（仅含已审批章节）。")).toBeInTheDocument();
  });

  it("批量核查全部并仅对无无源主张的通过章节执行批量审批", async () => {
    const cleanDraft = {
      ...SECTION,
      id: "s1",
      title: "技术方案响应",
      status: "draft",
      factcheck_status: "pending",
      unsourced_count: 0,
    };
    const riskyDraft = {
      ...SECTION,
      id: "s2",
      title: "商务资质响应",
      status: "draft",
      factcheck_status: "pending",
      unsourced_count: 0,
    };
    let checked = false;
    const factcheckCalls: string[] = [];
    const approveCalls: string[] = [];
    vi.mocked(apiFetch).mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith("/sections")) {
        if (!checked) return [cleanDraft, riskyDraft];
        return [
          { ...cleanDraft, factcheck_status: "passed", unsourced_count: 0 },
          { ...riskyDraft, factcheck_status: "needs_review", unsourced_count: 2 },
        ];
      }
      if (path.endsWith("/knowledge/images")) return [];
      if (path.endsWith("/evidence")) return [];
      if (path.endsWith("/factcheck") && init.method === "POST") {
        factcheckCalls.push(path);
        checked = true;
        if (path.includes("/s1/")) {
          return {
            section: { ...cleanDraft, factcheck_status: "passed", unsourced_count: 0 },
            evidence: [],
          };
        }
        return {
          section: { ...riskyDraft, factcheck_status: "needs_review", unsourced_count: 2 },
          evidence: [],
        };
      }
      if (path.endsWith("/approve") && init.method === "POST") {
        approveCalls.push(path);
        return { ...cleanDraft, status: "approved", factcheck_status: "passed" };
      }
      return cleanDraft;
    });
    renderPanel();

    const batchCheckBtn = await screen.findByRole("button", { name: "批量核查全部" });
    await waitFor(() => expect(batchCheckBtn).toBeEnabled());
    fireEvent.click(batchCheckBtn);

    await waitFor(() => expect(factcheckCalls).toEqual(["/sections/s1/factcheck", "/sections/s2/factcheck"]));
    expect(await screen.findByText(/批量核查完成：1 章通过，1 章存在无源主张需人工确认/)).toBeInTheDocument();

    const batchApproveBtn = await screen.findByRole("button", { name: "批量审批已通过 (1)" });
    await waitFor(() => expect(batchApproveBtn).toBeEnabled());
    fireEvent.click(batchApproveBtn);

    await waitFor(() => expect(approveCalls).toEqual(["/sections/s1/approve"]));
    expect(
      await screen.findByText(/已批量审批 1 个已核查章节；另有 1 章含无源主张，须人工勾选确认后审批/),
    ).toBeInTheDocument();
  });
});
