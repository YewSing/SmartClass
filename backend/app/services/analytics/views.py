"""Lecturer analytics views (FR-703, FR-704, FR-707, FR-716).
Documented in docs/interfaces.md ("Lecturer analytics views").

Built only from `indicators`, the at-risk `rules` and the three read interfaces (FR-701); never writes.
No permission checks: the router checks the lecturer teaches the class (FR-714, NFR-04) first.

- Everything is per course: a class (occurrence) shows its course's analytics.
- Anonymous questions appear only in class-level figures (participation trend), never per student (FR-713).
  Confusion presses likewise: lecturers see them only per session (FR-515), never per named student.
- Quiz figures are the lecturer's view: unreleased results are included; graded and game stay apart.
- Indicators below the minimums keep their numbers but carry `enough_data: false` (FR-706); the at-risk
  rules skip them, and so does the most-missed-topics list.
"""
from __future__ import annotations

import csv
import io
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import date, datetime

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.timezone import now_myt
from app.services import attendance_read, quiz_read
from app.services.analytics import indicators, rules
from app.services.analytics import rule_settings as rule_config
from app.services.analytics.indicators import Minimums, StudentIndicators
from app.services.interaction.summary import safe_cell

__all__ = [
    "SessionAttendance", "SessionEngagement", "StudentSessionEngagement", "GradedQuizPerformance", "GamePerformance", "TopicPerformance",
    "StudentRow", "ClassDashboard", "AttendanceMark", "StudentView",
    "class_dashboard", "student_view", "dashboard_csv", "csv_filename", "CSV_SECTIONS", "section_csv",
    "section_table", "participation_details_table", "XLSX_SECTIONS", "XLSX_SHEET_NAMES", "XLSX_MEDIA_TYPE", "parse_sections", "xlsx_filename",
    "sections_xlsx",
]


# ── results ────────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class SessionAttendance:
    session_id: int
    date: date | None
    class_type: str
    class_label: str | None
    present: int
    late: int
    excused: int
    absent: int
    rate: float | None           # (present + late) / (sessions - excused), percent, 1 decimal


@dataclass(frozen=True)
class SessionEngagement:
    """Class-level interaction in one closed session; anonymous questions included, no identity (FR-713)."""
    session_id: int
    date: date | None
    expected: int                # enrolled students not excused
    participants: int            # students with any interaction event
    poll_answers: int
    questions: int
    anonymous_questions: int
    reactions: int
    quick_answers: int
    upvotes: int
    confusion: int
    participation: int           # poll_answers + questions + reactions
    per_student: float | None    # participation / expected, 2 decimals


@dataclass(frozen=True)
class StudentSessionEngagement:
    session_id: int
    date: date | None
    class_type: str
    class_label: str | None
    status: str
    matric_no: str
    name: str
    polls_answered: int
    questions: int
    reactions: int
    quick_answers: int
    upvotes: int
    participation: int


@dataclass(frozen=True)
class GradedQuizPerformance:
    quiz_id: int
    title: str
    date: date
    takers: int                  # students with a submitted attempt
    complete: int                # ...whose score is complete (no short answer waiting)
    average: float | None        # of complete scores, percent, 1 decimal
    lowest: float | None
    highest: float | None


@dataclass(frozen=True)
class GamePerformance:
    quiz_id: int
    title: str
    date: date
    players: int
    questions_asked: int
    answers: int
    correct_rate: float | None   # correct answers / answers, 0-1, 2 decimals


@dataclass(frozen=True)
class TopicPerformance:
    quiz_type: str               # graded | game
    topic: str | None
    students: int                # students with questions on it
    question_count: int          # question slots over all students
    answered_count: int
    correct_count: int
    pending_count: int
    correct_rate: float | None   # of the non-pending slots, 0-1, 2 decimals
    enough_data: bool            # question_count - pending_count >= Minimums.topic_questions


@dataclass(frozen=True)
class StudentRow:
    student_id: int
    matric_no: str
    name: str
    attendance_rate: float | None
    absences: int
    consecutive_absences: int
    attendance_enough_data: bool
    polls_answered: int
    participation: int
    participation_per_session: float | None
    questions: int               # named only (FR-713); no confusion figure per student (FR-515)
    reactions: int
    quick_answers: int
    upvotes: int
    participation_enough_data: bool
    graded_average: float | None
    graded_trend: str | None
    graded_enough_data: bool
    games_played: int
    games_held: int
    at_risk: tuple[str, ...]     # rule names met now


