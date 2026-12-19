/**
 * 成员角色草稿的纯逻辑：判断是否有改动、批量保存是否被高风险改动阻断。
 *
 * 抽成独立模块是为了可单测——页面里直接内联判断时，「批量保存夹带撤销管理员」
 * 这类分支只能靠手工点，容易漏回归。
 */

export const ADMIN_ROLE_CODE = "tenant_admin";

/** 角色集合是否等价（与顺序无关）。 */
export function sameRoles(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((code) => setB.has(code));
}

export type RoleDraftUser = {
  id: string;
  display_name: string;
  roles: string[];
};

/** 返回仍有未保存角色改动的成员。 */
export function unsavedRoleUsers(
  users: RoleDraftUser[],
  drafts: Record<string, string[]>,
): RoleDraftUser[] {
  return users.filter((user) => !sameRoles(drafts[user.id] ?? user.roles, user.roles));
}

/**
 * 批量保存前的高风险检查：批量不应绕过「撤销管理员」的二次确认。
 * 返回阻断原因（给用户看），无风险时返回 null。
 */
export function bulkSaveBlockReason(
  users: RoleDraftUser[],
  drafts: Record<string, string[]>,
): string | null {
  for (const user of unsavedRoleUsers(users, drafts)) {
    const next = drafts[user.id] ?? user.roles;
    if (user.roles.includes(ADMIN_ROLE_CODE) && !next.includes(ADMIN_ROLE_CODE)) {
      return `「${user.display_name}」将被撤销企业管理员，请单独保存并确认后再试。`;
    }
  }
  return null;
}
