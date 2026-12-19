import { describe, expect, it } from "vitest";

import { PERMISSION_LABELS, permissionGroups, permissionLabel } from "./permission-labels";

describe("permissionLabel", () => {
  it("把已知权限码翻译成中文", () => {
    expect(permissionLabel("tenant:settings:manage")).toBe("管理企业设置");
    expect(permissionLabel("project:approve")).toBe("审批项目");
    expect(permissionLabel("audit:read")).toBe("查看审计日志");
  });

  it("未收录的权限码原样返回，不隐藏新权限", () => {
    expect(permissionLabel("brand_new:permission")).toBe("brand_new:permission");
  });

  it("通配符权限有独立说明", () => {
    expect(permissionLabel("asset:*")).toBe("全部资产权限");
    expect(permissionLabel("knowledge:*")).toBe("全部知识库权限");
  });

  it("映射表里没有空标签", () => {
    for (const [code, label] of Object.entries(PERMISSION_LABELS)) {
      expect(code.length).toBeGreaterThan(0);
      expect(label.length).toBeGreaterThan(0);
      expect(label).not.toBe(code);
    }
  });
});

describe("permissionGroups", () => {
  it("覆盖全部权限码且不重复", () => {
    const groups = permissionGroups();
    const codes = groups.flatMap((group) => group.codes);
    expect(codes).toHaveLength(Object.keys(PERMISSION_LABELS).length);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("按业务域分组，企业类聚在一起", () => {
    const groups = permissionGroups();
    const enterprise = groups.find((group) => group.label === "企业与成员");
    expect(enterprise?.codes).toEqual(
      expect.arrayContaining(["tenant:read", "user:manage", "role:assign", "org:manage"]),
    );
  });

  it("组顺序稳定（企业与成员在前，审计在后）", () => {
    const labels = permissionGroups().map((group) => group.label);
    expect(labels[0]).toBe("企业与成员");
    expect(labels.indexOf("审计")).toBeGreaterThan(labels.indexOf("合规"));
  });
});