@dataclass(frozen=True)
class ClassDashboard:
    occurrence_id: int
    course_id: int
    course_code: str
    course_name: str
    from_date: date | None
    to_date: date | None
    student_count: int
    at_risk_count: int
    attendance_trend: tuple[SessionAttendance, ...]      # oldest first
    participation_trend: tuple[SessionEngagement, ...]   # oldest first
    student_participation_trend: tuple[StudentSessionEngagement, ...]
    graded_quizzes: tuple[GradedQuizPerformance, ...]    # oldest first
    games: tuple[GamePerformance, ...]                   # oldest first
    topics: tuple[TopicPerformance, ...]                 # graded then game, by topic
    most_missed_topics: tuple[TopicPerformance, ...]     # lowest correct rate first, enough data only
    lowest_engagement_sessions: tuple[SessionEngagement, ...]  # lowest per_student first
    students: tuple[StudentRow, ...]                     # by matric no


@dataclass(frozen=True)
class AttendanceMark:
    session_id: int
    date: date | None
    class_type: str
    status: str                  # present | late | excused | absent


@dataclass(frozen=True)
class StudentView:
    occurrence_id: int
    course_name: str
    from_date: date | None
    to_date: date | None
    indicators: dict             # StudentIndicators without the per-student confusion counts (FR-515)
    attendance_by_session: tuple[AttendanceMark, ...]   # oldest first, excused included
    at_risk: tuple[rules.RuleHit, ...]                  # rules met now, with the numbers behind them


# ── builders ───────────────────────────────────────────────────────────────────

def _ratio(a: int, b: int, places: int = 2) -> float | None:
    return round(a / b, places) if b else None


def _attendance_trend(records: list[attendance_read.AttendanceRow]) -> list[SessionAttendance]:
    by: dict[int, list[attendance_read.AttendanceRow]] = defaultdict(list)
    for r in records:                                  # records are oldest session first
        by[r.session_id].append(r)
    out = []
    for sid, rows in by.items():
        n = {s: sum(1 for r in rows if r.status == s) for s in ("present", "late", "excused", "absent")}
        counted = len(rows) - n["excused"]
        out.append(SessionAttendance(
            session_id=sid, date=rows[0].date, class_type=rows[0].class_type, class_label=rows[0].class_label,
            present=n["present"], late=n["late"], excused=n["excused"], absent=n["absent"],
            rate=round(100 * (n["present"] + n["late"]) / counted, 1) if counted else None))
    return out


def _engagement(totals: indicators.ClassTotals, records: list[attendance_read.AttendanceRow]
                ) -> list[SessionEngagement]:
    expected: dict[int, int] = defaultdict(int)
    for r in records:
        if r.status != "excused":
            expected[r.session_id] += 1
    out = []
    for t in totals.by_session:
        part = t.poll_answers + t.questions + t.reactions
        out.append(SessionEngagement(
            session_id=t.session_id, date=t.date, expected=expected[t.session_id], participants=t.participants,
            poll_answers=t.poll_answers, questions=t.questions, anonymous_questions=t.anonymous_questions,
            reactions=t.reactions, quick_answers=t.quick_answers, upvotes=t.upvotes, confusion=t.confusion,
            participation=part, per_student=_ratio(part, expected[t.session_id])))
    return out


def _graded_quizzes(scores: list[quiz_read.GradedScore]) -> list[GradedQuizPerformance]:
    by: dict[int, list[quiz_read.GradedScore]] = defaultdict(list)
    for s in scores:
        by[s.quiz_id].append(s)
    out = []
    for qid, rows in by.items():
        done = [r.percent for r in rows if r.pending_count == 0]
        out.append(GradedQuizPerformance(
            quiz_id=qid, title=rows[0].quiz_title, date=min(r.date for r in rows), takers=len(rows),
            complete=len(done), average=round(sum(done) / len(done), 1) if done else None,
            lowest=min(done) if done else None, highest=max(done) if done else None))
    return sorted(out, key=lambda q: (q.date, q.quiz_id))


def _games(rows: list[quiz_read.GameParticipation]) -> list[GamePerformance]:
    by: dict[int, list[quiz_read.GameParticipation]] = defaultdict(list)
    for r in rows:
        by[r.quiz_id].append(r)
    out = []
    for qid, rs in by.items():
        answers = sum(r.questions_answered for r in rs)
        out.append(GamePerformance(
            quiz_id=qid, title=rs[0].quiz_title, date=rs[0].date, players=sum(1 for r in rs if r.played),
            questions_asked=max(r.questions_asked for r in rs), answers=answers,
            correct_rate=_ratio(sum(r.correct_count for r in rs), answers)))
    return sorted(out, key=lambda g: (g.date, g.quiz_id))


