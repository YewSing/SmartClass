"""Draws the Chapter 5 module, activity and use case diagrams for the report.

1 unit = 1 pt on the page: every picture is 468 pt wide (Letter, 72 pt margins), so a 9 pt label
here is a 9 pt label in the printed report. Plain style, like the draw.io figures in 5.4 to 5.7.

    python docs/diagrams/report/draw.py     # writes the PNGs next to this file
"""
import subprocess
import tempfile
from html import escape
from pathlib import Path

from PIL import ImageFont

OUT = Path(__file__).parent
W, FS = 468, 9
SCALE = 4
_font = ImageFont.truetype("arial.ttf", 90)


def tw(s, fs=FS):
    return _font.getlength(s) * fs / 90


def wrap(s, width, fs=FS):
    lines = []
    for part in s.split("\n"):
        cur = ""
        for word in part.split():
            if cur and tw(cur + " " + word, fs) > width:
                lines.append(cur)
                cur = word
            else:
                cur = (cur + " " + word).strip()
        lines.append(cur)
    return lines


class Pic:
    def __init__(self, name, h):
        self.name, self.h, self.el, self.top, self.boxes, self.warn = name, h, [], [], {}, []

    def text(self, x, y, s, width=999, anchor="middle", bold=False, italic=False, fs=FS, bg=False, maxh=None):
        lines = wrap(s, width, fs)
        lh = fs * 1.2
        if max(tw(line, fs) for line in lines) > width + .5 or (maxh and len(lines) * lh > maxh + .5):
            self.warn.append(f"{self.name}: text too big: {s!r}")
        y0 = y - (len(lines) - 1) * lh / 2 + fs * .35
        if bg:
            w = max(tw(line, fs) for line in lines) + 3
            x0 = x - w / 2 if anchor == "middle" else x - 1.5 if anchor == "start" else x - w + 1.5
            self.top.append(f'<rect x="{x0}" y="{y - len(lines) * lh / 2}" width="{w}" height="{len(lines) * lh}" fill="#fff"/>')
        style = (' font-weight="bold"' if bold else "") + (' font-style="italic"' if italic else "")
        for i, line in enumerate(lines):
            self.top.append(f'<text x="{x}" y="{y0 + i * lh:.2f}" text-anchor="{anchor}" font-size="{fs}"{style}>{escape(line)}</text>')

    def lanes(self, spec):
        """spec: [(title, width)]"""
        x = 0.5
        self.el.append(f'<rect x=".5" y=".5" width="{W - 1}" height="{self.h - 1}" fill="none" stroke="#000"/>')
        self.el.append(f'<line x1=".5" y1="24" x2="{W - .5}" y2="24" stroke="#000"/>')
        for i, (title, w) in enumerate(spec):
            self.text(x + w / 2, 12.5, title, w - 6, bold=True, fs=9.5)
            x += w
            if i < len(spec) - 1:
                self.el.append(f'<line x1="{x}" y1=".5" x2="{x}" y2="{self.h - .5}" stroke="#000"/>')

    def box(self, k, x, y, w, h, s):
        self.boxes[k] = (x, y, w, h)
        self.el.append(f'<rect x="{x - w / 2}" y="{y - h / 2}" width="{w}" height="{h}" rx="6" fill="#fff" stroke="#000"/>')
        self.text(x, y, s, w - 8, maxh=h - 3)

    def dec(self, k, x, y, w, h, s):
        self.boxes[k] = (x, y, w, h)
        self.el.append(f'<path d="M{x - w / 2} {y}L{x} {y - h / 2}L{x + w / 2} {y}L{x} {y + h / 2}Z" fill="#fff" stroke="#000"/>')
        lines = wrap(s, w * .66)
        for i, line in enumerate(lines):   # each line's corners must stay inside the diamond
            dy = abs((i - (len(lines) - 1) / 2) * FS * 1.2) + FS * .4
            if tw(line) / 2 / (w / 2) + dy / (h / 2) > 1.0:
                self.warn.append(f"{self.name}: diamond text too big: {s!r}")
        self.text(x, y, s, w * .66)

    def start(self, k, x, y):
        self.boxes[k] = (x, y, 14, 14)
        self.el.append(f'<circle cx="{x}" cy="{y}" r="7" fill="#000"/>')

    def end(self, k, x, y):
        self.boxes[k] = (x, y, 16, 16)
        self.el.append(f'<circle cx="{x}" cy="{y}" r="7.5" fill="#fff" stroke="#000"/><circle cx="{x}" cy="{y}" r="4.5" fill="#000"/>')

    def pt(self, p):
        if isinstance(p, tuple):
            return p
        k, side = p.split(".")
        x, y, w, h = self.boxes[k]
        return {"l": (x - w / 2, y), "r": (x + w / 2, y), "t": (x, y - h / 2), "b": (x, y + h / 2)}[side]

    def arrow(self, *pts, label=None, at=None, anchor="middle", head=True):
        """Orthogonal arrow; a tuple with None takes that coordinate from the previous point."""
        out = []
        for p in pts:
            if isinstance(p, tuple):
                p = (out[-1][0] if p[0] is None else p[0], out[-1][1] if p[1] is None else p[1])
            out.append(self.pt(p))
        for (x1, y1), (x2, y2) in zip(out, out[1:]):
            if abs(x1 - x2) > .01 and abs(y1 - y2) > .01:
                self.warn.append(f"{self.name}: slanted arrow {pts}")
        mark = ' marker-end="url(#a)"' if head else ""
        self.el.append(f'<polyline points="{" ".join(f"{x},{y}" for x, y in out)}" fill="none" stroke="#000"{mark}/>')
        if label:
            self.text(at[0], at[1], label, anchor=anchor)

    # ── use case diagram parts ──
    def actor(self, k, x, y, name):
        self.boxes[k] = (x, y, 30, 50)
        self.el.append(f'<g fill="none" stroke="#000" stroke-width="1.2"><circle cx="{x}" cy="{y - 19}" r="6" fill="#fff"/>'
                       f'<path d="M{x} {y - 13}V{y + 5}M{x - 11} {y - 6}H{x + 11}M{x} {y + 5}L{x - 9} {y + 19}M{x} {y + 5}L{x + 9} {y + 19}"/></g>')
        n = len(wrap(name, 78))
        self.text(x, y + 22 + n * 5.4 + 1, name, 78, bold=True)

    def usecase(self, k, x, y, w, h, s):
        self.boxes[k] = (x, y, w, h)
        self.el.append(f'<ellipse cx="{x}" cy="{y}" rx="{w / 2}" ry="{h / 2}" fill="#fff" stroke="#000"/>')
        self.text(x, y, k + "\n" + s, w - 22, maxh=h - 4)

    def assoc(self, actor, *cases):
        ax, ay, _, _ = self.boxes[actor]
        for c in cases:
            x, y, w, _ = self.boxes[c]
            left = ax < x
            self.el.insert(1, f'<line x1="{ax + (15 if left else -15)}" y1="{ay}" x2="{x - w / 2 if left else x + w / 2}" y2="{y}" stroke="#000"/>')

    def rel(self, a, b, word):
        """Dashed arrow between two use cases that are next to each other in the column."""
        (x, y1, _, h1), (_, y2, _, h2) = self.boxes[a], self.boxes[b]
        s = 1 if y2 > y1 else -1
        y1, y2 = y1 + s * h1 / 2, y2 - s * h2 / 2
        self.el.append(f'<line x1="{x}" y1="{y1}" x2="{x}" y2="{y2}" stroke="#000" stroke-dasharray="4 3" marker-end="url(#o)"/>')
        self.text(x + 6, (y1 + y2) / 2, f"«{word}»", anchor="start")

    def svg(self):
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{self.h}" viewBox="0 0 {W} {self.h}" font-family="Arial">'
                '<defs><marker id="a" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto"><path d="M0 0L7.5 3.5L0 7Z"/></marker>'
                '<marker id="o" markerWidth="9" markerHeight="9" refX="7.5" refY="4" orient="auto"><path d="M0 0L7.5 4L0 8" fill="none" stroke="#000"/></marker></defs>'
                f'<rect width="{W}" height="{self.h}" fill="#fff"/>{"".join(self.el)}{"".join(self.top)}</svg>')


