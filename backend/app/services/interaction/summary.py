"""After class: session summary and CSV export (FR-518, FR-519).

- `build` gives the teaching lecturer the summary of one class session's interaction: question
  counts and the questions (the lecturer's view, so anonymous ones have no author), the polls that
  ran (drafts left out) with their results, the quick questions with their answers (no names),
  reaction counts and the confusion timeline/topics/spikes. It reuses the loaders of
  the live screens, so nothing here can show more than the lecturer's live screens. It works while the class
  runs too (a running total), not only after it.
- `to_csv` turns the summary into one flat table. Anonymous questions are written as "Anonymous"
  (FR-519), quick answers and confusion have no author column value at all, and every text cell that
  a spreadsheet would read as a formula (starting with = + - @, tab or CR) gets a leading `'`.

Read only: no writes, no events, nothing graded (FR-513).
"""
from __future__ import annotations

import csv
import io
from datetime import date, datetime

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.class_ import ClassOccurrence
from app.models.session import AttendanceSession
from app.schemas.interaction import (
    InteractionSummaryOut,
    SummaryConfusion,
    SummaryQuestionCounts,
    SummaryQuickQuestion,
)
from app.services.interaction import polls, questions, quick, sessions, signals
from app.services.interaction.sessions import Member
from app.services import interaction_read

ANONYMOUS_LABEL = "Anonymous"
CSV_HEADER = ["Section", "Time", "Text", "Author", "Status", "Count"]
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def class_date(session: AttendanceSession) -> date | None:
    """The MYT date of the class: class_date, else the opened/starts date."""
    if session.class_date:
        return session.class_date
    when = session.opened_at or session.starts_at
    return when.date() if when else None


# ── summary (FR-518) ─────────────────────────────────────────────────────────

async def build(db: AsyncSession, member: Member, session: AttendanceSession) -> InteractionSummaryOut:
    sessions.require_lecturer(member)
    st = await sessions.state(db, session)
    qs = await questions.list_questions(db, member, session.id)
    ps = [p for p in await polls.list_polls(db, member, session.id, interaction_open=st.is_open)
          if p.status != "draft"]
    quicks = await quick.list_quick(db, member, session.id, interaction_open=st.is_open)
    reactions = await signals.reaction_counts(db, member, session.id, st.status)
    people, reactors = await signals.reaction_people(db, session.id)
    confusion = await signals.confusion_view(db, member, session, st.status)
    d = class_date(session)
    occurrence = (await db.execute(select(ClassOccurrence).where(ClassOccurrence.id == session.occurrence_id))) \
        .scalar_one_or_none() if session.occurrence_id is not None else None
    student_counts = await interaction_read.session_student_counts(db, session.id)
    participants = [
        {
            "matric_no": row.matric_no, "name": row.name, "polls_answered": row.polls_answered,
            "questions": row.questions, "quick_answers": row.quick_answers,
            "reactions": row.reactions, "upvotes": row.upvotes,
        }
        for row in student_counts
        if row.polls_answered or row.questions or row.quick_answers or row.reactions or row.upvotes
    ]
    totals = await interaction_read.session_totals(db, session.id)
    return InteractionSummaryOut(
        attendance_session_id=session.id, course_code=st.course_code, course_name=st.course_name,
        class_date=d.isoformat() if d else None,
        class_type=occurrence.type if occurrence else None,
        class_label=occurrence.label if occurrence else None,
        room=occurrence.room if occurrence else None,
        started_at=session.opened_at or session.starts_at,
        ended_at=session.closed_at or (session.ends_at if session.status != "open" else None),
        class_status=st.class_status, status=st.status,
        enrolled_students=len(student_counts), participants=totals.participants if totals else 0,
        identified_participants=participants,
        question_counts=SummaryQuestionCounts(
            asked=len(qs), answered=sum(q.answered for q in qs),
            anonymous=sum(q.anonymous for q in qs), hidden=sum(q.hidden for q in qs),
            upvotes=sum(q.upvotes for q in qs)),
        questions=qs, polls=ps,
        quick_questions=[SummaryQuickQuestion(
            id=q.id, prompt=q.prompt, status=q.status, answer_count=q.answer_count or 0,
            answers=q.answers or [], created_at=q.created_at) for q in quicks],
        reactions=reactions.counts, reactions_total=reactions.total, reactions_active=reactions.active,
        reaction_people=people, reactors=reactors,
        reaction_timeline=await signals.reaction_timeline(db, session),
        confusion=SummaryConfusion(active=confusion.active, total=confusion.total, spikes=confusion.spikes,
                                   people=await signals.confusion_people(db, session.id),
                                   timeline=confusion.timeline, topics=confusion.topics))