def _topics(rows: list[quiz_read.TopicResult], mins: Minimums) -> list[TopicPerformance]:
    by: dict[tuple[str, str | None], list[quiz_read.TopicResult]] = defaultdict(list)
    for r in rows:
        by[(r.quiz_type, r.topic)].append(r)
    out = []
    for (qtype, topic), rs in by.items():
        q, a, c, p = (sum(getattr(r, f) for r in rs)
                      for f in ("question_count", "answered_count", "correct_count", "pending_count"))
        out.append(TopicPerformance(
            quiz_type=qtype, topic=topic, students=len({r.student_id for r in rs}), question_count=q,
            answered_count=a, correct_count=c, pending_count=p, correct_rate=_ratio(c, q - p),
            enough_data=q - p >= mins.topic_questions))
    return sorted(out, key=lambda t: (t.quiz_type != "graded", t.topic is None, (t.topic or "").lower(),
                                      t.topic or ""))


def _for_lecturer(s: StudentIndicators) -> dict:
    """The indicators as a lecturer may see them: confusion presses are never tied to a named student (FR-515)."""
    out = asdict(s)
    out["participation"].pop("confusion")
    for row in out["participation"]["by_session"]:
        row.pop("confusion")
    return out


def _row(s: StudentIndicators, hits: tuple[rules.RuleHit, ...]) -> StudentRow:
    a, p, g = s.attendance, s.participation, s.graded
    return StudentRow(
        student_id=s.student_id, matric_no=s.matric_no, name=s.name, attendance_rate=a.rate, absences=a.absences,
        consecutive_absences=a.consecutive_absences, attendance_enough_data=a.enough_data,
        polls_answered=p.polls_answered, participation=p.participation, participation_per_session=p.per_session,
        questions=p.questions, reactions=p.reactions, quick_answers=p.quick_answers, upvotes=p.upvotes,
        participation_enough_data=p.enough_data, graded_average=g.average,
        graded_trend=g.trend, graded_enough_data=g.enough_data, games_played=s.games.games_played,
        games_held=s.games.games_held, at_risk=tuple(h.rule for h in hits))


# ── reads ──────────────────────────────────────────────────────────────────────

async def class_dashboard(db: AsyncSession, *, occurrence_id: int, course_id: int, course_code: str,
                          course_name: str, from_date: date | None = None, to_date: date | None = None,
                          minimums: Minimums | None = None, rule_settings: rules.RuleSettings | None = None
                          ) -> ClassDashboard:
    """The course's class-level dashboard (FR-703, FR-716). ValueError if from_date > to_date."""
    mins = minimums or Minimums.from_settings()
    students = await indicators.course_indicators(db, course_id, from_date, to_date, minimums=mins)
    records = await attendance_read.course_records(db, course_id, from_date, to_date)
    totals = await indicators.class_totals(db, course_id, from_date, to_date)
    scores = await quiz_read.course_graded_scores(db, course_id, from_date, to_date)
    games = await quiz_read.course_game_participation(db, course_id, from_date, to_date)
    topic_rows = await quiz_read.course_topic_results(db, course_id, from_date, to_date)

    rs = rule_settings or await rule_config.for_course(db, course_id)      # the course's own settings (FR-709)
    rows = [_row(s, rules.evaluate(s, rs)) for s in students]
    engagement = _engagement(totals, records)
    class_by_session = {r.session_id: r for r in records}
    student_engagement = []
    for student in students:
        for item in student.participation.by_session:
            class_row = class_by_session.get(item.session_id)
            if class_row is None:
                continue
            student_engagement.append(StudentSessionEngagement(
                session_id=item.session_id, date=item.date, class_type=class_row.class_type,
                class_label=class_row.class_label, status=item.status, matric_no=student.matric_no,
                name=student.name, polls_answered=item.polls_answered, questions=item.questions,
                reactions=item.reactions, quick_answers=item.quick_answers, upvotes=item.upvotes,
                participation=item.participation))
    student_engagement.sort(key=lambda row: (row.date or date.min, row.session_id, row.matric_no))
    topics = _topics(topic_rows, mins)
    missed = sorted((t for t in topics if t.enough_data and t.correct_rate is not None),
                    key=lambda t: (t.correct_rate, -t.question_count, t.topic or ""))
    lowest = sorted((e for e in engagement if e.per_student is not None),
                    key=lambda e: (e.per_student, e.date or date.min, e.session_id))
    return ClassDashboard(
        occurrence_id=occurrence_id, course_id=course_id, course_code=course_code, course_name=course_name,
        from_date=from_date, to_date=to_date, student_count=len(students),
        at_risk_count=sum(1 for r in rows if r.at_risk),
        attendance_trend=tuple(_attendance_trend(records)), participation_trend=tuple(engagement),
        student_participation_trend=tuple(student_engagement),
        graded_quizzes=tuple(_graded_quizzes(scores)), games=tuple(_games(games)), topics=tuple(topics),
        most_missed_topics=tuple(missed[:settings.ANALYTICS_MOST_MISSED_TOPICS]),
        lowest_engagement_sessions=tuple(lowest[:settings.ANALYTICS_LOWEST_SESSIONS]),
        students=tuple(rows))


