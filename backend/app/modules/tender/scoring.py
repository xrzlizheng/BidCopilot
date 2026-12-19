"""评分表的列绑定、PDF 续表与分项。原始 block 和取证坐标始终由 parser 生成。"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pdfplumber.page import Page

    from app.modules.tender.parser import Block


_ITEM = (
    "评分项", "评审因素", "评审项目", "评审内容", "评分内容", "评标因素", "评分因素",
    "评标方法", "评审项", "评审点", "项目",
)
_CRITERIA = (
    "评分标准", "评审标准", "评分细则", "评审细则", "评审要素", "评标要点",
    "评审说明", "标准", "说明",
)
_SCORE = re.compile(r"(?:最高|满)?(?:分值|分数|得分|权重)(?:区间)?(?:[（(][分%％][）)])?")
_POINTS = re.compile(r"(?:满分|最高)?\s*(\d{1,3}(?:\.\d+)?)\s*[分％%]?")
_RANGE = re.compile(r"\d{1,3}(?:\.\d+)?\s*[-—~～至]\s*(\d{1,3}(?:\.\d+)?)\s*分?")
_TOTAL = re.compile(r"[（(](?:满分|共)?\d+(?:\.\d+)?分[）)]$")
_SUMMARY = re.compile(r"(?:合计|总计|小计|总分|满分)[：:]?")


@dataclass(frozen=True)
class _Columns:
    item: int
    score: int
    criteria: int | None
    category: int | None
    interval: bool

    def points(self, text: str) -> float | None:
        match = (_RANGE if self.interval else _POINTS).fullmatch(text.strip())
        return float(match[1]) if match else None


def _header(cells: dict[int, str]) -> _Columns | None:
    labels = {col: "".join(text.split()) for col, text in cells.items() if text}
    if len(labels) < 2 or any(len(s) > 12 or "：" in s or "。" in s for s in labels.values()):
        return None

    def find(aliases: tuple[str, ...]) -> int | None:
        return next((c for alias in aliases for c, s in labels.items() if alias in s), None)

    score = next((c for c, s in labels.items() if _SCORE.fullmatch(_TOTAL.sub("", s))), None)
    item = find(_ITEM)
    if score is None or item is None or score == item:
        return None
    return _Columns(
        item, score, find(_CRITERIA), find(("类别", "评分类型", "评审部分")), "区间" in labels[score]
    )


def _item_name(text: str) -> str:
    return _TOTAL.sub("", text.replace("\n", "").strip()).strip()


def _continues(rows: list[list[str | None]], columns: _Columns) -> bool:
    # 续页首行允许上页未完的细则；若分值位置出现其它标题（如单价）则是新表。
    first = rows[0]
    if first[columns.score]:
        return columns.points(first[columns.score] or "") is not None
    if columns.criteria is None or not first[columns.criteria] or _item_name(first[columns.item] or ""):
        return False
    return len(rows) == 1 or columns.points(rows[1][columns.score] or "") is not None


def pdf_tables(
    page: Page,
) -> Iterator[tuple[tuple[float, float, float, float], tuple[float, ...], list[list[str | None]]]]:
    # 无描边的填色块（页面底色、文本高亮）会制造整页单列表，并在真实表中横切单元格。
    # 保留细矩形画成的格线和带描边的矩形；仅针对表格探测过滤，不改文字层。
    grid = page.filter(
        lambda obj: obj["object_type"] != "rect" or obj["stroke"]
        or min(obj["width"], obj["height"]) <= 2
    )
    for table in grid.find_tables():
        edges = tuple(column.bbox[0] for column in table.columns) + (table.bbox[2],)
        yield table.bbox, edges, table.extract()


@dataclass
class PdfTableLayout:
    """仅合并相邻页边界位置一致的评分表，保持表索引和逻辑行号连续。"""

    index: int = -1
    page: int = 0
    edges: tuple[float, ...] = ()
    columns: _Columns | None = None
    next_row: int = 0

    def start(self, page: int, edges: tuple[float, ...], rows: list[list[str | None]]) -> int:
        same_grid = len(edges) == len(self.edges) and all(
            abs(x - y) <= 3 for x, y in zip(edges, self.edges, strict=True)
        )
        if not (self.columns and page == self.page + 1 and same_grid and _continues(rows, self.columns)):
            self.index += 1
            self.next_row = 0
            self.columns = None
            for row in rows:
                self.columns = _header({c: text for c, text in enumerate(row) if text})
                if self.columns:
                    break
        self.page, self.edges = page, edges
        first = self.next_row
        self.next_row += len(rows)
        return first


@dataclass
class ScoreRow:
    item: str
    score: float
    criteria: str | None
    category: str
    evidence: Block


def _scoring_tables(blocks: list[Block]) -> Iterator[tuple[int, _Columns, list[dict[int, Block]]]]:
    tables: dict[int, dict[int, dict[int, Block]]] = defaultdict(lambda: defaultdict(dict))
    for block in blocks:
        if (
            block.kind == "table_cell" and block.table_index is not None
            and block.row is not None and block.col is not None
        ):
            tables[block.table_index][block.row][block.col] = block
    for index, rows in tables.items():
        ordered = [rows[r] for r in sorted(rows)]
        for pos, cells in enumerate(ordered):
            columns = _header({c: b.text for c, b in cells.items()})
            if columns:
                yield index, columns, ordered[pos + 1:]
                break


def scoring_table_indexes(blocks: list[Block]) -> set[int]:
    return {index for index, _, _ in _scoring_tables(blocks)}


def _excerpt(text: str) -> str:
    return text if len(text) <= 38 else f"{text[:18]}…{text[-18:]}"


def _label(criteria: str) -> str:
    text = criteria.replace("\n", "").strip()
    head = re.split(r"[：:]", text, maxsplit=1)[0].strip()
    if head and head != text and len(head) <= 30:
        return head
    standard = re.search(r"《[^》]{1,50}》", text)
    if standard:
        return standard[0]
    # 编号后的顿号属于条目，不能把「1、项目经理……」缩到只剩「1」。
    clause = re.split(r"[，。；,;]|得\d+(?:\.\d+)?分", text, maxsplit=1)[0]
    return _excerpt(clause)


def _named_subitems(table: list[ScoreRow]) -> Iterator[ScoreRow]:
    # 标准名称、冒号前缀等只是展示标签，不可作为两行真实细则相同的证据。
    unique: dict[tuple[str, str, float], ScoreRow] = {}
    for row in table:
        key = (row.item, "".join((row.criteria or "").split()), row.score)
        unique.setdefault(key, row)
    counts = Counter(row.item for row in unique.values())
    groups: dict[str, list[ScoreRow]] = defaultdict(list)
    for row in unique.values():
        if counts[row.item] > 1 and row.criteria:
            groups[f"{row.item}｜{_label(row.criteria)}"].append(row)
    for label, group in groups.items():
        if len(group) == 1:
            group[0].item = label
            continue
        for index, row in enumerate(group, 1):
            detail = (row.criteria or "").replace("\n", "").strip()
            row.item = f"{row.item}｜{index}. {_excerpt(detail)}"
    yield from unique.values()


def score_rows(blocks: list[Block]) -> Iterator[ScoreRow]:
    for _, columns, rows in _scoring_tables(blocks):
        table: list[ScoreRow] = []
        item = category = ""
        for cells in rows:
            detail = cells.get(columns.criteria) if columns.criteria is not None else None
            title = cells.get(columns.item)
            name = _item_name(title.text) if title else ""
            value = cells.get(columns.score)
            # 空标题可能是合并格，也可能是合计行；先判别行类型，再继承上一行名称。
            if any(
                _SUMMARY.fullmatch(_item_name("".join(cell.text.split())))
                for col, cell in cells.items() if col != columns.score
            ):
                item = ""
                continue
            if not value:
                if table and detail and not name and detail.page != table[-1].evidence.page:
                    table[-1].criteria = (table[-1].criteria or "") + detail.text
                continue
            points = columns.points(value.text)
            if points is None:
                continue
            # 合并格只在首行提供文字；每个分值都以本行的细则定位，不复用首行坐标。
            if title or not detail:
                item = name
            if columns.category is not None and columns.category in cells:
                category = cells[columns.category].text.replace("\n", "")
            if not item or item.isdigit() or "合计" in item:
                continue
            table.append(ScoreRow(item, points, detail.text if detail else None, category, detail or title or value))
        yield from _named_subitems(table)