# ── CSV (FR-519) ─────────────────────────────────────────────────────────────

def safe_cell(value):
    """Neutralise spreadsheet formulas: text starting with = + - @ (or tab/CR) gets a leading '."""
    if isinstance(value, str) and value.startswith(_FORMULA_START):
        return "'" + value
    return value


def _time(t: datetime | None) -> str:
    return t.isoformat(timespec="seconds") if t else ""


def _question_status(q) -> str:
    parts = ["answered" if q.answered else "unanswered"]
    if q.pinned:
        parts.append("pinned")
    if q.hidden:
        parts.append("hidden")
    return ", ".join(parts)


def csv_rows(s: InteractionSummaryOut) -> list[list]:
    rows: list[list] = [
        ["Class", "", f"{s.course_code or ''} {s.course_name or ''}".strip(), "", s.class_status,
         s.class_date or ""],
        ["Class details", "", s.class_label or s.class_type or "", "", s.room or "", s.attendance_session_id],
        ["Started", _time(s.started_at), "", "", "", ""],
        ["Ended", _time(s.ended_at), "", "", "", ""],
        ["Enrolled students", "", "", "", "", s.enrolled_students],
        ["Students who participated", "", "", "", "", s.participants],
        ["Named participation rows", "", "", "", "", len(s.identified_participants)],
        ["Questions asked", "", "", "", "", s.question_counts.asked],
        ["Questions answered", "", "", "", "", s.question_counts.answered],
        ["Anonymous questions", "", "", "", "", s.question_counts.anonymous],
    ]
    for q in sorted(s.questions, key=lambda q: (q.created_at, q.id)):
        author = ANONYMOUS_LABEL if q.anonymous else (q.author_name or "")
        rows.append(["Question", _time(q.created_at), q.text, author, _question_status(q), q.upvotes])
    for p in sorted(s.polls, key=lambda p: (p.started_at or p.created_at, p.id)):
        kind = "multiple choice" if p.multiple else "single choice"
        rows.append(["Poll", _time(p.started_at), p.question, "", f"{p.status}, {kind}", p.total_voters or 0])
        for o in p.options:
            rows.append(["Poll option", "", o.text, "", "", o.votes or 0])
    for q in sorted(s.quick_questions, key=lambda q: (q.created_at, q.id)):
        rows.append(["Quick question", _time(q.created_at), q.prompt, "", q.status, q.answer_count])
        for a in q.answers:
            rows.append(["Quick answer", _time(a.created_at), a.text, "", "", ""])
    for kind, n in s.reaction_people.items():       # different students, not taps
        rows.append(["Reaction", "", kind, "", "", n])
    for b in s.reaction_timeline:
        rows.extend(["Reaction timeline", _time(b.start), kind, "", "", n] for kind, n in b.counts.items() if n)
    rows.append(["Confused students", "", "", "", "", s.confusion.people])
    rows.append(["Confusion presses", "", "", "", "", s.confusion.total])
    rows.append(["Confusion spikes", "", "", "", "", s.confusion.spikes])
    for b in s.confusion.timeline:
        rows.append(["Confusion", _time(b.start), "", "", "", b.count])
    for t in s.confusion.topics:
        rows.append(["Confusion topic", "", t.topic, "", "", t.count])
    for p in s.identified_participants:
        rows.append(["Student participation", "", p.matric_no, p.name,
                     f"polls {p.polls_answered}; questions {p.questions}; quick answers {p.quick_answers}; "
                     f"reactions {p.reactions}; upvotes {p.upvotes}",
                     p.polls_answered + p.questions + p.quick_answers + p.reactions + p.upvotes])
    return rows


def to_csv(s: InteractionSummaryOut) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(CSV_HEADER)
    for row in csv_rows(s):
        writer.writerow([safe_cell(v) for v in row])
    return out.getvalue()


def csv_filename(s: InteractionSummaryOut) -> str:
    code = "".join(ch for ch in (s.course_code or "class") if ch.isalnum() or ch in "-_") or "class"
    day = (s.class_date or "").replace("-", "")
    return f"interaction_{code}_{day or s.attendance_session_id}_{s.attendance_session_id}.csv"