async def student_view(db: AsyncSession, *, occurrence_id: int, course_id: int, course_name: str, student_id: int,
                       from_date: date | None = None, to_date: date | None = None,
                       minimums: Minimums | None = None, rule_settings: rules.RuleSettings | None = None
                       ) -> StudentView | None:
    """One student's indicators, trends and at-risk rules for the lecturer (FR-704); None if not enrolled."""
    ind = await indicators.student_indicators(db, student_id, course_id, audience="lecturer",
                                              from_date=from_date, to_date=to_date, minimums=minimums)
    if ind is None:
        return None
    marks = await attendance_read.student_records(db, student_id, course_id, from_date, to_date)
    rule_settings = rule_settings or await rule_config.for_course(db, course_id)
    return StudentView(
        occurrence_id=occurrence_id, course_name=course_name, from_date=from_date, to_date=to_date,
        indicators=_for_lecturer(ind),
        attendance_by_session=tuple(AttendanceMark(session_id=r.session_id, date=r.date, class_type=r.class_type,
                                                   status=r.status) for r in marks),
        at_risk=rules.evaluate(ind, rule_settings))


# ── CSV (FR-707) ───────────────────────────────────────────────────────────────

CSV_COLUMNS = [
    "Matric no", "Name", "Attendance rate %", "Absences", "Consecutive absences", "Participation",
    "Participation per session", "Polls answered", "Named questions", "Reactions", "Quick answers", "Question upvotes",
    "Graded average %", "Graded trend",
    "Games played", "Games held", "At-risk rules", "Not enough data",
]


Table = tuple[list[str], list[tuple]]
# Each export is a table (header, rows); the CSVs and the Excel workbook are written from the same tables.
# Text cells that start like a formula get a leading ' (`safe_cell`), in both.


def students_table(d: ClassDashboard) -> Table:
    """One row per student (FR-707). No anonymous figure is per student (FR-713)."""
    rows = []
    for s in d.students:
        missing = [name for name, ok in (("attendance", s.attendance_enough_data),
                                         ("participation", s.participation_enough_data),
                                         ("graded quizzes", s.graded_enough_data)) if not ok]
        rows.append((s.matric_no, s.name, s.attendance_rate, s.absences, s.consecutive_absences, s.participation,
                     s.participation_per_session, s.polls_answered, s.questions, s.reactions, s.quick_answers,
                     s.upvotes, s.graded_average, s.graded_trend,
                     s.games_played, s.games_held, "; ".join(s.at_risk), "; ".join(missing)))
    return CSV_COLUMNS, rows


def _write(table: Table) -> str:
    header, rows = table
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(header)
    for row in rows:
        w.writerow([safe_cell(v) for v in row])
    return out.getvalue()


def dashboard_csv(d: ClassDashboard) -> str:
    """The per-student file (FR-707)."""
    return _write(students_table(d))


def _code(d: ClassDashboard) -> str:
    return "".join(ch for ch in d.course_code if ch.isalnum() or ch in "-_") or "course"


def _span(d: ClassDashboard) -> str:
    span = "_".join(x.strftime("%Y%m%d") for x in (d.from_date, d.to_date) if x)
    return "_" + span if span else ""


def csv_filename(d: ClassDashboard, section: str = "everything") -> str:
    part = "" if section == "everything" else f"_{section}"
    # the at-risk list is the current one whatever the range, so its name carries no dates
    span = "" if section == "at_risk" else _span(d)
    return f"analytics_{_code(d)}{part}{span}.csv"


