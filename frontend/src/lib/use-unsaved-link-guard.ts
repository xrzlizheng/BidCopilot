"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { useConfirm } from "@/components/confirm-dialog";

/**
 * 有未保存修改时拦截站内链接跳转（含侧边栏、卡片内 Link 等）。
 *
 * 为什么不用 beforeunload：Next.js 客户端路由跳转不会触发 beforeunload；
 * 在 document 捕获阶段拦下 <a> 点击，确认后再用 router.push 跳转，
 * 这样既拦住侧边栏/页面内链接，也不会丢掉正常的外链、新窗口与下载。
 */
export function useUnsavedLinkGuard({
  enabled,
  title,
  description,
  confirmText,
  onLeave,
}: {
  enabled: boolean;
  title: string;
  description: string;
  confirmText?: string;
  onLeave?: () => void;
}) {
  const router = useRouter();
  const confirm = useConfirm();

  useEffect(() => {
    if (!enabled) return;
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      // 同页锚点/查询不变（如页内锚点）不拦截
      if (url.pathname === window.location.pathname && url.search === window.location.search) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void (async () => {
        const ok = await confirm({ title, description, confirmText, tone: "danger" });
        if (!ok) return;
        onLeave?.();
        router.push(`${url.pathname}${url.search}${url.hash}`);
      })();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [enabled, title, description, confirmText, onLeave, confirm, router]);
}
