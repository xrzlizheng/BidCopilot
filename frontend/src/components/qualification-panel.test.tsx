import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { QualificationPanel, type QualificationResult } from "./qualification-panel";

const RESULT: QualificationResult = {
  summary: { PASS: 1, FAIL: 0, UNKNOWN: 0 },
  items: [
    {
      requirement_index: 0,
      category: "QUALIFICATION",
      text: "具备集成资质",
      level: null,
      quantity: null,
      status: "PASS",
      reason: "资质匹配",
      matched_asset_ids: [],
    },
  ],
};

describe("QualificationPanel", () => {
  afterEach(cleanup);

  it("未运行时提示先运行预审", () => {
    render(<QualificationPanel result={null} />);
    expect(screen.getByText("点击上方“运行资格预审”。")).toBeInTheDocument();
  });

  it("结果为空时说明未识别到资格要求", () => {
    render(<QualificationPanel result={{ summary: {}, items: [] }} />);
    expect(screen.getByText("未识别到资格要求，无法预审。")).toBeInTheDocument();
    expect(screen.queryByText("通过 0")).toBeNull();
  });

  it("展示中文分类与状态", () => {
    render(<QualificationPanel result={RESULT} />);
    expect(screen.getByText("通过 1")).toBeInTheDocument();
    expect(screen.getByText("资质")).toBeInTheDocument();
    expect(screen.getByText("通过")).toBeInTheDocument();
    expect(screen.queryByText("QUALIFICATION")).toBeNull();
  });
});