# ── CSV per section ────────────────────────────────────────────────────────────
# The lecturer app exports the tab being viewed. `everything` (and `students`) is the per-student file above;
# the others are class-level tables. Confusion presses appear only per session (FR-515), anonymous questions only
# as class counts (FR-713).

CSV_SECTIONS = ("everything", "attendance", "participation", "participation_details", "quizzes", "students", "at_risk")


def attendance_table(d: ClassDashboard) -> Table:
    """One row per finished class: the status split and the attendance rate (FR-703)."""
    return (["Date", "Class type", "Present", "Late", "Excused", "Absent", "Attendance rate %"],
            [(s.date, s.class_type, s.present, s.late, s.excused, s.absent, s.rate)
             for s in d.attendance_trend])


def participation_table(d: ClassDashboard) -> Table:
    """One row per finished class, class level only (FR-703, FR-716)."""
    return (["Date", "Expected students", "Took part", "Poll answers", "Questions", "Anonymous questions",
             "Reactions", "Quick answers", "Upvotes", "I don't understand", "Participation",
             "Participation per student"],
            [(e.date, e.expected, e.participants, e.poll_answers, e.questions, e.anonymous_questions,
              e.reactions, e.quick_answers, e.upvotes, e.confusion, e.participation, e.per_student)
             for e in d.participation_trend])


def participation_details_table(d: ClassDashboard) -> Table:
    return (["Date", "Session ID", "Class type", "Matric no", "Student", "Attendance status",
             "Polls answered", "Named questions", "Reactions", "Quick answers", "Question upvotes", "Participation"],
            [(r.date, r.session_id, r.class_type, r.matric_no, r.name, r.status,
              r.polls_answered, r.questions, r.reactions, r.quick_answers, r.upvotes, r.participation)
             for r in d.student_participation_trend])


def _rate_pct(r: float | None) -> float | None:
    return None if r is None else round(100 * r, 1)


def quizzes_table(d: ClassDashboard) -> Table:
    """One compact, fully populated row per quiz/game/topic; metric details vary by kind."""
    rows: list[tuple] = []
    rows += [("Graded quiz", q.title, q.date, q.takers,
              f"{q.complete} complete scores; average {_percent(q.average)}; lowest {_percent(q.lowest)}; "
              f"highest {_percent(q.highest)}")
             for q in d.graded_quizzes]
    rows += [("Live game", g.title, g.date, g.players,
              f"{g.questions_asked} questions asked; {g.answers} answers; correct rate {_percent(_rate_pct(g.correct_rate))}")
             for g in d.games]
    # topics: graded then game, each weakest first (as the Quizzes tab ranks them); without enough data last
    weakest = sorted(d.topics, key=lambda t: (t.quiz_type != "graded", not t.enough_data,
                                              t.correct_rate if t.correct_rate is not None else 2.0,
                                              (t.topic or "").lower()))
    rows += [("Graded topic" if t.quiz_type == "graded" else "Game topic", t.topic or "No topic", "Across selected range", t.students,
              f"{t.question_count} questions; {t.answered_count} answered; {t.correct_count} correct; "
              f"{t.pending_count} pending; correct rate {_percent(_rate_pct(t.correct_rate))}; "
              f"enough data {'yes' if t.enough_data else 'no'}")
             for t in weakest]
    return (["Kind", "Name", "Date", "Students", "Results and details"], rows)


def _percent(value: float | None) -> str:
    return "n/a" if value is None else f"{value:g}%"


def at_risk_table(alert_list) -> Table:
    """The working at-risk list (active alerts not dismissed, as the At-risk tab shows it), one row per alert."""
    return (["Matric no", "Name", "Rule", "Evidence", "Since", "Follow-up", "Note", "Followed up by",
             "Followed up on"],
            [(s.matric_no, s.name, a.rule_label, a.detail, a.raised_at.date(),
              (a.follow_up or "").replace("_", " "), a.follow_up_note, a.follow_up_by_name,
              a.follow_up_at.date() if a.follow_up_at else None)
             for s in alert_list.students for a in s.alerts])


