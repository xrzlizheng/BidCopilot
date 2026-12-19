import { describe, expect, it } from "vitest";

import { intelStatusLabel, riskLevelLabel } from "./intel-status";

describe("intel status labels", () => {
  it("maps upstream statuses", () => {
    expect(intelStatusLabel("ok")).toBe("成功");
    expect(intelStatusLabel("empty")).toBe("无数据");
    expect(intelStatusLabel("unavailable")).toBe("不可用");
    expect(intelStatusLabel("rate_limited")).toBe("限流");
    expect(intelStatusLabel("unauthorized")).toBe("未授权");
    expect(intelStatusLabel("contract_error")).toBe("契约错误");
    expect(intelStatusLabel("future_status")).toBe("future_status");
  });

  it("maps risk levels", () => {
    expect(riskLevelLabel("green")).toBe("低风险");
    expect(riskLevelLabel("yellow")).toBe("中风险");
    expect(riskLevelLabel("red")).toBe("高风险");
    expect(riskLevelLabel("unknown")).toBe("待确认");
    expect(riskLevelLabel(null)).toBe("—");
  });
});
