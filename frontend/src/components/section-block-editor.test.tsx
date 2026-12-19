import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { ConfirmProvider } from "./confirm-dialog";
import { SectionBlockEditor } from "./section-block-editor";

function Harness({
  initialBlocks,
  readOnly = false,
}: {
  initialBlocks: Record<string, unknown>[];
  readOnly?: boolean;
}) {
  const [blocks, setBlocks] = useState<Record<string, unknown>[]>(initialBlocks);
  return (
    <SectionBlockEditor blocks={blocks} onChange={setBlocks} images={[]} readOnly={readOnly} />
  );
}

const TABLE_BLOCKS = [
  {
    type: "table",
    caption: "资格与业绩",
    headers: ["项目", "内容"],
    rows: [["近三年业绩", "3 个"]],
  },
];

function renderEditor(
  initialBlocks: Record<string, unknown>[] = TABLE_BLOCKS,
  readOnly = false,
) {
  return render(
    <ConfirmProvider>
      <Harness initialBlocks={initialBlocks} readOnly={readOnly} />
    </ConfirmProvider>,
  );
}

afterEach(() => cleanup());

describe("SectionBlockEditor 表格块编辑", () => {
  it("只读模式下禁用全部编辑控件并提示只读", () => {
    renderEditor(TABLE_BLOCKS, true);

    for (const name of ["段落", "列表", "表格", "行", "列", "删除末行", "删除末列", "删除块", "上移", "下移"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    expect(screen.getByDisplayValue("项目")).toBeDisabled();
    expect(screen.getByDisplayValue("近三年业绩")).toBeDisabled();
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByText(/只读视图/)).toBeInTheDocument();
  });

  it("表格单元格保留最小宽度，新增列后可横向滚动", () => {
    renderEditor();

    const table = screen.getByDisplayValue("项目").closest("table") as HTMLTableElement;
    expect(table).toHaveClass("w-full");
    expect(table.parentElement).toHaveClass("overflow-x-auto");

    let headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(2);
    for (const header of headers) {
      expect(header).toHaveClass("min-w-[130px]");
    }
    for (const cell of Array.from(table.querySelectorAll("tbody td"))) {
      expect(cell).toHaveClass("min-w-[130px]");
    }

    fireEvent.click(screen.getByRole("button", { name: "列" }));
    fireEvent.click(screen.getByRole("button", { name: "列" }));
    headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(4);
    for (const header of headers) {
      expect(header).toHaveClass("min-w-[130px]");
    }
    expect(table.querySelectorAll("tbody td")).toHaveLength(4);
  });

  it("已填写内容时删除末行/末列/内容块需二次确认，取消不丢数据", async () => {
    renderEditor();
    const table = screen.getByDisplayValue("项目").closest("table") as HTMLTableElement;

    // 删除末行：弹出确认，取消后保留已填内容
    fireEvent.click(screen.getByRole("button", { name: "删除末行" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("删除表格末行？")).toBeInTheDocument();
    expect(within(dialog).getByText(/末行已填写内容/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByDisplayValue("近三年业绩")).toBeInTheDocument();

    // 新增一列并填写内容后删除末列：同样先确认
    fireEvent.click(screen.getByRole("button", { name: "列" }));
    const rowInputs = table.querySelectorAll("tbody tr input");
    expect(rowInputs).toHaveLength(3);
    fireEvent.change(rowInputs[2], { target: { value: "合同复印件" } });
    fireEvent.click(screen.getByRole("button", { name: "删除末列" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("删除表格末列？")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(table.querySelectorAll("thead th")).toHaveLength(3);
    expect(screen.getByDisplayValue("合同复印件")).toBeInTheDocument();

    // 删除整块：有内容时同样确认
    fireEvent.click(screen.getAllByRole("button", { name: "删除块" })[0]);
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("删除该内容块？")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.contains(table)).toBe(true);
  });

  it("确认后删除末行/末列/内容块；空行直接删除不打扰", async () => {
    renderEditor();
    const table = screen.getByDisplayValue("项目").closest("table") as HTMLTableElement;

    // 确认删除已填写末行
    fireEvent.click(screen.getByRole("button", { name: "删除末行" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "删除末行" }));
    await waitFor(() => expect(screen.queryByDisplayValue("近三年业绩")).toBeNull());
    expect(table.querySelectorAll("tbody tr")).toHaveLength(0);

    // 空行删除不弹确认（直接生效）
    fireEvent.click(screen.getByRole("button", { name: "行" }));
    expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "删除末行" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(table.querySelectorAll("tbody tr")).toHaveLength(0);

    // 确认删除已填写末列
    fireEvent.click(screen.getByRole("button", { name: "行" }));
    const rowInputs = table.querySelectorAll("tbody tr input");
    fireEvent.change(rowInputs[0], { target: { value: "近三年业绩" } });
    fireEvent.change(rowInputs[1], { target: { value: "3 个" } });
    fireEvent.click(screen.getByRole("button", { name: "删除末列" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("删除表格末列？")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "删除末列" }));
    await waitFor(() => expect(table.querySelectorAll("thead th")).toHaveLength(1));

    // 确认删除有内容的整块
    fireEvent.click(screen.getAllByRole("button", { name: "删除块" })[0]);
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "删除块" }));
    expect(await screen.findByText(/本章节为空/)).toBeInTheDocument();
  });
});