def recognition():
    p = Pic("5.3a-activity-recognition", 570)
    p.lanes([("Camera device", 150), ("Server", 208), ("Student, lecturer", 109)])
    p.start("s", 304, 40)
    p.box("open", 304, 74, 100, 38, "Open the session 15 minutes before the class")
    p.dec("still", 60, 122, 84, 48, "Session open?")
    p.end("e", 138, 122)
    p.box("detect", 60, 176, 92, 28, "Detect faces in the next frame")
    p.box("send", 60, 222, 92, 38, "Send the face images with the device key")
    p.box("cmp", 304, 222, 100, 38, "Compare with the registered faces of this class")
    p.dec("match", 304, 280, 96, 48, "Match in this class?")
    p.box("none", 194, 280, 78, 50, "Record nothing, keep an unknown face as evidence")
    p.dec("rec", 304, 340, 96, 48, "Already recorded?")
    p.dec("three", 304, 400, 96, 48, "Three frames\nin a row?")
    p.dec("late", 304, 460, 96, 48, "Late limit passed?")
    p.box("L", 194, 460, 78, 26, "Record Late")
    p.box("P", 304, 511, 100, 26, "Record Present")
    p.box("show", 413, 511, 98, 50, "Student is notified, lecturer's live screen updates")
    p.arrow("s.b", "open.t")
    p.arrow("open.l", (60, None), "still.t")
    p.arrow("still.r", "e.l", label="[no]", at=(115, 114))
    p.arrow("still.b", "detect.t", label="[yes]", at=(64, 154), anchor="start")
    p.arrow("detect.b", "send.t")
    p.arrow("send.r", "cmp.l")
    p.arrow("cmp.b", "match.t")
    p.arrow("match.l", "none.r", label="[no]", at=(244.5, 272))
    p.arrow("match.b", "rec.t", label="[yes]", at=(308, 310), anchor="start")
    p.arrow("rec.b", "three.t", label="[no]", at=(308, 370), anchor="start")
    p.arrow("three.b", "late.t", label="[yes]", at=(308, 430), anchor="start")
    p.arrow("late.l", "L.r", label="[yes]", at=(244.5, 452))
    p.arrow("late.b", "P.t", label="[no]", at=(308, 491), anchor="start")
    p.arrow("P.r", "show.l")
    p.arrow("L.b", (None, 549), (400, None), (400, 536))
    # everything returns to the next frame
    p.arrow("none.l", (8, None), (8, 122), "still.l")
    p.arrow("rec.l", (8, None), (8, 280), head=False, label="[yes]", at=(236, 332))
    p.arrow("three.l", (8, None), (8, 340), head=False, label="[no]", at=(238, 392))
    p.arrow((426, 536), (426, 561), (8, None), (8, 400), head=False)
    return p


