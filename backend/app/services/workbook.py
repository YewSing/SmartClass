"""Readable Excel workbooks for the lecturer's exports (interaction report, analytics).

A workbook is a "Summary" sheet and then one table per sheet: a coloured heading row that stays in view, filters,
real dates and numbers (so Excel can sort and add them up), percentages with a bar, and coloured status words.
Text is always stored as text, never as a formula.
"""
from __future__ import annotations

import io
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.formatting.rule import DataBarRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.properties import PageSetupProperties

MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

_FORMATS = {"int": "0", "number": "0.00", "percent": '0.0"%"', "date": "d mmm yyyy", "time": "hh:mm"}
_WIDTHS = {"int": 12, "number": 14, "percent": 14, "date": 14, "time": 9}
_TONES = {"green": ("DCFCE7", "15803D"), "orange": ("FFF7ED", "C2410C"), "red": ("FEE2E2", "B91C1C"),
          "gray": ("F3F4F6", "4B5563")}
_HEAD = PatternFill("solid", fgColor="1D4ED8")
_LINE = Border(bottom=Side(style="thin", color="E5E7EB"))
_MAX_WIDTH = 60


@dataclass(frozen=True)
class Col:
    title: str
    kind: str = "text"                      # text | int | number | percent (0-100) | date | time
    tones: dict[str, str] | None = None     # cell text -> green | orange | red | gray


def _put(ws, row: int, col: int, value, kind: str = "text"):
    cell = ws.cell(row=row, column=col)
    if isinstance(value, str):
        cell.value = ILLEGAL_CHARACTERS_RE.sub("", value)
        cell.data_type = "s"
        cell.quotePrefix = value.startswith(("=", "+", "-", "@"))     # stays text when the cell is edited
    else:
        cell.value = value
        if kind in _FORMATS:
            cell.number_format = _FORMATS[kind]
    return cell


class Book:
    def __init__(self, title: str):
        self.wb = Workbook()
        ws = self.summary = self.wb.active
        ws.title = "Summary"
        ws.sheet_view.showGridLines = False
        _put(ws, 1, 1, title).font = Font(bold=True, size=16, color="1D4ED8")
        ws.column_dimensions["A"].width = 44
        ws.column_dimensions["B"].width = 60
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
        self._row = 3

    def facts(self, heading: str, rows: Iterable[tuple]) -> None:
        """A block of the Summary sheet: (label, value) or (label, value, kind) lines under a heading."""
        ws = self.summary
        for col in (1, 2):
            cell = _put(ws, self._row, col, heading if col == 1 else "")
            cell.font, cell.fill = Font(bold=True, color="FFFFFF"), _HEAD
        self._row += 1
        for label, value, *kind in rows:
            _put(ws, self._row, 1, label).font = Font(bold=True)
            _put(ws, self._row, 2, value, kind[0] if kind else "text")
            for col in (1, 2):
                ws.cell(self._row, col).border = _LINE
                ws.cell(self._row, col).alignment = Alignment(vertical="top", horizontal="left", wrap_text=True)
            self._row += 1
        self._row += 1

    def table(self, name: str, cols: Sequence[Col], rows: Sequence[Sequence], empty: str = "Nothing to show.") -> None:
        ws = self.wb.create_sheet(name)
        for c, col in enumerate(cols, 1):
            cell = _put(ws, 1, c, col.title)
            cell.font, cell.fill = Font(bold=True, color="FFFFFF"), _HEAD
            cell.alignment = Alignment(vertical="center", wrap_text=True, horizontal="left" if col.kind == "text" else "center")
        ws.row_dimensions[1].height = 48
        ws.freeze_panes = "A2"
        for r, row in enumerate(rows, 2):
            for c, (col, value) in enumerate(zip(cols, row, strict=True), 1):
                cell = _put(ws, r, c, value, col.kind)
                cell.border = _LINE
                cell.alignment = Alignment(vertical="top", wrap_text=col.kind == "text",
                                           horizontal="left" if col.kind == "text" else "center")
                tone = _TONES.get((col.tones or {}).get(value)) if isinstance(value, str) else None
                if tone:
                    cell.fill, cell.font = PatternFill("solid", fgColor=tone[0]), Font(bold=True, color=tone[1])
        for c, col in enumerate(cols, 1):
            letter = get_column_letter(c)
            longest = max([len(col.title), *(len(str(row[c - 1])) for row in rows if row[c - 1] is not None)])
            ws.column_dimensions[letter].width = (_WIDTHS.get(col.kind)
                                                  or min(_MAX_WIDTH, max(12, longest + 3)))
            if rows and col.kind == "percent":
                ws.conditional_formatting.add(f"{letter}2:{letter}{len(rows) + 1}", DataBarRule(
                    start_type="num", start_value=0, end_type="num", end_value=100, color="93C5FD",
                    minLength=0, maxLength=100))
        if rows:
            ws.auto_filter.ref = ws.dimensions
        else:
            _put(ws, 2, 1, empty).font = Font(italic=True, color="6B7280")
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
        ws.print_title_rows = "1:1"

    def save(self) -> bytes:
        out = io.BytesIO()
        self.wb.save(out)
        return out.getvalue()


def percent_of(part: int, whole: int) -> float | None:
    return round(100 * part / whole, 1) if whole else None


def clock_text(start: datetime | None, end: datetime | None) -> str:
    """`10:00 – 12:00`, with the end's date when it is another day."""
    if start is None:
        return ""
    text = start.strftime("%H:%M")
    if end is None:
        return f"from {text}"
    return f"{text} – {end.strftime('%H:%M')}" + ("" if end.date() == start.date() else f" ({end.day} {end.strftime('%b')})")
