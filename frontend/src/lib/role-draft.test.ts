import { describe, expect, it } from "vitest";

import { bulkSaveBlockReason, sameRoles, unsavedRoleUsers } from "./role-draft";

const USERS = [
  { id: "u1", display_name: "管理员甲", roles: ["tenant_admin", "bid_engineer"] },
  { id: "u2", display_name: "工程师乙", roles: ["bid_engineer"] },
];

describe("sameRoles", () => {
  it("与顺序无关", () => {
    expect(sameRoles(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameRoles(["a"], ["a", "b"])).toBe(false);
    expect(sameRoles(["a", "b"], ["a", "c"])).toBe(false);
  });
});

describe("unsavedRoleUsers", () => {
  it("只返回真正有改动的成员", () => {
    const drafts = { u1: ["tenant_admin", "bid_engineer"], u2: ["bid_engineer", "compliance"] };
    expect(unsavedRoleUsers(USERS, drafts).map((u) => u.id)).toEqual(["u2"]);
  });

  it("草稿缺失时按未改动处理", () => {
    expect(unsavedRoleUsers(USERS, {})).toEqual([]);
  });
});

describe("bulkSaveBlockReason", () => {
  it("批量保存夹带撤销管理员时阻断并点名", () => {
    const drafts = { u1: ["bid_engineer"], u2: ["bid_engineer"] };
    expect(bulkSaveBlockReason(USERS, drafts)).toContain("管理员甲");
    expect(bulkSaveBlockReason(USERS, drafts)).toContain("撤销企业管理员");
  });

  it("普通角色调整不阻断", () => {
    const drafts = { u1: ["tenant_admin", "bid_engineer"], u2: ["bid_engineer", "compliance"] };
    expect(bulkSaveBlockReason(USERS, drafts)).toBeNull();
  });

  it("管理员新增角色不阻断", () => {
    const drafts = { u1: ["tenant_admin", "bid_engineer", "compliance"], u2: ["bid_engineer"] };
    expect(bulkSaveBlockReason(USERS, drafts)).toBeNull();
  });
});