def report():
    p = Pic("5.3b-activity-not-recognised", 346)
    p.lanes([("Student", 140), ("Server", 176), ("Lecturer", 151)])
    p.start("s", 70, 42)
    p.box("tap", 70, 84, 112, 40, "Open the session and tap \"I'm here — not recognised\"")
    p.dec("ok", 228, 84, 128, 56, "Session open and no record or report?")
    p.box("ref", 70, 146, 112, 28, "See why the report was refused")
    p.end("e1", 70, 186)
    p.box("find", 228, 152, 128, 40, "Find the closest unknown face and alert the lecturer")
    p.box("chk", 392, 152, 120, 40, "Check in the room that the student is there")
    p.dec("in", 392, 214, 104, 48, "Student in the room?")
    p.box("yes", 228, 214, 128, 40, "Record Present or Late from the time of the report")
    p.box("rej", 392, 278, 120, 28, "Reject with a reason")
    p.box("log", 228, 278, 128, 40, "Record the decision in the audit log and delete the face image")
    p.box("see", 70, 278, 112, 28, "See the decision")
    p.end("e", 70, 326)
    p.arrow("s.b", "tap.t")
    p.arrow("tap.r", "ok.l")
    p.arrow((196, 98), (196, 118), (70, None), "ref.t", label="[no]", at=(182, 111))
    p.arrow("ref.b", "e1.t")
    p.arrow("ok.b", "find.t", label="[yes]", at=(232, 121), anchor="start")
    p.arrow("find.r", "chk.l")
    p.arrow("chk.b", "in.t")
    p.arrow("in.l", "yes.r", label="[yes]", at=(327, 206))
    p.arrow("in.b", "rej.t", label="[no]", at=(396, 251), anchor="start")
    p.arrow("rej.l", "log.r")
    p.arrow("yes.b", "log.t")
    p.arrow("log.l", "see.r")
    p.arrow("see.b", "e.t")
    return p


