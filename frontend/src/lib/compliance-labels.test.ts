import { describe, expect, it } from "vitest";

import { complianceRuleTypeLabel, findingStatusLabel } from "./compliance-labels";

describe("compliance labels", () => {
  it("maps rule types and finding statuses", () => {
    expect(complianceRuleTypeLabel("HARD")).toBe("硬性规则");
    expect(complianceRuleTypeLabel("SOFT")).toBe("提示规则");
    expect(findingStatusLabel("open")).toBe("待处理");
    expect(findingStatusLabel("fixed")).toBe("已修复");
    expect(findingStatusLabel("accepted")).toBe("已接受");
  });

  it("keeps unknown values visible", () => {
    expect(complianceRuleTypeLabel("future")).toBe("future");
    expect(findingStatusLabel("future")).toBe("future");
  });
});
