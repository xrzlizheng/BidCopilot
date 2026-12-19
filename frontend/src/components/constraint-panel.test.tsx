import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ConstraintPayload } from "@/lib/types";
import { ConstraintPanel } from "./constraint-panel";

const CONSTRAINT: ConstraintPayload = {
  project: {},
  reject_clauses: [],
  scoring_items: [{ item: "项目方案", score: 20, category: "技术" }],
  qualification_requirements: [],
  format_rules: [],
  timeline: [
    { event: "投标截止", at: "自公告发布之日起 5 个工作日", needs_confirmation: true },
  ],
  budget: { amount: 100000, currency: "CNY" },
  submission_checklist: [],
  dark_bid: { required: false, rules: [] },
  parse_meta: { parser_version: "v2", timeline_notes: ["相对时间需人工确认"] },
};

function renderPanel(constraint: ConstraintPayload | null = CONSTRAINT) {
  return render(
    <ConstraintPanel
      constraint={constraint}
      version={constraint ? 2 : null}
      buildingMatrix={false}
      runningQualification={false}
      onBuildMatrix={vi.fn()}
      onRunQualification={vi.fn()}
    />,
  );
}

describe("ConstraintPanel", () => {
  afterEach(cleanup);

  it("移动端卡片展示评分项", () => {
    renderPanel();
    const mobile = screen.getByRole("region", { name: "约束集评分项卡片" });
    expect(within(mobile).getByText("项目方案")).toBeInTheDocument();
    expect(within(mobile).getByText(/分值：20/)).toBeInTheDocument();
    expect(within(mobile).getByText(/类别：技术/)).toBeInTheDocument();
  });

  it("展示时间节点确认标记与解析警告", () => {
    renderPanel();
    expect(screen.getByText("投标截止：自公告发布之日起 5 个工作日（需人工确认）")).toBeInTheDocument();
    expect(screen.getByText("相对时间需人工确认")).toBeInTheDocument();
  });

  it("空列表与解析器版本缺失有明确兜底", () => {
    renderPanel({ ...CONSTRAINT, scoring_items: [], parse_meta: {} });
    expect(screen.getByText("未识别到评分项。")).toBeInTheDocument();
    expect(screen.getByText("未识别到资格要求。")).toBeInTheDocument();
    expect(screen.getByText(/解析器 未知/)).toBeInTheDocument();
  });
});
