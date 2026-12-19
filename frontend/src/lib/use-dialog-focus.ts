"use client";

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

// 多个模态可能嵌套（例如合同抽屉上再弹确认框）。用栈保证只有最上层响应键盘，
// 同时用栈长度作为 body 滚动锁的引用计数，避免内层关闭时提前解锁背景。
const dialogStack: HTMLElement[] = [];
let bodyOverflowBeforeLock = "";

type DialogFocusOptions<T extends HTMLElement> = {
  open: boolean;
  dialogRef: RefObject<T | null>;
  onEscape?: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  initialFocusSelector?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
};

function focusableElements(dialog: HTMLElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.getAttribute("aria-hidden") !== "true" && !element.hasAttribute("hidden"),
  );
}

/**
 * 模态对话框的统一焦点管理：初始聚焦、Tab / Shift+Tab 循环、Escape 关闭、
 * 关闭后把焦点还给触发控件。只负责焦点，不替代各对话框自己的业务状态。
 */
export function useDialogFocus<T extends HTMLElement>({
  open,
  dialogRef,
  onEscape,
  initialFocusRef,
  initialFocusSelector,
  returnFocusRef,
}: DialogFocusOptions<T>): void {
  const escapeRef = useRef(onEscape);
  useEffect(() => {
    escapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const returnTarget =
      returnFocusRef?.current ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (dialogStack.length === 0) {
      bodyOverflowBeforeLock = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    dialogStack.push(dialog);
    const timer = window.setTimeout(() => {
      const initial =
        initialFocusRef?.current ??
        (initialFocusSelector ? dialog?.querySelector<HTMLElement>(initialFocusSelector) : null) ??
        (dialog ? focusableElements(dialog)[0] : null) ??
        dialog;
      initial?.focus();
    }, 0);

    function onKeyDown(event: KeyboardEvent) {
      if (dialogStack[dialogStack.length - 1] !== dialog) return;
      if (event.key === "Escape" && escapeRef.current) {
        event.preventDefault();
        escapeRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = focusableElements(dialog);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
      const index = dialogStack.lastIndexOf(dialog);
      if (index !== -1) dialogStack.splice(index, 1);
      if (dialogStack.length === 0) {
        document.body.style.overflow = bodyOverflowBeforeLock;
      }
      // 触发按钮可能正处于异步防重复提交的 disabled 状态；等下一帧让 React
      // 完成状态恢复后再归还焦点，避免 focus() 在 disabled 按钮上静默失败。
      window.requestAnimationFrame(() => {
        const targetInsideOpenDialog =
          returnTarget !== null && dialogStack.some((item) => item.contains(returnTarget));
        if (
          returnTarget?.isConnected &&
          (dialogStack.length === 0 || targetInsideOpenDialog)
        ) {
          returnTarget.focus({ preventScroll: true });
        }
      });
    };
  }, [dialogRef, initialFocusRef, initialFocusSelector, open, returnFocusRef]);
}
