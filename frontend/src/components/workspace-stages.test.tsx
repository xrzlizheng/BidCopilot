import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import type { Project, WorkspaceInfo } from "@/lib/types";
import { ProjectStageNav } from "./workspace-stages";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  apiFetchBlob: vi.fn(),
}));

const PROJECT = {
  id: "p1",
  name: "2026年度合肥高新区政务云服务项目",
  status: "active",
  bid_deadline: null,
  internal_deadline: null,
  decision_status: null,
} as unknown as Project;

function workspace(blockers: string[], stageKey = "parse"): WorkspaceInfo {
  return {
    sections_total: 0,
    sections_approved: 0,
    stages: [
      {
        key: stageKey,
        label: "解析与决策",
        status: "in_progress",
        detail: "等待上传招标文件",
        blockers,
      },
      {
        key: "compose",
        label: "模板与大纲",
        status: "pending",
        detail: "0 个章节",
        blockers: ["尚未生成大纲"],
      },
      {
        key: "produce",
        label: "生成与核查",
        status: "pending",
        detail: "已审批 0/0",
        blockers: ["尚未生成章节"],
      },
      {
        key: "deliver",
        label: "合规与交付",
        status: "pending",
        detail: "等待审批与预检",
        blockers: ["尚未运行合规预检"],
      },
    ],
  } as unknown as WorkspaceInfo;
}

