import { describe, expect, it } from "vitest";

import { formatDate, formatDateTime, formatRelativeTime } from "./datetime";

describe("datetime", () => {
  it("把 UTC 时间换算成 Asia/Shanghai", () => {
    expect(formatDateTime("2026-12-18T01:30:00Z")).toBe("2026-12-18 09:30");
  });

  it("支持秒级展示", () => {
    expect(formatDateTime("2026-12-09T14:29:28Z", { seconds: true })).toBe("2026-12-09 22:29:28");
  });

  it("跨日时按北京时间取日期", () => {
    expect(formatDate("2026-12-17T17:30:00Z")).toBe("2026-12-18");
  });

  it("空值与非法值返回占位符", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime(undefined)).toBe("—");
    expect(formatDateTime("not-a-date")).toBe("—");
  });
});

describe("formatRelativeTime", () => {
  const now = new Date("2026-12-13T12:00:00Z");

  it("一分钟内显示刚刚（含时钟漂移的未来时间）", () => {
    expect(formatRelativeTime("2026-12-13T11:59:30Z", now)).toBe("刚刚");
    expect(formatRelativeTime("2026-12-13T12:00:30Z", now)).toBe("刚刚");
  });

  it("分钟与小时", () => {
    expect(formatRelativeTime("2026-12-13T11:48:00Z", now)).toBe("12 分钟前");
    expect(formatRelativeTime("2026-12-13T09:00:00Z", now)).toBe("3 小时前");
  });

  it("超过 7 天回退到绝对时间", () => {
    expect(formatRelativeTime("2026-12-05T12:00:00Z", now)).toBe("2026-12-05 20:00");
  });

  it("空值返回占位符", () => {
    expect(formatRelativeTime(null, now)).toBe("—");
  });
});
