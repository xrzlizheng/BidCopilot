import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import FileCheckPage from "./page";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

const TENDER_RESULT = {
  status: "ok",
  filename: "tender.txt",
  province: null,
  summary: { high: 0, medium: 0, total: 0, chars: 10, blocks: 1 },
  findings: [],
  disclaimer: "测试免责声明",
};

const ANBIAO_RESULT = {
  status: "ok",
  filename: "bid.txt",
  summary: { hard: 0, rules: 1, chars: 10, blocks: 1, metadata_checked: true, header_footer_checked: true },
  findings: [],
  disclaimer: "测试免责声明",
  boundary: "测试边界",
};

describe("FileCheckPage 结果反馈", () => {
  let scrollSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy as unknown as typeof Element.prototype.scrollIntoView;
  });

  afterEach(() => {
    cleanup();
  });

  it("招标体检结果生成后滚动并聚焦结果区", async () => {
    vi.mocked(apiFetch).mockResolvedValue(TENDER_RESULT);
    render(<FileCheckPage />);
    const input = screen.getAllByLabelText("文件")[0];
    fireEvent.change(input, { target: { files: [new File(["tender"], "tender.txt", { type: "text/plain" })] } });
    fireEvent.click(screen.getByRole("button", { name: "开始体检" }));

    const result = await screen.findByText(/共 0 项/);
    await waitFor(() => {
      const target = document.getElementById("tender-check-result");
      expect(target).not.toBeNull();
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
      expect(document.activeElement).toBe(target);
    });
    expect(result).toBeInTheDocument();
  });

  it("暗标自查结果生成后滚动并聚焦结果区", async () => {
    vi.mocked(apiFetch).mockResolvedValue(ANBIAO_RESULT);
    render(<FileCheckPage />);
    const input = screen.getAllByLabelText("技术标文件")[0];
    fireEvent.change(input, { target: { files: [new File(["bid"], "bid.txt", { type: "text/plain" })] } });
    fireEvent.click(screen.getByRole("button", { name: "开始暗标自查" }));

    await screen.findByText(/未命中现有确定性规则/);
    await waitFor(() => {
      const target = document.getElementById("anbiao-check-result");
      expect(target).not.toBeNull();
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
      expect(document.activeElement).toBe(target);
    });
  });

  it("招标体检错误保留在招标卡片内，不因运行暗标自查而消失", async () => {
    vi.mocked(apiFetch)
      .mockRejectedValueOnce(new Error("招标体检失败"))
      .mockResolvedValueOnce(ANBIAO_RESULT);
    render(<FileCheckPage />);

    fireEvent.change(screen.getAllByLabelText("文件")[0], {
      target: { files: [new File(["tender"], "tender.txt", { type: "text/plain" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始体检" }));
    const tenderCard = screen.getByRole("heading", { name: "上传招标文件" }).closest("section") as HTMLElement;
    expect(await within(tenderCard).findByRole("alert")).toHaveTextContent("招标体检失败");

    fireEvent.change(screen.getAllByLabelText("技术标文件")[0], {
      target: { files: [new File(["bid"], "bid.txt", { type: "text/plain" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始暗标自查" }));
    await screen.findByText(/未命中现有确定性规则/);
    expect(within(tenderCard).getByRole("alert")).toHaveTextContent("招标体检失败");
  });

  it("招标体检发现项等级显示中文，不暴露 high / medium", async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      ...TENDER_RESULT,
      summary: { high: 1, medium: 1, total: 2, chars: 10, blocks: 2 },
      findings: [
        {
          rule_id: "brand",
          level: "high",
          title: "指定品牌",
          suggestion: "删除品牌指向",
          block_index: 0,
          evidence: "须为某品牌",
        },
        {
          rule_id: "region",
          level: "medium",
          title: "地域限制",
          suggestion: "删除地域限制",
          block_index: 1,
          evidence: "本地企业优先",
        },
      ],
    });
    render(<FileCheckPage />);
    fireEvent.change(screen.getAllByLabelText("文件")[0], {
      target: { files: [new File(["tender"], "tender.txt", { type: "text/plain" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始体检" }));

    expect(await screen.findByText("指定品牌")).toBeInTheDocument();
    expect(screen.getByText("高")).toBeInTheDocument();
    expect(screen.getByText("中")).toBeInTheDocument();
    expect(screen.queryByText("high")).toBeNull();
    expect(screen.queryByText("medium")).toBeNull();
  });

  it("暗标自查错误显示在暗标卡片内", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new Error("文件超过 20MB"));
    render(<FileCheckPage />);
    fireEvent.change(screen.getAllByLabelText("技术标文件")[0], {
      target: { files: [new File(["bid"], "bid.txt", { type: "text/plain" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始暗标自查" }));

    const card = screen.getByRole("heading", { name: "暗标自查（投标人侧）" }).closest("section") as HTMLElement;
    expect(await within(card).findByRole("alert")).toHaveTextContent("文件超过 20MB");
  });
});
