import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BidResult } from "@/lib/types";
import { ResultReviewPanel } from "./result-review-panel";

const RESULT: BidResult = {
  id: "r1",
  project_id: "p1",
  outcome: "won",
  win_amount: 100,
  loss_reason: null,
  competitor: "对手甲",
  notes: "原始复盘",
  recorded_by: "u1",
  recorded_at: "2026-12-15T00:00:00Z",
};

describe("ResultReviewPanel", () => {
  afterEach(cleanup);

  it("回填已有复盘数据", () => {
    render(<ResultReviewPanel result={RESULT} pending={false} onSave={vi.fn()} />);
    expect(screen.getByPlaceholderText("中标金额（元）")).toHaveValue(100);
    expect(screen.getByPlaceholderText("竞争对手（可选）")).toHaveValue("对手甲");
    expect(screen.getByPlaceholderText("复盘备注：关键差距、对手策略、下次改进（可选）")).toHaveValue("原始复盘");
  });

  it("查询刷新时不覆盖未保存草稿", () => {
    const { rerender } = render(<ResultReviewPanel result={RESULT} pending={false} onSave={vi.fn()} />);
    const notes = screen.getByPlaceholderText("复盘备注：关键差距、对手策略、下次改进（可选）");
    fireEvent.change(notes, { target: { value: "未保存草稿" } });
    rerender(<ResultReviewPanel result={{ ...RESULT, notes: "服务端新值" }} pending={false} onSave={vi.fn()} />);
    expect(notes).toHaveValue("未保存草稿");
  });

  it("保存时提交当前表单值", async () => {
    const onSave = vi.fn().mockResolvedValue(RESULT);
    render(<ResultReviewPanel result={RESULT} pending={false} onSave={onSave} />);
    fireEvent.change(screen.getByPlaceholderText("中标金额（元）"), { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "保存复盘" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ outcome: "won", win_amount: "120" })));
  });
});