def closing():
    p = Pic("5.3c-activity-close-and-sync", 508)
    p.lanes([("Lecturer", 150), ("Server", 317)])
    p.start("s", 232, 42)
    p.box("end", 232, 76, 130, 28, "The lecturer or the schedule ends the class")
    p.dec("any", 232, 132, 130, 56, "Any record or lecturer action?")
    p.dec("held", 75, 132, 100, 48, "Was the class held?")
    p.end("e1", 75, 186)
    p.box("abs", 232, 196, 130, 28, "Mark students with no record as Absent")
    p.box("read", 232, 244, 130, 40, "Find or create the session in SPeCTRUM and read its statuses")
    p.dec("reach", 232, 306, 130, 48, "SPeCTRUM reached?")
    p.box("fail", 394, 306, 116, 40, "Mark as failed and wait before the next try")
    p.box("send", 232, 366, 130, 40, "Send the statuses that were not changed in SPeCTRUM")
    p.dec("chg", 232, 428, 130, 52, "Any status changed in SPeCTRUM?")
    p.box("pick", 72, 428, 114, 40, "See both values and choose which one to keep")
    p.box("done", 232, 484, 130, 28, "Mark the session as synced")
    p.end("e", 340, 484)
    p.arrow("s.b", "end.t")
    p.arrow("end.b", "any.t")
    p.arrow("any.l", "held.r", label="[no]", at=(140, 124))
    p.arrow("held.b", "e1.t", label="[no]", at=(79, 166), anchor="start")
    p.arrow((100, 144), (100, 196), "abs.l", label="[yes]", at=(104, 188), anchor="start")
    p.arrow("any.b", "abs.t", label="[yes]", at=(236, 171), anchor="start")
    p.arrow("abs.b", "read.t")
    p.arrow("read.b", "reach.t")
    p.arrow("reach.r", "fail.l", label="[no]", at=(315, 298))
    p.arrow("fail.t", (None, 244), "read.r")
    p.arrow("reach.b", "send.t", label="[yes]", at=(236, 338), anchor="start")
    p.arrow("send.b", "chg.t")
    p.arrow("chg.l", "pick.r", label="[yes]", at=(139.5, 420))
    p.arrow("chg.b", "done.t", label="[no]", at=(236, 462), anchor="start")
    p.arrow("pick.t", (None, 244), "read.l")
    p.arrow("done.r", "e.l")
    return p


