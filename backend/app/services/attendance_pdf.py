"""Attendance reports as PDF (FR-313): the same data as the CSV exports, laid out for printing on A4 landscape.

PyMuPDF is not thread-safe and `kb/parsers.py` uses it on the event loop, so call these there too, not in a
worker thread (about 0.2 s for 40 students × 14 sessions).
"""
from bisect import bisect_right
from collections.abc import Sequence
from dataclasses import dataclass, field

import pymupdf

PAGE_W, PAGE_H = 842, 595          # A4 landscape, points
MARGIN = 36
BOTTOM = PAGE_H - MARGIN - 14      # rows stop here; the footer sits below
ROW_H = 16
SIZE = 9
PAD = 4
INK, MUTED, RULE, HEAD_BG = (0.1, 0.12, 0.16), (0.4, 0.44, 0.5), (0.82, 0.85, 0.89), (0.92, 0.95, 0.99)

SESSION_COL_W = 36                 # one narrow column per class session in the grid
STATUS_LABELS = {"present": "Present", "late": "Late", "excused": "Excused", "absent": "Absent",
                 "not_recorded": "Not recorded"}


@dataclass
class Table:
    title: str
    columns: Sequence[tuple[str, float]]     # (header, width); "\n" in a header makes a second line
    rows: Sequence[Sequence[str]]
    left: int = 2                            # this many leading columns are left-aligned, the rest centred


@dataclass
class _Fonts:
    """Helvetica, or the built-in CJK font for text Helvetica can't draw (e.g. Chinese names)."""
    regular: pymupdf.Font = field(default_factory=lambda: pymupdf.Font("helv"))
    bold: pymupdf.Font = field(default_factory=lambda: pymupdf.Font("hebo"))
    wide: pymupdf.Font = field(default_factory=lambda: pymupdf.Font("cjk"))

    def pick(self, text: str, bold: bool) -> pymupdf.Font:
        font = self.bold if bold else self.regular
        return font if all(font.has_glyph(ord(ch)) for ch in text) else self.wide


class _Writer:
    def __init__(self, title: str, details: Sequence[str]):
        self.doc = pymupdf.open()
        self.doc.set_metadata({"title": title, "creator": "SmartClass"})
        self.fonts = _Fonts()
        self.pending: dict[tuple, pymupdf.TextWriter] = {}    # colour -> text not yet on the page
        self.page = None
        self._new_page()
        self._text(MARGIN, self.y + 12, title, size=16, bold=True)
        self.y += 24
        for line in details:
            self._text(MARGIN, self.y + 8, self._fit(line, PAGE_W - 2 * MARGIN, SIZE, False), color=MUTED)
            self.y += 13
        self.y += 6

    def _flush(self) -> None:
        """Puts the page's text down in one go per colour; one write per cell is several times slower."""
        for color, writer in self.pending.items():
            writer.write_text(self.page, color=color)
        self.pending = {}

    def _new_page(self) -> None:
        self._flush()
        self.page = self.doc.new_page(width=PAGE_W, height=PAGE_H)
        self.y = MARGIN

    def _text(self, x: float, y: float, text: str, *, size: float = SIZE, bold: bool = False, color=INK) -> None:
        if not text:
            return
        writer = self.pending.setdefault(color, pymupdf.TextWriter(self.page.rect))
        writer.append((x, y), text, font=self.fonts.pick(text, bold), fontsize=size)

    def _width(self, text: str, size: float, bold: bool) -> float:
        return self.fonts.pick(text, bold).text_length(text, fontsize=size)

    def _fit(self, text: str, width: float, size: float, bold: bool) -> str:
        """The text, cut with "..." when it is wider than its cell."""
        if self._width(text, size, bold) <= width:
            return text
        keep = bisect_right(range(len(text)), width, key=lambda n: self._width(text[:n] + "...", size, bold)) - 1
        return text[:max(keep, 0)].rstrip() + "..."

    def _cell(self, x: float, y: float, width: float, text: str, *, centred: bool, bold: bool = False) -> None:
        text = self._fit(text, width - 2 * PAD, SIZE, bold)
        offset = (width - self._width(text, SIZE, bold)) / 2 if centred else PAD
        self._text(x + offset, y, text, bold=bold)

    def _header(self, table: Table) -> None:
        lines = max(label.count("\n") + 1 for label, _ in table.columns)
        height = 6 + 11 * lines
        total = sum(w for _, w in table.columns)
        self.page.draw_rect(pymupdf.Rect(MARGIN, self.y, MARGIN + total, self.y + height), color=None, fill=HEAD_BG)
        x = MARGIN
        for i, (label, width) in enumerate(table.columns):
            for n, line in enumerate(label.split("\n")):
                self._cell(x, self.y + 12 + 11 * n, width, line, centred=i >= table.left, bold=True)
            x += width
        self.y += height

    def table(self, table: Table) -> None:
        # Keep the title, the header and at least two rows together
        if self.y + 20 + 28 + 2 * ROW_H > BOTTOM:
            self._new_page()
        self._text(MARGIN, self.y + 11, table.title, size=11, bold=True)
        self.y += 18
        self._header(table)
        total = sum(w for _, w in table.columns)
        for row in table.rows:
            if self.y + ROW_H > BOTTOM:
                self._new_page()
                self._header(table)
            x = MARGIN
            for i, ((_, width), value) in enumerate(zip(table.columns, row, strict=True)):
                self._cell(x, self.y + 11, width, value, centred=i >= table.left)
                x += width
            self.y += ROW_H
            self.page.draw_line((MARGIN, self.y), (MARGIN + total, self.y), color=RULE, width=0.5)
        self.y += 16

    def finish(self, footer: str) -> bytes:
        self._flush()
        pages = self.doc.page_count
        for number, self.page in enumerate(self.doc, start=1):
            self._text(MARGIN, PAGE_H - MARGIN + 4, footer, size=8, color=MUTED)
            label = f"Page {number} of {pages}"
            self._text(PAGE_W - MARGIN - self._width(label, 8, False), PAGE_H - MARGIN + 4, label, size=8, color=MUTED)
            self._flush()
        self.doc.subset_fonts()    # without this one Chinese name would embed the whole CJK font
        data = self.doc.tobytes(garbage=4, deflate=True)
        self.doc.close()
        return data