def to_xlsx(s: InteractionSummaryOut) -> bytes:
    """A readable session report with an overview, participation roster and one sheet per activity."""
    wb = Workbook()
    bold = Font(bold=True, color="FFFFFF")
    fill = PatternFill("solid", fgColor="183B56")

    def _xlsx_cell(value):
        safe = safe_cell(value)
        return ILLEGAL_CHARACTERS_RE.sub("", safe) if isinstance(safe, str) else safe

    def sheet(name: str, header: list[str], rows: list[list]):
        ws = wb.create_sheet(name)
        ws.append(header)
        for cell in ws[1]:
            cell.font = bold
            cell.fill = fill
        for row in rows:
            ws.append([_xlsx_cell(v) for v in row])
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions
        for col in range(1, ws.max_column + 1):
            width = min(48, max(12, max(len(str(ws.cell(r, col).value or "")) for r in range(1, ws.max_row + 1)) + 2))
            ws.column_dimensions[get_column_letter(col)].width = width
        return ws

    about = wb.active
    about.title = "Overview"
    facts = [
        ("Course", f"{s.course_code or ''} — {s.course_name or ''}".strip(" —")),
        ("Class type", s.class_label or s.class_type or ""),
        ("Date", s.class_date or ""),
        ("Room", s.room or ""),
        ("Session ID", s.attendance_session_id),
        ("Session status", s.class_status),
        ("Interaction status", s.status),
        ("Started", _time(s.started_at)),
        ("Ended", _time(s.ended_at)),
        ("Enrolled students", s.enrolled_students),
        ("Students who participated", s.participants),
        ("Students with named participation", len(s.identified_participants)),
        ("Questions asked", s.question_counts.asked),
        ("Questions answered", s.question_counts.answered),
        ("Anonymous questions", s.question_counts.anonymous),
        ("Polls run", len(s.polls)),
        ("Quick questions", len(s.quick_questions)),
        ("Students who reacted", s.reactors),
        ("Confusion signals", s.confusion.total),
        ("Confusion spikes", s.confusion.spikes),
    ]
    about.append(["Session report", ""])
    about["A1"].font = Font(bold=True, size=16, color="183B56")
    about.append(["Metric", "Value"])
    for cell in about[2]:
        cell.font = bold
        cell.fill = fill
    for row in facts:
        about.append([_xlsx_cell(row[0]), _xlsx_cell(row[1])])
    about.freeze_panes = "A3"
    about.column_dimensions["A"].width = 32
    about.column_dimensions["B"].width = 58

    sheet("Participants", ["Matric no", "Student", "Polls answered", "Named questions", "Quick answers",
                           "Reactions", "Question upvotes", "Identified actions"], [
        [p.matric_no, p.name, p.polls_answered, p.questions, p.quick_answers, p.reactions, p.upvotes,
         p.polls_answered + p.questions + p.quick_answers + p.reactions + p.upvotes]
        for p in s.identified_participants
    ])
    sheet("Questions", ["Time", "Question", "Student", "Anonymous", "Status", "Upvotes"], [
        [_time(q.created_at), q.text, "Anonymous" if q.anonymous else (q.author_name or ""), q.anonymous,
         _question_status(q), q.upvotes] for q in sorted(s.questions, key=lambda q: (q.created_at, q.id))
    ])
    poll_rows = []
    for p in sorted(s.polls, key=lambda p: (p.started_at or p.created_at, p.id)):
        poll_rows.append([_time(p.started_at or p.created_at), p.question,
                          "Multiple choice" if p.multiple else "Single choice", p.status, "All choices", p.total_voters or 0])
        poll_rows.extend(["", "", "", "", o.text, o.votes or 0] for o in p.options)
    sheet("Polls", ["Time", "Poll", "Type", "Status", "Option", "Votes"], poll_rows)
    quick_rows = []
    for q in sorted(s.quick_questions, key=lambda q: (q.created_at, q.id)):
        quick_rows.append([_time(q.created_at), q.prompt, "", q.status, q.answer_count or 0])
        quick_rows.extend([_time(a.created_at), q.prompt, a.text, "Answer", ""] for a in q.answers)
    sheet("Quick questions", ["Time", "Prompt", "Answer", "Status", "Answers"], quick_rows)
    sheet("Reactions", ["Time", "Reaction", "Students", "Detail"], [
        *[["", kind, n, "Distinct students"] for kind, n in s.reaction_people.items()],
        *[[_time(bucket.start), kind, n, "Students reacting in this time bucket"]
          for bucket in s.reaction_timeline for kind, n in bucket.counts.items() if n],
    ])
    sheet("Confusion", ["Time", "Measure", "Topic", "Count"], [
        ["", "Students who pressed", "", s.confusion.people],
        ["", "Presses", "", s.confusion.total],
        ["", "Spikes", "", s.confusion.spikes],
        *[[_time(bucket.start), "Presses", "", bucket.count] for bucket in s.confusion.timeline],
        *[["", "Topic", topic.topic, topic.count] for topic in s.confusion.topics],
    ])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def xlsx_filename(s: InteractionSummaryOut) -> str:
    return csv_filename(s).removesuffix(".csv") + ".xlsx"