def enrolment():
    p = Pic("5.3d-activity-face-enrolment", 546)
    p.lanes([("Student", 146), ("Server", 176), ("Lecturer or administrator", 145)])
    p.start("s", 64, 40)
    p.box("pdpa", 64, 74, 96, 28, "Read the PDPA notice")
    p.dec("acc", 64, 122, 84, 40, "Accept?")
    p.end("e1", 135, 122)
    p.box("take", 64, 180, 96, 40, "Take the selfies and a photo of the matric card")
    p.box("chk", 234, 180, 124, 28, "Check the photo quality")
    p.dec("use", 234, 234, 108, 48, "Photos can be used?")
    p.box("why", 64, 234, 96, 28, "See what is wrong with the photo")
    p.dec("any", 64, 304, 100, 72, "Card refused twice and sent anyway?")
    p.box("cmp", 234, 304, 124, 50, "Compare the selfies with the card photo, and its matric number and name with the account")
    p.dec("all", 234, 370, 108, 48, "All checks pass?")
    p.box("rev", 395, 370, 124, 40, "Compare the selfies, card and account in the pending submission")
    p.dec("app", 395, 430, 96, 40, "Approve?")
    p.box("act", 234, 430, 124, 40, "Store the face data, delete the photos and set the status to active")
    p.box("rej", 395, 486, 124, 28, "Reject with a reason")
    p.box("rjd", 234, 486, 124, 28, "Delete the photos, set the status to rejected")
    p.box("see", 64, 486, 96, 28, "See the status")
    p.end("e", 64, 526)
    p.arrow("s.b", "pdpa.t")
    p.arrow("pdpa.b", "acc.t")
    p.arrow("acc.r", "e1.l", label="[no]", at=(115, 114))
    p.arrow("acc.b", "take.t", label="[yes]", at=(68, 150), anchor="start")
    p.arrow("take.r", "chk.l")
    p.arrow("chk.b", "use.t")
    p.arrow("use.l", "why.r", label="[no]", at=(162, 226))
    p.arrow("use.b", "cmp.t", label="[yes]", at=(238, 268), anchor="start")
    p.arrow("why.b", "any.t")
    p.arrow("any.l", (6, None), (6, 180), "take.l", label="[no]", at=(9, 316), anchor="start")
    p.arrow("any.r", "cmp.l", label="[yes]", at=(130, 296))
    p.arrow("cmp.b", "all.t")
    p.arrow("all.r", "rev.l", label="[no]", at=(302, 362))
    p.arrow("all.b", "act.t", label="[yes]", at=(238, 401), anchor="start")
    p.arrow("rev.b", "app.t")
    p.arrow("app.l", "act.r", label="[yes]", at=(335, 422))
    p.arrow("app.b", "rej.t", label="[no]", at=(399, 460), anchor="start")
    p.arrow("rej.l", "rjd.r")
    p.arrow("rjd.l", "see.r")
    p.arrow("act.l", (64, None), "see.t")
    p.arrow("see.b", "e.t")
    return p


