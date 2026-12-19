import { describe, expect, it } from "vitest";

import {
  buyerMatchModeLabel,
  coverageStatusLabel,
  decisionStatusLabel,
  decisionStatusTone,
  qualificationCategoryLabel,
  qualificationStatusLabel,
} from "./bid-status-labels";

describe("bid status labels", () => {
  it("maps qualification and decision statuses", () => {
    expect(qualificationStatusLabel("PASS")).toBe("通过");
    expect(qualificationStatusLabel("FAIL")).toBe("不满足");
    expect(qualificationStatusLabel("UNKNOWN")).toBe("待确认");
    expect(decisionStatusLabel("Go")).toBe("建议投标");
    expect(decisionStatusLabel("Conditional Go")).toBe("有条件投标");
    expect(decisionStatusLabel("No-Go")).toBe("不建议投标");
    expect(decisionStatusTone("Go")).toBe("green");
    expect(decisionStatusTone("Conditional Go")).toBe("amber");
    expect(decisionStatusTone("No-Go")).toBe("rose");
    expect(decisionStatusTone("future")).toBe("slate");
    expect(coverageStatusLabel("covered")).toBe("有证据");
    expect(coverageStatusLabel("partial")).toBe("证据不完整");
    expect(coverageStatusLabel("missing")).toBe("缺证据");
    expect(buyerMatchModeLabel("exact")).toBe("精确匹配");
    expect(buyerMatchModeLabel("fuzzy")).toBe("模糊匹配");
    expect(qualificationCategoryLabel("QUALIFICATION")).toBe("资质");
    expect(qualificationCategoryLabel("PERSONNEL")).toBe("人员");
    expect(qualificationCategoryLabel("PERFORMANCE")).toBe("业绩");
    expect(qualificationCategoryLabel("CREDIT")).toBe("信用");
    expect(qualificationCategoryLabel("OTHER")).toBe("其他");
  });

  it("keeps unknown values visible", () => {
    expect(qualificationStatusLabel("future")).toBe("future");
    expect(decisionStatusLabel("future")).toBe("future");
    expect(coverageStatusLabel("future")).toBe("future");
    expect(buyerMatchModeLabel("future")).toBe("future");
    expect(qualificationCategoryLabel("future")).toBe("future");
  });
});
