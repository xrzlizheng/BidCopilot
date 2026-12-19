"use client";

import Link from "next/link";

import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge, Button, Card, EmptyState, Input, Loading, PageHeader } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { ApiError, apiFetch } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { formatDateTime } from "@/lib/datetime";
import {
  ADMIN_ROLE_CODE,
  bulkSaveBlockReason,
  sameRoles,
  unsavedRoleUsers,
} from "@/lib/role-draft";
import type { RoleOption, TenantUser } from "@/lib/types";

const USER_STATUS_LABELS: Record<string, string> = {
  active: "启用",
  disabled: "停用",
};

export default function UsersPage() {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);
  const [message, setMessage] = useState<string | null>(null);
  const confirm = useConfirm();
  const [form, setForm] = useState({
    email: "",
    display_name: "",
    password: "",
    role_codes: ["bid_engineer"] as string[],
  });
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});

  const users = useQuery({
    queryKey: ["tenant-users"],
    queryFn: () => apiFetch<TenantUser[]>("/users"),
  });
  const roles = useQuery({
    queryKey: ["tenant-roles"],
    queryFn: () => apiFetch<RoleOption[]>("/roles"),
  });

  useEffect(() => {
    if (!users.data) return;
    // 只给「还没有草稿」的成员初始化，不能整体覆盖：
    // react-query 的窗口聚焦/失效重取会换掉 users.data，整体覆盖会把用户正在编辑的
    // 未保存角色改动静默清空。
    setDrafts((current) => {
      const next: Record<string, string[]> = {};
      for (const user of users.data ?? []) {
        next[user.id] = current[user.id] ?? [...user.roles];
      }
      return next;
    });
  }, [users.data]);

  // 有未保存的角色改动时，离开页面前让浏览器提示一次，避免切页静默丢草稿。
  const unsavedUsers = unsavedRoleUsers(users.data ?? [], drafts);
  const hasUnsavedRoles = unsavedUsers.length > 0;

  // 逐行保存太啰嗦：一次提交所有未保存的角色改动，失败则保留草稿并提示。
  const saveAllRoles = useMutation({
    mutationFn: async () => {
      // 批量保存不能绕过「撤销管理员」的二次确认（该判断已抽到 lib/role-draft 并有单测）。
      const blocked = bulkSaveBlockReason(users.data ?? [], drafts);
      if (blocked) throw new Error(blocked);
      let saved = 0;
      for (const user of unsavedUsers) {
        try {
          await apiFetch<TenantUser>(`/users/${user.id}`, {
            method: "PATCH",
            body: JSON.stringify({ role_codes: drafts[user.id] ?? user.roles }),
          });
        } catch (error) {
          // 中途失败要说清进度：前面的已落库、后面的没保存，用户才知道该重试谁。
          const detail =
            error instanceof ApiError
              ? `${error.message}（${error.code}）`
              : error instanceof Error
                ? error.message
                : "未知错误";
          throw new Error(
            `已保存 ${saved} 个成员，保存「${user.display_name}」时失败：${detail}`,
          );
        }
        saved += 1;
      }
      return saved;
    },
    onSuccess: (saved) => {
      setMessage(`已保存 ${saved} 个成员的角色。`);
      queryClient.invalidateQueries({ queryKey: ["tenant-users"] });
    },
    onError: (error) => {
      setMessage(
        error instanceof ApiError ? `${error.message}（${error.code}）` : (error as Error).message,
      );
      // 批量中途失败时，前面几个其实已落库：刷新列表让它们回到服务端状态，
      // 只剩真正失败的那个仍标「未保存」（草稿会被保留，不会被覆盖）。
      queryClient.invalidateQueries({ queryKey: ["tenant-users"] });
    },
  });
  useEffect(() => {
    if (!hasUnsavedRoles) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // 现代浏览器忽略自定义文案，但仍需要设置 returnValue 才会弹确认。
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedRoles]);

  const createUser = useMutation({
    mutationFn: () =>
      apiFetch<TenantUser>("/users", {
        method: "POST",
        body: JSON.stringify(form),
      }),
    onSuccess: () => {
      setMessage("用户已创建。");
      setForm({ email: "", display_name: "", password: "", role_codes: ["bid_engineer"] });
      queryClient.invalidateQueries({ queryKey: ["tenant-users"] });
    },
    onError: (error) =>
      setMessage(error instanceof ApiError ? `${error.message}（${error.code}）` : "创建失败"),
  });

  const updateUser = useMutation({
    mutationFn: (payload: { id: string; body: Record<string, unknown> }) =>
      apiFetch<TenantUser>(`/users/${payload.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      setMessage("用户已更新。");
      queryClient.invalidateQueries({ queryKey: ["tenant-users"] });
    },
    onError: (error) =>
      setMessage(error instanceof ApiError ? `${error.message}（${error.code}）` : "更新失败"),
  });

  function toggleFormRole(code: string) {
    setForm((current) => ({
      ...current,
      role_codes: current.role_codes.includes(code)
        ? current.role_codes.filter((item) => item !== code)
        : [...current.role_codes, code],
    }));
  }

  function toggleDraftRole(userId: string, code: string) {    setDrafts((current) => {
      const existing = current[userId] ?? [];
      return {
        ...current,
        [userId]: existing.includes(code)
          ? existing.filter((item) => item !== code)
          : [...existing, code],
      };
    });
  }

  function submitCreate(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    createUser.mutate();
  }

  const roleOptions = roles.data ?? [];

  return (
    <>
      <PageHeader
        title="成员与权限"
        subtitle="分区一「成员与角色」：租户内账号、角色与状态，最后一个管理员不可被停用或降权。"
      />
      <div className="mb-4 flex gap-1 rounded-lg bg-slate-100 p-1">
        <Link
          href="/users"
          className="rounded-md bg-white px-3 py-1.5 text-sm font-medium shadow-sm"
        >
          成员与角色
        </Link>
        <Link
          href="/access"
          className="rounded-md px-3 py-1.5 text-sm text-slate-500 hover:text-slate-800"
        >
          部门与权限策略
        </Link>
      </div>
      {message ? (
        <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
          {message}
        </div>
      ) : null}
      {/* 页面级汇总：多个成员同时改动时，靠行内小字很容易漏看漏保存。 */}
      {hasUnsavedRoles ? (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          <span className="font-medium">
            {unsavedUsers.length} 个成员的角色改动尚未保存
          </span>
          <span className="text-xs text-amber-800">
            切换页面或刷新会丢失这些改动。
          </span>
          <Button
            className="ml-auto h-8 px-3 text-xs"
            onClick={() => saveAllRoles.mutate()}
            disabled={saveAllRoles.isPending}
          >
            {saveAllRoles.isPending ? "保存中…" : "全部保存"}
          </Button>
        </div>
      ) : null}

      <Card className="p-5">
        <h2 className="text-sm font-semibold">新建用户</h2>
        <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={submitCreate}>
          <Input
            type="email"
            placeholder="邮箱 *"
            value={form.email}
            onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
            required
          />
          <Input
            placeholder="显示名称 *"
            value={form.display_name}
            onChange={(event) =>
              setForm((current) => ({ ...current, display_name: event.target.value }))
            }
            required
          />
          <Input
            type="password"
            placeholder="初始密码（≥8 位）*"
            value={form.password}
            onChange={(event) =>
              setForm((current) => ({ ...current, password: event.target.value }))
            }
            required
            minLength={8}
          />
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {roleOptions.map((role) => (
              <label key={role.code} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={form.role_codes.includes(role.code)}
                  onChange={() => toggleFormRole(role.code)}
                />
                {role.name}
              </label>
            ))}
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={createUser.isPending || form.role_codes.length === 0}>
              {createUser.isPending ? "创建中…" : "创建用户"}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="mt-4">
        {users.isLoading ? (
          <Loading />
        ) : users.error ? (
          <div className="p-6 text-sm text-rose-600">{users.error.message}</div>
        ) : !users.data || users.data.length === 0 ? (
          <EmptyState
                text="租户里还没有成员。"
                hint="用上方表单创建第一个成员并分配角色；至少保留一个企业管理员，否则无人能改权限。"
              />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3">用户</th>
                  <th className="whitespace-nowrap px-4 py-3">角色</th>
                  <th className="whitespace-nowrap px-4 py-3">状态</th>
                  <th className="whitespace-nowrap px-4 py-3">最近登录</th>
                  <th className="whitespace-nowrap px-4 py-3">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.data.map((user) => (
                  <tr key={user.id} className="align-top hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-medium">{user.display_name}</div>
                      <div className="text-xs text-slate-500">{user.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        {roleOptions.map((role) => (
                          <label key={role.code} className="flex items-center gap-1 text-xs">
                            <input
                              type="checkbox"
                              checked={(drafts[user.id] ?? []).includes(role.code)}
                              // 后端禁止改自己的角色（避免自我提权/自锁），前端直接禁用，
                              // 否则用户改完点保存才被拒。
                              disabled={user.id === currentUser?.id}
                              onChange={() => toggleDraftRole(user.id, role.code)}
                            />
                            {role.name}
                          </label>
                        ))}
                      </div>
                      {user.id === currentUser?.id ? (
                        <p className="mt-1.5 text-[11px] text-slate-500">
                          不能修改自己的角色；如需调整请由其他管理员操作。
                        </p>
                      ) : null}
                      {/* 勾选只是草稿：明确标出「未保存」，避免用户以为权限已经生效。 */}
                      {!sameRoles(drafts[user.id] ?? user.roles, user.roles) ? (
                        <p className="mt-1.5 text-[11px] text-amber-700">
                          角色已修改，尚未保存
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge tone={user.status === "active" ? "green" : "rose"}>
                        {USER_STATUS_LABELS[user.status] ?? user.status}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                      {user.last_login_at ? formatDateTime(user.last_login_at) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          onClick={async () => {
                            const next = drafts[user.id] ?? user.roles;
                            // 角色没变就不发请求：否则会提示「用户已更新」，让人误以为权限被改过。
                            if (sameRoles(next, user.roles)) {
                              setMessage(`${user.display_name} 的角色没有变化。`);
                              return;
                            }
                            // 撤销管理员是高危动作（可能让租户失去管理入口），单独确认一次。
                            const losesAdmin =
                              user.roles.includes(ADMIN_ROLE_CODE) &&
                              !next.includes(ADMIN_ROLE_CODE);
                            if (losesAdmin) {
                              const ok = await confirm({
                                title: `撤销「${user.display_name}」的企业管理员角色？`,
                                description:
                                  "该账号将失去成员、权限与合规策略的管理能力；若这是最后一个管理员，后端会拒绝保存。",
                                confirmText: "仍要撤销",
                                tone: "danger",
                              });
                              if (!ok) return;
                            }
                            updateUser.mutate({
                              id: user.id,
                              body: { role_codes: next },
                            });
                          }}
                          disabled={updateUser.isPending || sameRoles(drafts[user.id] ?? user.roles, user.roles)}
                          title={
                            sameRoles(drafts[user.id] ?? user.roles, user.roles)
                              ? "角色未改动"
                              : undefined
                          }
                        >
                          保存角色
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={async () => {
                            // 停用会立刻阻断该账号登录，属破坏性操作，先确认；
                            // 启用是恢复性动作，直接执行。
                            if (user.status === "active") {
                              const ok = await confirm({
                                title: `停用「${user.display_name || user.email}」？`,
                                description:
                                  "停用后该账号将无法登录，已登录会话在下次请求时失效；可随时再启用。",
                                confirmText: "停用",
                                tone: "danger",
                              });
                              if (!ok) return;
                            }
                            updateUser.mutate({
                              id: user.id,
                              body: { status: user.status === "active" ? "disabled" : "active" },
                            });
                          }}
                          disabled={updateUser.isPending}
                        >
                          {user.status === "active" ? "停用" : "启用"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
