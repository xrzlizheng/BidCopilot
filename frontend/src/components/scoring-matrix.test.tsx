import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { MatrixRow } from "@/lib/types";
import { ScoringMatrix } from "./scoring-matrix";

const ROWS: MatrixRow[] = [
  {
    scoring_item_id: "s1",
    item: "项目方案",
    category: "技术",
    score: 20,
    coverage_status: "covered",
    evidence_required: [],
    matched_assets: [{ kind: "case", id: "a1", name: "同类项目案例" }],
    missing_evidence: [],
    response_strategy: "直接响应",
    risk_note: null,
    section_mapping: "技术方案",
  },
  {
    scoring_item_id: "s2",
    item: "售后方案",
    category: "服务",
    score: 10,
    coverage_status: "partial",
    evidence_required: ["服务承诺"],
    matched_assets: [],
    missing_evidence: ["服务承诺"],
    response_strategy: "补充材料",
    risk_note: null,
    section_mapping: "服务方案",
  },
];

describe("ScoringMatrix", () => {
  afterEach(cleanup);

  it("无需资产的评分项不冒充有证据", () => {
    render(<ScoringMatrix rows={[{ ...ROWS[0], matched_assets: [] }]} />);
    expect(screen.getAllByText("需正文响应")).toHaveLength(2);
    expect(screen.queryByText("有证据")).toBeNull();
  });

  it("移动端卡片展示评分、覆盖、资产、缺失证据与章节", () => {
    render(<ScoringMatrix rows={ROWS} />);
    const mobile = screen.getByRole("region", { name: "评分响应矩阵卡片" });
    expect(within(mobile).getByText("项目方案")).toBeInTheDocument();
    expect(within(mobile).getByText(/分值：20/)).toBeInTheDocument();
    expect(within(mobile).getByText("有证据")).toBeInTheDocument();
    expect(within(mobile).getByText(/同类项目案例/)).toBeInTheDocument();
    expect(within(mobile).getByText(/服务承诺/)).toBeInTheDocument();
    expect(within(mobile).getByText(/技术方案/)).toBeInTheDocument();
  });
});