def session_pdf(details: Sequence[str], rows: Sequence[Sequence[str]], generated: str) -> bytes:
    """One session. rows: (matric no, name, status, detected at, overridden)."""
    writer = _Writer("Attendance: class session", details)
    counts: dict[str, int] = {}
    for row in rows:
        counts[row[2]] = counts.get(row[2], 0) + 1
    summary = ", ".join(f"{STATUS_LABELS[s]} {counts[s]}" for s in STATUS_LABELS if s in counts)
    writer.table(Table(
        f"{len(rows)} students" + (f": {summary}" if summary else ""),
        [("Matric No", 90), ("Name", 330), ("Status", 110), ("Detected at", 120), ("Overridden", 120)],
        [(matric, name, STATUS_LABELS[status], detected, overridden)
         for matric, name, status, detected, overridden in rows],
    ))
    return writer.finish(generated)


def class_pdf(
    details: Sequence[str], session_labels: Sequence[str], rows: Sequence[dict], letters: dict[str, str], generated: str,
) -> bytes:
    """One class over a date range: totals per student, then the student × session grid (as many
    tables as the sessions need). session_labels: 'YYYY-MM-DD HH:MM'; rows: class_report() rows."""
    writer = _Writer("Attendance report", details)
    writer.table(Table(
        "Summary",
        [("Matric No", 90), ("Name", 290), ("Present", 60), ("Late", 60), ("Excused", 60), ("Absent", 60),
         ("Attended", 75), ("Rate", 75)],
        [(r["matric_no"], r["name"], str(c.present), str(c.late), str(c.excused), str(c.absent),
          f"{c.attended}/{c.counted_sessions}", f"{c.rate}%" if c.rate is not None else "-")
         for r in rows for c in [r["counts"]]],
    ))
    fixed = [("Matric No", 80.0), ("Name", 150.0)]
    per_table = int((PAGE_W - 2 * MARGIN - sum(w for _, w in fixed)) // SESSION_COL_W)
    key = ", ".join(f"{letter} = {STATUS_LABELS[status]}" for status, letter in letters.items())
    for start in range(0, len(session_labels), per_table):
        chunk = session_labels[start:start + per_table]
        first, last = start + 1, start + len(chunk)
        span = f"Session {first}" if first == last else f"Sessions {first} to {last}"
        writer.table(Table(
            f"{span} of {len(session_labels)} ({key})",
            fixed + [(_grid_header(label), SESSION_COL_W) for label in chunk],
            [(r["matric_no"], r["name"], *[letters[s] for s in r["statuses"][start:start + per_table]]) for r in rows],
        ))
    return writer.finish(generated)


def _grid_header(label: str) -> str:
    """'2026-10-05 08:00' → '05/10' over '08:00'; the years are in the report's date range."""
    day, _, time = label.partition(" ")
    parts = day.split("-")
    return f"{parts[2]}/{parts[1]}\n{time}" if len(parts) == 3 else label
