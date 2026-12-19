import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Evaluation } from "@/lib/types";
import { EvaluationPanel } from "./evaluation-panel";

const EVALUATION: Evaluation = {
  id: "e1",
  project_id: "p1",
  status: "completed",
  model: "deepseek-flash",
  prompt_version: "v1",
  result_json: {
    summary: {
      total_score: 18,
      max_score: 20,
      percentage: 90,
      band: "strong",
      overall_summary: "整体方案较强",
      risks: ["证据不足"],
      improvements: ["补充案例"],
      needs_review_count: 1,
      coverage: { evaluated_items: 1, expected_items: 1, ratio: 1 },
    },
    items: [
      {
        scoring_item_id: "s1",
        category: "技术",
        item: "项目方案",
        max_score: 20,
        score: 18,
        rationale: "方案完整",
        evidence: ["技术方案·第1段：包含架构设计"],
        gaps: ["缺少案例"],
        confidence: "high",
        confidence_score: 0.92,
        review_level: "suggested",
        needs_review: true,
      },
    ],
    warnings: [],
  },
  error_code: null,
  error_message: null,
  created_at: "2026-12-15T00:00:00Z",
  finished_at: "2026-12-15T00:01:00Z",
};

describe("EvaluationPanel", () => {
  afterEach(cleanup);

  it("展示中文汇总与按已评项计量", () => {
    render(<EvaluationPanel evaluation={EVALUATION} pending={false} onRun={vi.fn()} onLocateEvidence={vi.fn()} />);
    expect(screen.getAllByText("18 / 20").length).toBeGreaterThan(0);
    expect(screen.getByText("90%")).toBeInTheDocument();
    expect(screen.getByText("强")).toBeInTheDocument();
    expect(screen.getByText(/按已评 1 项计量/)).toBeInTheDocument();
  });

  it("移动端卡片展示评分、理由、证据、缺口与复核标记", () => {
    render(<EvaluationPanel evaluation={EVALUATION} pending={false} onRun={vi.fn()} onLocateEvidence={vi.fn()} />);
    const mobile = screen.getByRole("region", { name: "AI 评标评分项卡片" });
    expect(within(mobile).getByText("项目方案")).toBeInTheDocument();
    expect(within(mobile).getByText(/18 \/ 20/)).toBeInTheDocument();
    expect(within(mobile).getByText("方案完整")).toBeInTheDocument();
    expect(within(mobile).getByText(/缺少案例/)).toBeInTheDocument();
    expect(within(mobile).getByText("建议复核")).toBeInTheDocument();
    expect(within(mobile).getByText(/置信 0.92/)).toBeInTheDocument();
  });

  it("评估失败无错误消息时显示中文错误码说明", () => {
    render(
      <EvaluationPanel
        evaluation={{ ...EVALUATION, status: "failed", result_json: {}, error_code: "config_missing", error_message: null }}
        pending={false}
        onRun={vi.fn()}
        onLocateEvidence={vi.fn()}
      />,
    );
    expect(screen.getByText("评估失败：接入配置缺失（config_missing）")).toBeInTheDocument();
    expect(screen.queryByText(/评估失败：config_missing/)).toBeNull();
  });

  it("评估失败同时保留中文错误码与原始消息", () => {
    render(
      <EvaluationPanel
        evaluation={{ ...EVALUATION, status: "failed", result_json: {}, error_code: "config_missing", error_message: "尚未配置模型网关" }}
        pending={false}
        onRun={vi.fn()}
        onLocateEvidence={vi.fn()}
      />,
    );
    expect(
      screen.getByText("评估失败：接入配置缺失（config_missing） 尚未配置模型网关"),
    ).toBeInTheDocument();
  });

  it("移动端卡片直接展示复核原因与矩阵矛盾，且缺口不重复", () => {
    const conflict = "评分矩阵标记 12 分，但缺少验收报告证据";
    render(
      <EvaluationPanel
        evaluation={{
          ...EVALUATION,
          result_json: {
            summary: EVALUATION.result_json.summary,
            items: [
              {
                ...EVALUATION.result_json.items![0],
                review_reason: "JSON 重试 1 次；缺少证据片段",
                matrix_conflict: conflict,
                gaps: ["缺少案例", conflict],
              },
            ],
            warnings: [],
          },
        }}
        pending={false}
        onRun={vi.fn()}
        onLocateEvidence={vi.fn()}
      />,
    );
    const mobile = screen.getByRole("region", { name: "AI 评标评分项卡片" });
    expect(within(mobile).getByText(/复核原因：JSON 重试 1 次；缺少证据片段/)).toBeInTheDocument();
    expect(within(mobile).getByText(`矩阵矛盾：${conflict}`)).toBeInTheDocument();
    expect(within(mobile).getByText("缺口：缺少案例")).toBeInTheDocument();
    expect(within(mobile).queryByText(/缺口：缺少案例、/)).toBeNull();
  });
});