/** 渲染阶段导航，并挂一个真实存在的锚点卡片用于验证跳转与高亮。 */
function renderNav(
  info: WorkspaceInfo,
  options: {
    onTabChange?: (tab: "parse" | "produce" | "response" | "deliver") => void;
    anchorId?: string;
    project?: Project;
    summary?: { total: number; blocking_open: number; blocked: number; pending: number };
  } = {},
) {
  const { onTabChange = () => {}, anchorId = "tender-upload", project = PROJECT } = options;
  vi.mocked(apiFetch).mockImplementation(async (path: string) => {
    if (path.endsWith("/workspace")) return { ...info, readiness: options.summary ?? null };
    if (path.endsWith("/materials")) return [];
    throw new Error(`unexpected path: ${path}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProjectStageNav
        projectId="p1"
        project={project}
        activeTab="parse"
        onTabChange={onTabChange}
      />
      <section id={anchorId} data-testid="anchor" />
    </QueryClientProvider>,
  );
}

describe("ProjectStageNav 阻断提示必须给出明确下一步", () => {
  let scrollSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    // jsdom 未实现 scrollIntoView
    scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy as unknown as typeof Element.prototype.scrollIntoView;
  });

  afterEach(() => {
    cleanup();
  });

  it("过期时显示北京时刻和补遗入口，不再引导用户继续编标", async () => {
    const info = workspace([]);
    info.stages[0].status = "done";
    const onTabChange = vi.fn();
    renderNav(info, {
      onTabChange,
      project: { ...PROJECT, decision_status: "No-Go", bid_deadline: "2020-12-17T01:30:00Z" },
    });
    expect(await screen.findByText(/投标截止 2020-12-17 09:30/)).toBeInTheDocument();
    expect(screen.queryByText(/去选模板生成大纲/)).toBeNull();
    const action = screen.getByRole("button", { name: "核对延期补遗" });
    fireEvent.click(action);
    await waitFor(() => expect(onTabChange).toHaveBeenLastCalledWith("parse"));
    expect(screen.queryByText(/后续待处理/)).toBeNull();
  });

  it("审批和预检结束不代表交标清单已经完成，可直达阻断项", async () => {
    const info = workspace([]);
    info.stages.forEach((s) => { s.status = "done"; s.blockers = []; });
    info.stages[3] = { ...info.stages[3], status: "in_progress", blockers: ["交标清单还有 25 个阻断项未关闭"] };
    const onTabChange = vi.fn();
    renderNav(info, { summary: { total: 47, blocking_open: 25, blocked: 1, pending: 30 }, onTabChange });
    expect(await screen.findByRole("button", { name: /响应与自查.*25 个阻断项未关闭/ })).not.toHaveTextContent("已完成");
    expect(screen.getByRole("button", { name: /^合规与交付/ })).not.toHaveTextContent("已完成");
    fireEvent.click(screen.getByRole("button", { name: /下一步：查看交标清单/ }));
    expect(onTabChange).toHaveBeenLastCalledWith("response");
  });

  it("未选模板不自动请求初始化接口，不把旧清单当作已完成", async () => {
    const info = workspace([]);
    info.stages.forEach((s) => { s.status = "done"; s.blockers = []; });
    info.stages[3] = { ...info.stages[3], status: "in_progress", blockers: ["交标清单待核对"] };
    renderNav(info);
    await screen.findByRole("button", { name: /下一步：查看交标清单/ });
    expect(screen.getByRole("button", { name: /响应与自查.*交标清单待核对/ })).toBeInTheDocument();
    expect(vi.mocked(apiFetch).mock.calls.some(([path]) => path.endsWith("/readiness"))).toBe(false);
    expect(screen.getByRole("button", { name: /^响应与自查/ })).not.toHaveTextContent("已完成");
  });

  it("主按钮直接写成「下一步：上传招标文件」，而不是只说有阻断", async () => {
    renderNav(workspace(["尚未解析招标文件"]));

    // 回归：原先只显示「继续：解析与决策」，用户不知道下一步该做什么。
    expect(
      await screen.findByRole("button", { name: /下一步：上传招标文件/ }),
    ).toBeInTheDocument();
  });

  it("未中标项目不再显示继续投标的下一步与阻断动作，但保留阶段历史入口", async () => {
    const lostProject = { ...PROJECT, status: "lost" } as Project;
    renderNav(workspace(["尚未解析招标文件"]), { project: lostProject });

    expect(await screen.findByText(/项目已结束（未中标）/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /下一步：/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^上传招标文件/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/后续待处理/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /解析与决策/ })).toBeInTheDocument();
  });

  it("阻断条同时给出可点击的动作按钮，点击后切到能解除阻断的阶段", async () => {
    const onTabChange = vi.fn();
    renderNav(workspace(["尚未解析招标文件"]), { onTabChange });

    const action = await screen.findByRole("button", { name: /^上传招标文件/ });
    fireEvent.click(action);

    await waitFor(() => {
      expect(onTabChange).toHaveBeenCalledWith("parse");
    });
  });

  it("点击后滚动到目标卡片并给它加高亮脉冲", async () => {
    renderNav(workspace(["尚未解析招标文件"]));

    fireEvent.click(await screen.findByRole("button", { name: /^上传招标文件/ }));

    const anchor = screen.getByTestId("anchor");
    await waitFor(() => {
      // 目标卡片被滚进视口
      expect(scrollSpy).toHaveBeenCalled();
      // 并带上高亮类（CSS 里定义了 jump-highlight 脉冲）
      expect(anchor.classList.contains("jump-highlight")).toBe(true);
    });
  });

  it("上传招标文件时优先聚焦文件选择框，而不是它前面的文件类型下拉框", async () => {
    renderNav(workspace(["尚未解析招标文件"]));
    const anchor = screen.getByTestId("anchor");
    const kindSelect = document.createElement("select");
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    // 真实页面中「文件类型」下拉框在文件输入框之前；querySelector 的选择器列表
    // 不会因为 input[type=file] 写在前面就优先返回它。
    anchor.append(kindSelect, fileInput);

    fireEvent.click(await screen.findByRole("button", { name: /^上传招标文件/ }));

    await waitFor(() => {
      expect(document.activeElement).toBe(fileInput);
    });
  });

  it("「导出前需审批章节」要跳到标书生产阶段，而不是停留在合规与交付", async () => {
    const onTabChange = vi.fn();
    const info = workspace(["导出前需审批章节", "尚未运行合规预检"], "deliver");
    info.stages[0].status = "done";
    renderNav(info, { onTabChange, anchorId: "outline-panel" });

    // 首个未完成阶段是 compose（模板与大纲），其阻断为「尚未生成大纲」
    expect(
      await screen.findByRole("button", { name: /下一步：去选模板生成大纲/ }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^去选模板生成大纲/ }));

    await waitFor(() => {
      expect(onTabChange).toHaveBeenCalledWith("produce");
    });
  });

  it("「N 个章节还没有正文」映射到标书生产并给出可点动作", async () => {
    const info = workspace([], "parse");
    info.stages[0].status = "done";
    info.stages[1].status = "done";
    info.stages[2] = {
      ...info.stages[2],
      status: "in_progress",
      detail: "已审批 1/6，无源主张 0",
      blockers: ["5 个章节还没有正文（投标函 等）"],
    };
    const onTabChange = vi.fn();
    renderNav(info, { onTabChange });

    // 空章节阻断应映射到「去生成/审批章节」而不是笼统的「前往该阶段处理」
    const primary = await screen.findByRole("button", { name: /下一步：去生成\/审批章节/ });
    fireEvent.click(primary);
    await waitFor(() => {
      expect(onTabChange).toHaveBeenCalledWith("produce");
    });
  });

  it("阶段条同时给出后续阶段的阻断摘要", async () => {
    const info = workspace([], "parse");
    const onTabChange = vi.fn();
    renderNav(info, { onTabChange });

    // 当前阶段（解析）之外，后续阶段按顺序最多展示 2 条，其余折叠成计数
    expect(await screen.findByText(/后续待处理/)).toBeInTheDocument();
    expect(screen.getByText(/模板与大纲 · 尚未生成大纲/)).toBeInTheDocument();
    expect(screen.getByText(/生成与核查 · 尚未生成章节/)).toBeInTheDocument();
    expect(screen.getByText(/另有 1 项/)).toBeInTheDocument();
  });

  it("后续阻断摘要可点击跳转", async () => {
    const info = workspace([], "parse");
    const onTabChange = vi.fn();
    renderNav(info, { onTabChange });

    fireEvent.click(await screen.findByText(/生成与核查 · 尚未生成章节/));
    await waitFor(() => {
      expect(onTabChange).toHaveBeenCalledWith("produce");
    });
  });

  it("「另有 N 项」展开状态记忆到 sessionStorage", async () => {
    const info = workspace([], "parse");
    const { unmount } = renderNav(info, { onTabChange: vi.fn() });
    fireEvent.click(await screen.findByRole("button", { name: /另有 1 项/ }));
    expect(window.sessionStorage.getItem("bidcopilot.workspace.later-blockers-expanded")).toBe("1");
    unmount();

    // 重新挂载后仍应保持展开
    renderNav(info, { onTabChange: vi.fn() });
    expect(await screen.findByRole("button", { name: "收起" })).toBeInTheDocument();
  });

  it("同一阶段多条阻断合并为一行并标注条数", async () => {
    // 解析阶段作为当前焦点，合规与交付的两条阻断合并进摘要
    const info = workspace(["尚未形成投标决策"], "parse");
    info.stages[1].status = "done";
    info.stages[2].status = "done";
    info.stages[3] = {
      ...info.stages[3],
      status: "in_progress",
      blockers: ["导出前需审批章节", "尚未运行合规预检"],
    };
    renderNav(info, { onTabChange: vi.fn() });

    // 同一阶段的两条阻断合并到一个按钮里，并标注条数
    const line = await screen.findByRole("button", {
      name: /合规与交付 · 导出前需审批章节；尚未运行合规预检/,
    });
    expect(line.textContent).toContain("（2 项）");
  });

  it("决策状态显示中文，不暴露 Go / Conditional Go", async () => {
    renderNav(workspace([]), {
      project: { ...PROJECT, decision_status: "Conditional Go" } as unknown as Project,
    });

    expect(await screen.findByText("有条件投标")).toBeInTheDocument();
    expect(screen.queryByText("Conditional Go")).toBeNull();
  });
});
