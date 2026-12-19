import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { BidRisks } from "@/lib/types";
import { BidRiskPanel } from "./bid-risk-panel";

const sample: BidRisks = {
  items: [{code: "credit", name: "信用核查", level: "high", hint: "核实", quote: "原文"}],
  summary: {total: 1, blocker: 0, high: 1, medium: 0, verdict: "核实"},
  flags: {consortium_allowed: false, sme_only: false, branch_allowed: false,
    original_required: false, credit_query_required: false},
};

describe("投标条件不能把未知当成否定", () => {
  it("旧数据无证据时不判定联合体和企业规模", () => {
    render(<BidRiskPanel risks={sample} />);
    expect(screen.queryByText("不接受")).toBeNull();
    expect(screen.queryByText("否")).toBeNull();
    expect(screen.getAllByText("待核对原文")).toHaveLength(2);
  });

  it("明确否定时显示原条款的决定", () => {
    render(<BidRiskPanel risks={{...sample, flags: {...sample.flags, sme_unrestricted: true},
      items: [{...sample.items[0], code: "consortium_rejected"}]}} />);
    expect(screen.getByText("不接受")).toBeTruthy();
    expect(screen.getByText("否")).toBeTruthy();
  });

  it("企业规模限制自身不代表声明函要求", () => {
    render(<BidRiskPanel risks={{...sample, flags: {...sample.flags, sme_only: true}}} />);
    expect(screen.queryByText(/需声明函/)).toBeNull();
    expect(screen.getByText("是")).toBeTruthy();
  });
});
