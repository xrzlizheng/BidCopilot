import { describe, expect, it } from "vitest";

import { errorCodeLabel, formatErrorCode } from "./error-labels";

describe("error labels", () => {
  it("maps common gateway error codes", () => {
    expect(errorCodeLabel("config_missing")).toBe("接入配置缺失");
    expect(errorCodeLabel("rate_limited")).toBe("请求限流");
    expect(errorCodeLabel("unavailable")).toBe("服务不可用");
    expect(errorCodeLabel("transport_error")).toBe("上游连接失败");
    expect(formatErrorCode("config_missing")).toBe("接入配置缺失（config_missing）");
  });

  it("keeps unknown codes visible", () => {
    expect(errorCodeLabel("future_error")).toBe("future_error");
    expect(formatErrorCode("future_error")).toBe("future_error");
  });
});
