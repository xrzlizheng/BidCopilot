import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useDialogFocus } from "./use-dialog-focus";

function Harness() {
  const [outerOpen, setOuterOpen] = useState(false);
  const [innerOpen, setInnerOpen] = useState(false);
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  useDialogFocus({
    open: outerOpen,
    dialogRef: outerRef,
    onEscape: () => setOuterOpen(false),
    initialFocusSelector: "button",
  });
  useDialogFocus({
    open: innerOpen,
    dialogRef: innerRef,
    onEscape: () => setInnerOpen(false),
    initialFocusSelector: "button",
  });
  return (
    <>
      <button type="button" onClick={() => setOuterOpen(true)}>打开外层</button>
      {outerOpen ? (
        <div ref={outerRef} role="dialog" aria-modal="true" aria-label="外层">
          <button type="button" onClick={() => setInnerOpen(true)}>打开内层</button>
          <button type="button" onClick={() => setOuterOpen(false)}>关闭外层</button>
        </div>
      ) : null}
      {innerOpen ? (
        <div ref={innerRef} role="dialog" aria-modal="true" aria-label="内层">
          <button type="button" onClick={() => setInnerOpen(false)}>关闭内层</button>
        </div>
      ) : null}
    </>
  );
}

describe("useDialogFocus 背景滚动锁", () => {
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("嵌套对话框关闭内层后仍保持锁定，全部关闭后恢复原值", async () => {
    document.body.style.overflow = "scroll";
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "打开外层" }));
    await waitFor(() => expect(document.body.style.overflow).toBe("hidden"));

    fireEvent.click(screen.getByRole("button", { name: "打开内层" }));
    await waitFor(() => expect(document.body.style.overflow).toBe("hidden"));

    fireEvent.click(screen.getByRole("button", { name: "关闭内层" }));
    await waitFor(() => expect(document.body.style.overflow).toBe("hidden"));

    fireEvent.click(screen.getByRole("button", { name: "关闭外层" }));
    await waitFor(() => expect(document.body.style.overflow).toBe("scroll"));
  });

  it("嵌套对话框只让最上层响应 Escape，避免一次按键关闭两层", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "打开外层" }));
    fireEvent.click(screen.getByRole("button", { name: "打开内层" }));
    await screen.findByRole("dialog", { name: "内层" });

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "内层" })).not.toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "外层" })).toBeInTheDocument();
    });
  });
});
