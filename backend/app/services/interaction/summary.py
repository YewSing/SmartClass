"""After class: session summary and CSV export (FR-518, FR-519).

- `build` gives the teaching lecturer the summary of one class session's interaction: question
  counts and the questions (the lecturer's view, so anonymous ones have no author), the polls that
  ran (drafts left out) with their results, the quick questions with their answers and who wrote them,
  reaction counts and the confusion timeline/topics/spikes. It reuses the loaders of
  the live screens, so nothing here can show more than the lecturer's live screens. It works while the class
  runs too (a running total), not only after it.
- `to_xlsx` is the report the lecturer downloads: a summary sheet and one table per activity.
- `to_csv` turns the summary into one flat table. Anonymous questions are written as "Anonymous"
  (FR-519), confusion has no author column value at all, and every text cell that
  a spreadsheet would read as a formula (starting with = + - @, tab or CR) gets a leading `'`.

Read only: no writes, no events, nothing graded (FR-513).
"""
from __future__ import annotations

import csv
import io
from datetime import date, datetime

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
from app.services import interaction_read, workbook
from app.services.workbook import Col

ANONYMOUS_LABEL = "Anonymous"
CSV_HEADER = ["Section", "Time", "Text", "Author", "Status", "Count"]
XLSX_MEDIA_TYPE = workbook.MEDIA_TYPE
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
            rows.append(["Quick answer", _time(a.created_at), a.text, a.student_name or "", "", ""])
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


REACTION_LABELS = {"thumbs_up": "Thumbs up", "clear": "Clear", "too_fast": "Too fast", "too_slow": "Too slow"}
CONFUSED_LABEL = "I don't understand"
NO_NAME = "Name not shown"
_YES_NO = {"Yes": "green", "No": "orange"}


def _class_name(s: InteractionSummaryOut) -> str:
    return s.class_label or (s.class_type or "").capitalize()


def _question_notes(q) -> str:
    return ", ".join(word for word, on in (("Pinned", q.pinned), ("Hidden from the class", q.hidden)) if on)


def _timeline(s: InteractionSummaryOut) -> list[tuple]:
    """One row per time slot with every reaction and "I don't understand" side by side."""
    slots: dict[datetime, dict[str, int]] = {}
    for b in s.reaction_timeline:
        slots.setdefault(b.start, {}).update(b.counts)
    for b in s.confusion.timeline:
        slots.setdefault(b.start, {})["confused"] = b.count
    return [(start, *(slots[start].get(k, 0) for k in (*REACTION_LABELS, "confused"))) for start in sorted(slots)]


def to_xlsx(s: InteractionSummaryOut) -> bytes:
    """The class's interaction report: a summary, then one table per activity that took place."""
    d, enrolled = s.question_counts, s.enrolled_students
    book = workbook.Book("Class interaction report")
    book.facts("Class", [
        ("Course", f"{s.course_code or ''} {s.course_name or ''}".strip()),
        ("Class", _class_name(s)),
        ("Date", date.fromisoformat(s.class_date) if s.class_date else "", "date"),
        ("Time", workbook.clock_text(s.started_at, s.ended_at)),
        ("Room", s.room or ""),
    ])
    book.facts("Participation", [
        ("Students enrolled", enrolled, "int"),
        ("Students who took part", s.participants, "int"),
        ("Share of the class", workbook.percent_of(s.participants, enrolled), "percent"),
    ])
    quick_answers = sum(q.answer_count for q in s.quick_questions)
    top = max(s.confusion.topics, key=lambda t: t.count, default=None)
    book.facts("Activity", [
        ("Questions asked", d.asked, "int"),
        ("Questions answered", d.answered, "int"),
        ("Questions still to answer", d.asked - d.answered, "int"),
        ("Polls", len(s.polls), "int"),
        ("Quick questions", len(s.quick_questions), "int"),
        ("Quick question answers", quick_answers, "int"),
        ("Students who reacted", s.reactors, "int"),
        ("Students who pressed \"I don't understand\"", s.confusion.people, "int"),
        *([("Most confusing topic", top.topic)] if top and top.topic else []),
    ])

    if s.identified_participants:
        book.table("Students", [
            Col("Matric no"), Col("Student"), Col("Polls answered", "int"), Col("Questions asked", "int"),
            Col("Quick questions answered", "int"), Col("Reactions", "int"), Col("Questions upvoted", "int"),
            Col("Total", "int"),
        ], [(p.matric_no, p.name, p.polls_answered, p.questions, p.quick_answers, p.reactions, p.upvotes,
             p.polls_answered + p.questions + p.quick_answers + p.reactions + p.upvotes)
            for p in s.identified_participants])
    if s.questions:
        book.table("Questions", [
            Col("Time", "time"), Col("Question"), Col("Asked by"), Col("Answered", tones=_YES_NO),
            Col("Upvotes", "int"), Col("Notes"),
        ], [(q.created_at, q.text, ANONYMOUS_LABEL if q.anonymous else (q.author_name or ""),
             "Yes" if q.answered else "No", q.upvotes, _question_notes(q))
            for q in sorted(s.questions, key=lambda q: (q.created_at, q.id))])
    if s.polls:
        book.table("Polls", [
            Col("Time", "time"), Col("Poll"), Col("Choice"), Col("Votes", "int"), Col("% of voters", "percent"),
            Col("Students who voted", "int"), Col("Type"),
        ], [(p.started_at or p.created_at, p.question, o.text, o.votes or 0,
             workbook.percent_of(o.votes or 0, p.total_voters or 0), p.total_voters or 0,
             "Several choices allowed" if p.multiple else "One choice")
            for p in sorted(s.polls, key=lambda p: (p.started_at or p.created_at, p.id)) for o in p.options])
    if s.quick_questions:
        rows = []
        for q in sorted(s.quick_questions, key=lambda q: (q.created_at, q.id)):
            rows += [(q.prompt, a.student_name or NO_NAME, a.matric_no or "", a.text, a.created_at)
                     for a in q.answers] or [(q.prompt, "No answers", "", "", None)]
        book.table("Quick questions", [
            Col("Quick question"), Col("Student"), Col("Matric no"), Col("Answer"), Col("Answered at", "time"),
        ], rows)
    if s.reactors or s.confusion.people:
        people = [(REACTION_LABELS[k], s.reaction_people.get(k, 0)) for k in REACTION_LABELS]
        people.append((CONFUSED_LABEL, s.confusion.people))
        book.table("Reactions", [Col("Reaction"), Col("Students", "int"), Col("% of class", "percent")],
                   [(label, n, workbook.percent_of(n, enrolled)) for label, n in people])
        book.table("Timeline", [Col("Time", "time"), *(Col(x, "int") for x in (*REACTION_LABELS.values(), CONFUSED_LABEL))],
                   _timeline(s))
    if s.confusion.topics:
        book.table("Confusing topics", [Col("Topic"), Col("Times pressed", "int")],
                   [(t.topic or "No topic given", t.count) for t in s.confusion.topics])
    return book.save()


def xlsx_filename(s: InteractionSummaryOut) -> str:
    return csv_filename(s).removesuffix(".csv") + ".xlsx"