def assistant():
    p = Pic("5.3e-activity-ask-assistant", 562)
    p.lanes([("Student", 140), ("Server", 218), ("AI service", 109)])
    p.start("s", 62, 40)
    p.box("ask", 62, 78, 104, 28, "Choose a course and type a question")
    p.dec("quiz", 200, 78, 112, 54, "Graded quiz open in the course?")
    p.box("lock", 62, 142, 104, 36, "Told that the assistant is locked during the quiz")
    p.end("e1", 62, 182)
    p.dec("fol", 200, 148, 112, 48, "Follow-up question?")
    p.box("rew", 413, 148, 98, 40, "Rewrite it using the chat history")
    p.box("sea", 200, 208, 112, 40, "Search the materials of this course for the best passages")
    p.box("ans", 413, 208, 98, 40, "Answer from the passages and number the sources")
    p.dec("got", 200, 272, 112, 48, "Answer received?")
    p.box("try", 62, 272, 104, 28, "Told to try again, nothing is saved")
    p.end("e2", 62, 312)
    p.dec("cit", 200, 338, 112, 48, "Any source used?")
    p.box("gen", 314, 338, 78, 40, "Label it as general knowledge")
    p.box("lnk", 200, 398, 112, 28, "Link each source to its file and page")
    p.box("sav", 200, 444, 112, 28, "Save the question and the answer")
    p.box("read", 62, 444, 104, 28, "Read the answer")
    p.dec("src", 62, 494, 96, 44, "Open a source?")
    p.box("pdf", 200, 494, 112, 28, "Send the file, which opens on the phone")
    p.end("e", 62, 546)
    p.arrow("s.b", "ask.t")
    p.arrow("ask.r", "quiz.l")
    p.arrow((172, 91.5), (172, 108), (62, None), "lock.t", label="[yes]", at=(159, 101))
    p.arrow("lock.b", "e1.t")
    p.arrow("quiz.b", "fol.t", label="[no]", at=(204, 114), anchor="start")
    p.arrow("fol.r", "rew.l", label="[yes]", at=(270, 140))
    p.arrow("fol.b", "sea.t", label="[no]", at=(204, 180), anchor="start")
    p.arrow("rew.b", (None, 178), (240, None), (240, 188))
    p.arrow("sea.r", "ans.l")
    p.arrow("ans.b", (None, 272), "got.r")
    p.arrow("got.l", "try.r", label="[no]", at=(126, 264))
    p.arrow("try.b", "e2.t")
    p.arrow("got.b", "cit.t", label="[yes]", at=(204, 305), anchor="start")
    p.arrow("cit.r", "gen.l", label="[no]", at=(265.5, 330))
    p.arrow("cit.b", "lnk.t", label="[yes]", at=(204, 373), anchor="start")
    p.arrow("lnk.b", "sav.t")
    p.arrow("gen.b", (None, 444), "sav.r")
    p.arrow("sav.l", "read.r")
    p.arrow("read.b", "src.t")
    p.arrow("src.r", "pdf.l", label="[yes]", at=(123, 486))
    p.arrow("pdf.b", (None, 546), "e.r")
    p.arrow("src.b", "e.t", label="[no]", at=(66, 525), anchor="start")
    return p


def uc(name, title, cases, actors, links, rels, step, pad=0):
    """cases: [(id, text)] top to bottom; actors: {name: (side, row)}; row counts use cases from 0."""
    top, x0, x1 = 34, 92, 376
    p = Pic(name, 0)
    y = {}
    cy = top + 24
    gaps = {frozenset(r[:2]) for r in rels}
    prev = None
    for cid, s in cases:
        if prev:
            cy += step + (16 if frozenset((prev, cid)) in gaps else 0)
        y[cid] = cy
        prev = cid
    p.h = cy + 34
    p.el.append(f'<rect x="{x0}" y=".5" width="{x1 - x0}" height="{p.h - 1}" fill="#fff" stroke="#000"/>')
    p.text(234, 14, title, bold=True, fs=10)
    ids = list(y)
    for cid, s in cases:
        p.usecase(cid, 234, y[cid], 216, 38, s)
    for a, (side, row) in actors.items():
        lo, hi = ids[int(row)], ids[min(int(row) + 1, len(ids) - 1)]
        p.actor(a, 42 if side == "l" else 426, y[lo] + (y[hi] - y[lo]) * (row % 1), a)
    for a, cs in links.items():
        p.assoc(a, *cs)
    for r in rels:
        p.rel(*r)
    return p


