import { describe, expect, it } from "vitest";

import { formatSyncFailure, formatSyncWarnings } from "./sync-copy";

describe("同步反馈文案", () => {
  it("告警码去重后显示中文并保留原始码", () => {
    expect(
      formatSyncWarnings([
        { code: "missing_uid" },
        { code: "missing_uid" },
        { code: "content_attachment_only" },
      ]),
    ).toBe(" 告警 3 条（公告缺少编号（missing_uid）、仅附件内容（content_attachment_only））。");
  });

  it("无告警时不追加告警文案", () => {
    expect(formatSyncWarnings([])).toBe("");
  });

  it("限流失败给出中文说明并标记需要冷却", () => {
    const result = formatSyncFailure({
      status: "rate_limited",
      error_code: "rate_limited",
      error_message: null,
    });
    expect(result.limited).toBe(true);
    expect(result.message).toContain("上游限制访问（请求限流 / rate_limited）");
    expect(result.message).toContain("建议 1–2 分钟后再试");
  });

  it("其它失败显示中文错误说明并保留原始消息", () => {
    const result = formatSyncFailure({
      status: "failed",
      error_code: "config_missing",
      error_message: "尚未配置 KeepRisk 接入",
    });
    expect(result.limited).toBe(false);
    expect(result.message).toBe("同步失败：接入配置缺失（config_missing） 尚未配置 KeepRisk 接入");
  });
});
