import { describe, expect, it } from "vitest";

import { projectStatusLabel } from "./project-status";

describe("projectStatusLabel", () => {
  it("映射常用项目状态", () => {
    expect(projectStatusLabel("active")).toBe("在投");
    expect(projectStatusLabel("won")).toBe("已中标");
    expect(projectStatusLabel("lost")).toBe("未中标");
    expect(projectStatusLabel("cancelled")).toBe("已取消");
  });

  it("未知状态保留原值，避免吞掉新状态", () => {
    expect(projectStatusLabel("future_status")).toBe("future_status");
  });
});