def usecases():
    yield uc("5.1a-use-case-module-1", "SmartClass: User Management", [
        ("UC-102", "Manage accounts"), ("UC-106", "Withdraw consent or reset face data"),
        ("UC-104", "Enrol face with matric card"), ("UC-105", "Review a face enrolment"),
        ("UC-103", "Sync courses and enrolments"), ("UC-101", "Log in with SPeCTRUM account"),
        ("UC-107", "View profile")],
        {"Student": ("l", 1.5), "Lecturer": ("l", 4.6), "Administrator": ("r", 2.6), "System (schedule)": ("r", 4.6)},
        {"Student": ["UC-106", "UC-104", "UC-101", "UC-107"], "Lecturer": ["UC-105", "UC-101", "UC-107"],
         "Administrator": ["UC-102", "UC-106", "UC-105", "UC-103"], "System (schedule)": ["UC-103"]},
        [("UC-105", "UC-104", "extend"), ("UC-101", "UC-103", "include")], 48)
    yield uc("5.1c-use-case-module-3", "SmartClass: Attendance Management", [
        ("UC-302", "Monitor a live session"), ("UC-303", "Override attendance"),
        ("UC-304", "Sync attendance to SPeCTRUM"), ("UC-305", "View attendance history and reports")],
        {"Lecturer": ("l", 1.5), "System": ("r", 1.4), "Student": ("r", 2.9)},
        {"Lecturer": ["UC-302", "UC-303", "UC-304", "UC-305"], "System": ["UC-304"], "Student": ["UC-305"]},
        [("UC-304", "UC-303", "extend")], 54)
    yield uc("5.1d-use-case-module-4", "SmartClass: Facial Recognition Attendance", [
        ("UC-401", "Recognise a student at the entrance"), ("UC-402", "Record attendance and give feedback"),
        ("UC-404", "Report not being recognised"), ("UC-405", "Manage camera devices")],
        {"System (camera)": ("l", 0.3), "Student": ("l", 2), "Lecturer": ("r", 1.6), "Administrator": ("r", 2.9)},
        {"System (camera)": ["UC-401", "UC-402"], "Student": ["UC-404"], "Lecturer": ["UC-404"], "Administrator": ["UC-405"]},
        [("UC-401", "UC-402", "include")], 54)
    yield uc("5.1h-use-case-module-8", "SmartClass: AI Learning Assistant", [
        ("UC-802", "Ask the assistant a question"), ("UC-803", "Manage chats"), ("UC-804", "Generate a summary"),
        ("UC-805", "Practise with flashcards and questions"), ("UC-807", "View weak topics"),
        ("UC-808", "Explain a wrong answer"), ("UC-809", "View the class's most missed topics"),
        ("UC-811", "Read the summary before the next class"), ("UC-806", "View what students ask"),
        ("UC-810", "Ask own materials"), ("UC-801", "Sync course materials")],
        {"Student": ("l", 2.6), "Lecturer": ("r", 7.6), "System (schedule)": ("l", 9.6)},
        {"Student": ["UC-802", "UC-803", "UC-804", "UC-805", "UC-807", "UC-808"],
         "Lecturer": ["UC-809", "UC-811", "UC-806", "UC-810", "UC-801"], "System (schedule)": ["UC-801"]},
        [("UC-808", "UC-807", "extend")], 45)