def section_table(d: ClassDashboard, section: str, alert_list=None) -> Table:
    """The table of one section; `alert_list` (an `AlertList`) is needed for `at_risk`."""
    if section == "attendance":
        return attendance_table(d)
    if section == "participation":
        return participation_table(d)
    if section == "participation_details":
        return participation_details_table(d)
    if section == "quizzes":
        return quizzes_table(d)
    if section == "at_risk":
        return at_risk_table(alert_list)
    return students_table(d)          # everything, students


def section_csv(d: ClassDashboard, section: str, alert_list=None) -> str:
    """The CSV of one section; `alert_list` (an `AlertList`) is needed for `at_risk`."""
    return _write(section_table(d, section, alert_list))


# ── Excel workbook of several categories ────────────────────────────────────
# The Export sheet's ticked categories, one worksheet each (the same rows as each section's CSV) after an "About"
# sheet with the course, the range and when it was exported.

XLSX_SECTIONS = ("students", "attendance", "participation", "participation_details", "quizzes", "at_risk")
XLSX_SHEET_NAMES = {"students": "Students summary", "attendance": "Attendance", "participation": "Participation",
                    "participation_details": "Student participation", "quizzes": "Quizzes", "at_risk": "At risk"}
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def parse_sections(raw: str) -> list[str]:
    """`attendance,quizzes` → the known categories in the app's order, without repeats. ValueError for an empty
    list or an unknown name."""
    asked = [x.strip() for x in raw.split(",") if x.strip()]
    if not asked:
        raise ValueError("Choose at least one category")
    unknown = sorted({x for x in asked if x not in XLSX_SECTIONS})
    if unknown:
        raise ValueError(f"Unknown categories: {', '.join(unknown)}")
    return [x for x in XLSX_SECTIONS if x in asked]


def range_text(d: ClassDashboard) -> str:
    if not d.from_date and not d.to_date:
        return "Whole semester"
    if d.from_date and d.to_date:
        return f"{d.from_date.isoformat()} to {d.to_date.isoformat()}"
    return f"from {d.from_date.isoformat()}" if d.from_date else f"until {d.to_date.isoformat()}"


def xlsx_filename(d: ClassDashboard, sections: list[str]) -> str:
    """analytics_<course>[_<categories>][_<from>_<to>].xlsx; all five categories carry no category part."""
    part = "" if list(sections) == list(XLSX_SECTIONS) else "_" + "-".join(sections)
    # an at-risk-only workbook is the current list whatever the range
    span = "" if list(sections) == ["at_risk"] else _span(d)
    return f"analytics_{_code(d)}{part}{span}.xlsx"


def _xlsx_cell(value):
    """`safe_cell`, and without the control characters Excel can't store (a note with one would otherwise fail)."""
    value = safe_cell(value)
    return ILLEGAL_CHARACTERS_RE.sub("", value) if isinstance(value, str) else value


def _width(rows: list[tuple], i: int, title: str) -> int:
    longest = max([len(str(title))] + [len(str(r[i])) for r in rows if r[i] is not None])
    return min(max(10, longest + 2), 50)


def sections_xlsx(d: ClassDashboard, sections: list[str], alert_list=None, exported_at: datetime | None = None
                  ) -> bytes:
    """The workbook: "About", then one sheet per category in `sections` (already checked by `parse_sections`)."""
    bold = Font(bold=True)
    wb = Workbook()
    about = wb.active
    about.title = "About"
    lines = [["SmartClass learning analytics"], [],
             ["Course", f"{d.course_code} — {d.course_name}"], ["Range", range_text(d)],
             ["Exported", (exported_at or now_myt()).strftime("%Y-%m-%d %H:%M")],
             ["Sheets", ", ".join(XLSX_SHEET_NAMES[s] for s in sections)]]
    if "at_risk" in sections:
        lines.append(["Note", "At risk is the current list of open alerts, whatever the range."])
    for line in lines:
        about.append([_xlsx_cell(v) for v in line])
    about["A1"].font = Font(bold=True, size=14)
    for r in range(3, about.max_row + 1):
        about.cell(row=r, column=1).font = bold
    about.column_dimensions["A"].width = 12
    about.column_dimensions["B"].width = 60

    for section in sections:
        header, rows = section_table(d, section, alert_list)
        ws = wb.create_sheet(XLSX_SHEET_NAMES[section])
        ws.append(header)
        for cell in ws[1]:
            cell.font = bold
        for row in rows:
            ws.append([_xlsx_cell(v) for v in row])
        ws.freeze_panes = "A2"
        for i, title in enumerate(header):
            ws.column_dimensions[get_column_letter(i + 1)].width = _width(rows, i, title)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