def modules():
    """5.2: the module diagram, two rows so the text stays readable. Pink = Yew Sing, blue = Shino."""
    pink, blue, fs, lh = "#e6d0de", "#d4e1f5", 8.5, 10.2
    p = Pic("5.2-module-diagram", 0)

    def line(*pts):
        p.el.append(f'<polyline points="{" ".join(f"{x},{y}" for x, y in pts)}" fill="none" stroke="#000"/>')

    def rect(x, y, w, h, s, fill="#fff", bold=False):
        p.el.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" stroke="#000"/>')
        p.text(x + w / 2, y + h / 2, s, w - 5, bold=bold, fs=fs)

    def column(x, y, w, items):
        """Items under a header whose bottom is y; returns the bottom of the column."""
        top = y
        for s in items:
            h = max(2, len(wrap(s, w - 15, fs))) * lh + 3.5
            y += 5
            rect(x + 10, y, w - 10, h, s)
            line((x + 4, top), (x + 4, y + h / 2), (x + 10, y + h / 2))
            y += h
        return y

    def row(bus, cols):
        """cols: [(x, width, title, fill, [item columns])]"""
        head, bottom = bus + 12, 0
        line((cols[0][0] + cols[0][1] / 2, bus), (cols[-1][0] + cols[-1][1] / 2, bus))
        for x, w, title, fill, parts in cols:
            line((x + w / 2, bus), (x + w / 2, head))
            rect(x, head, w, 27, title, fill, True)
            gap = 7
            pw = (w - gap * (len(parts) - 1)) / len(parts)
            for i, items in enumerate(parts):
                bottom = max(bottom, column(x + i * (pw + gap), head + 27, pw, items))
        return bottom

    rect(134, .5, 200, 22, "Smart Classroom Management System", bold=True)
    w = 108
    first = row(36, [
        (.5, w, "M1 User Management", pink, [["Log in", "Manage accounts", "Sync courses and enrolments", "Enrol face with matric card",
                                              "Review face enrolment", "Withdraw consent or reset face data", "View profile"]]),
        (120, w, "M2 Dashboard and Notifications", blue, [["Dashboard for important information", "Receive and read notifications",
                                                          "Manage notification settings", "View class details", "Open/close class session"]]),
        (240, w, "M3 Attendance Management", pink, [["Monitor live session", "Override attendance", "Sync attendance to SPeCTRUM",
                                                    "View attendance history and reports"]]),
        (359.5, w, "M4 Face Recognition", pink, [["Recognise student at entrance", "Record attendance and give feedback",
                                                 "Report and resolve \"not recognised\"", "Manage camera devices"]])])
    line((234, 22.5), (234, first + 14))
    p.h = row(first + 14, [
        (.5, w, "M5 Classroom Interaction", blue, [["Run interaction session", "Ask live question", "Manage live questions",
                                                    "Run live poll / quick question", "Send reaction / \"I Don't Understand\"",
                                                    "Review interaction summary"]]),
        (120, w, "M6 AI Quiz and Assessment", blue, [["Draft quiz from prompt", "Review and publish quiz", "Run live game quiz",
                                                     "Attempt graded quiz", "Auto-grading", "View results", "View game leaderboard"]]),
        (240, w, "M7 Learning Analytics", blue, [["View class analytics", "View a student's analytics", "View my own progress",
                                                  "Receive at-risk alert and follow up", "Configure early-warning rules"]]),
        (359.5, w, "M8 AI Learning Assistant", pink, [["Sync course materials", "Ask questions about materials", "Manage chats",
                                                      "Summaries, flashcards and practice", "Weak topics and wrong answers",
                                                      "What the class asks and misses", "Summary before next class"]])])
    # who handles which module
    y = p.h + 12
    for x, fill, s in [(.5, pink, "Handled by Yong Yew Sing (M1, M3, M4, M8)"), (240, blue, "Handled by Chow Shino (M2, M5, M6, M7)")]:
        p.el.append(f'<rect x="{x}" y="{y}" width="14" height="14" fill="{fill}" stroke="#000"/>')
        p.text(x + 20, y + 7, s, 210, anchor="start", fs=fs)
    p.h = y + 15
    return p


def main():
    """Headless Chromium (the one Playwright installed) turns each SVG into a PNG."""
    shells = sorted((Path.home() / "AppData/Local/ms-playwright").glob("chromium_headless_shell-*/*/*.exe"))
    with tempfile.TemporaryDirectory() as tmp:
        for p in [modules(), recognition(), report(), closing(), enrolment(), assistant(), *usecases()]:
            html = Path(tmp) / "p.html"
            html.write_text(f'<meta charset="utf-8"><body style="margin:0">{p.svg()}</body>', encoding="utf-8")
            png = OUT / f"{p.name}.png"
            subprocess.run([str(shells[-1]), f"--screenshot={png}", f"--window-size={W},{round(p.h)}",
                            f"--force-device-scale-factor={SCALE}", "--hide-scrollbars", html.as_uri()],
                           check=True, capture_output=True)
            print(p.name, W, round(p.h), *p.warn, sep=" | ")


if __name__ == "__main__":
    main()
