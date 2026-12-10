"""Per-student, per-course indicators for Module 7 (FR-701, FR-702, FR-706, FR-713) — S60.
Documented in docs/interfaces.md ("Learning analytics indicators").

Rules:
- Reads only through the three read interfaces: `attendance_read` (M3, FR-313), `interaction_read`
  (M5, FR-517) and `quiz_read` (M6, FR-621). Never writes, never commits (FR-701).
- Attendance follows FR-308 as `attendance_read` does: Late counts as attended, Excused is neither
  attended nor an absence, only closed sessions count.
- Participation is counted per closed class session the student was expected at (their records,
  Excused ones left out), so it lines up with attendance; a running class counts once it is closed.
  Participation = polls answered + named questions + reactions (FR-702). Anonymous questions are
  never in a per-student figure (FR-713); they are only in `class_totals`.
- Graded-quiz average, trend and declining run use complete scores only (no short answer still
  waiting for a grade). Game quizzes and topic mastery from graded and game answers stay apart.
- "Not enough data" (FR-706): every indicator carries `enough_data`, false below the configured
  minimum (`ANALYTICS_MIN_*`). Screens show "not enough data" for it and the at-risk rules (S63) skip it.
- No permission checks: the caller checks the user may see the course (NFR-04, FR-714) first. A
  student's own view must use `student_indicators(..., audience="student")` so unreleased quiz
  results stay hidden (FR-618).
Returned objects are frozen dataclasses; fields may be added later but are never renamed or removed.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.services import attendance_read, interaction_read, quiz_read
from app.services.attendance_read import (
    ATTENDED_STATUSES,
    AttendanceRate,
    AttendanceRow,
    absence_streak,
)
from app.services.interaction_read import SessionInteractionTotals, StudentInteractionCounts
from app.services.quiz_read import GameParticipation, GradedScore, TopicResult

__all__ = [
    "Minimums",
    "AttendanceIndicator",
    "SessionParticipation",
    "ParticipationIndicator",
    "QuizScorePoint",
    "GradedQuizIndicator",
    "GameIndicator",
    "TopicMastery",
    "StudentIndicators",
    "ClassTotals",
    "build_student",
    "score_trend",
    "declining_run",
    "course_indicators",
    "student_indicators",
    "class_totals",
]

Audience = Literal["student", "lecturer"]
Trend = Literal["up", "down", "flat"]


# ── minimums (FR-706) ──────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Minimums:
    """Below these an indicator is "not enough data". Defaults come from the settings."""
    sessions: int
    graded_quizzes: int
    games: int
    topic_questions: int
    trend_flat_points: float

    @classmethod
    def from_settings(cls) -> Minimums:
        return cls(sessions=settings.ANALYTICS_MIN_SESSIONS,
                   graded_quizzes=settings.ANALYTICS_MIN_GRADED_QUIZZES,
                   games=settings.ANALYTICS_MIN_GAMES,
                   topic_questions=settings.ANALYTICS_MIN_TOPIC_QUESTIONS,
                   trend_flat_points=settings.ANALYTICS_TREND_FLAT_POINTS)


# ── results ────────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class AttendanceIndicator:
    present: int
    late: int
    excused: int
    absent: int
    counted_sessions: int        # closed sessions - excused
    rate: float | None           # (present + late) / counted_sessions, percent, 1 decimal; None when 0 counted
    absences: int                # = absent (Excused is never an absence)
    consecutive_absences: int    # absences in a row up to the latest closed session
    longest_absences: int        # longest run so far
    last_attended: date | None   # latest present/late session
    enough_data: bool            # counted_sessions >= Minimums.sessions


@dataclass(frozen=True)
class SessionParticipation:
    """The student in one closed class session (oldest first in a series)."""
    session_id: int
    date: date | None
    status: str                  # attendance status: present | late | absent (excused sessions are left out)
    polls_answered: int
    questions: int               # named only (FR-713)
    reactions: int
    quick_answers: int
    upvotes: int
    confusion: int
    participation: int           # polls_answered + questions + reactions


@dataclass(frozen=True)
class ParticipationIndicator:
    sessions: int                # closed sessions counted (excused ones left out)
    polls_answered: int
    questions: int               # questions submitted, named only (FR-713)
    reactions: int
    quick_answers: int
    upvotes: int
    confusion: int               # confusion signals
    participation: int           # polls_answered + questions + reactions (FR-702 participation frequency)
    per_session: float | None    # participation / sessions, 2 decimals; None when no session
    by_session: tuple[SessionParticipation, ...]
    enough_data: bool            # sessions >= Minimums.sessions


@dataclass(frozen=True)
class QuizScorePoint:
    quiz_id: int
    quiz_title: str
    date: date
    percent: float
    complete: bool               # False while a short answer waits for a grade (left out of the figures)


@dataclass(frozen=True)
class GradedQuizIndicator:
    scores: tuple[QuizScorePoint, ...]  # every graded quiz taken, oldest first
    quizzes: int                 # complete scores
    average: float | None        # of complete scores, 1 decimal
    latest: float | None         # latest complete score
    trend: Trend | None          # slope of the complete scores; None below 2 scores
    declining_run: int           # complete scores at the end, each lower than the one before (0: none, 1: no drop)
    enough_data: bool            # quizzes >= Minimums.graded_quizzes


@dataclass(frozen=True)
class GameIndicator:
    games_held: int              # games played in the course (by anyone) in the range
    games_played: int            # ...that this student played
    participation_rate: float | None   # games_played / games_held, 0-1, 2 decimals
    questions_answered: int
    correct_count: int
    correct_rate: float | None   # correct_count / questions_answered, 0-1, 2 decimals
    enough_data: bool            # games_held >= Minimums.games


@dataclass(frozen=True)
class TopicMastery:
    quiz_type: str               # graded | game (never mixed, FR-702)
    topic: str | None            # None: questions without a topic
    question_count: int
    answered_count: int
    correct_count: int
    pending_count: int
    correct_rate: float | None   # 0-1 of the questions that aren't pending
    enough_data: bool            # question_count - pending_count >= Minimums.topic_questions


@dataclass(frozen=True)
class StudentIndicators:
    student_id: int              # students.id
    matric_no: str
    name: str
    course_id: int
    course_code: str
    attendance: AttendanceIndicator
    participation: ParticipationIndicator
    graded: GradedQuizIndicator
    games: GameIndicator
    topics_graded: tuple[TopicMastery, ...]
    topics_game: tuple[TopicMastery, ...]


@dataclass(frozen=True)
class ClassTotals:
    """Class-level interaction totals over the closed sessions, anonymous questions included, no identity."""
    course_id: int
    sessions: int
    polls_run: int
    poll_answers: int
    questions: int               # anonymous included (FR-713)
    anonymous_questions: int
    upvotes: int
    quick_answers: int
    reactions: int
    confusion: int
    by_session: tuple[SessionInteractionTotals, ...]  # oldest first


# ── pure figures ───────────────────────────────────────────────────────────────

def _ratio(a: int, b: int, places: int = 2) -> float | None:
    return round(a / b, places) if b else None


def score_trend(percents: list[float], flat_points: float) -> Trend | None:
    """Least-squares slope of the scores (points per quiz): up, down, or flat within `flat_points`."""
    n = len(percents)
    if n < 2:
        return None
    mean_x = (n - 1) / 2
    mean_y = sum(percents) / n
    slope = (sum((i - mean_x) * (y - mean_y) for i, y in enumerate(percents))
             / sum((i - mean_x) ** 2 for i in range(n)))
    if abs(slope) < flat_points:
        return "flat"
    return "up" if slope > 0 else "down"


def declining_run(percents: list[float]) -> int:
    """How many scores at the end each fall below the one before, counting the first of the run:
    [80, 70, 60] -> 3, [60, 70] -> 1, [] -> 0. Equal scores break the run."""
    if not percents:
        return 0
    run = 1
    for i in range(len(percents) - 1, 0, -1):
        if percents[i] < percents[i - 1]:
            run += 1
        else:
            break
    return run


def _attendance(rate: AttendanceRate | None, rows: list[AttendanceRow], mins: Minimums) -> AttendanceIndicator:
    current, longest = absence_streak([r.status for r in rows])
    attended = [r.date for r in rows if r.status in ATTENDED_STATUSES]
    counted = rate.counted_sessions if rate else 0
    return AttendanceIndicator(
        present=rate.present if rate else 0, late=rate.late if rate else 0,
        excused=rate.excused if rate else 0, absent=rate.absent if rate else 0,
        counted_sessions=counted, rate=rate.rate if rate else None, absences=rate.absent if rate else 0,
        consecutive_absences=current, longest_absences=longest,
        last_attended=attended[-1] if attended else None, enough_data=counted >= mins.sessions)


def _participation(rows: list[AttendanceRow], counts: dict[int, StudentInteractionCounts],
                   mins: Minimums) -> ParticipationIndicator:
    series: list[SessionParticipation] = []
    for r in rows:
        if r.status == "excused":
            continue
        c = counts.get(r.session_id)
        polls, questions, reactions = (c.polls_answered, c.questions, c.reactions) if c else (0, 0, 0)
        series.append(SessionParticipation(
            session_id=r.session_id, date=r.date, status=r.status, polls_answered=polls, questions=questions,
            reactions=reactions, quick_answers=c.quick_answers if c else 0, upvotes=c.upvotes if c else 0,
            confusion=c.confusion if c else 0, participation=polls + questions + reactions))

    def total(field: str) -> int:
        return sum(getattr(s, field) for s in series)

    participation = total("participation")
    return ParticipationIndicator(
        sessions=len(series), polls_answered=total("polls_answered"), questions=total("questions"),
        reactions=total("reactions"), quick_answers=total("quick_answers"), upvotes=total("upvotes"),
        confusion=total("confusion"), participation=participation, per_session=_ratio(participation, len(series)),
        by_session=tuple(series), enough_data=len(series) >= mins.sessions)


def _graded(scores: list[GradedScore], mins: Minimums) -> GradedQuizIndicator:
    ordered = sorted(scores, key=lambda s: (s.submitted_at, s.quiz_id))
    points = tuple(QuizScorePoint(quiz_id=s.quiz_id, quiz_title=s.quiz_title, date=s.date, percent=s.percent,
                                  complete=s.pending_count == 0) for s in ordered)
    done = [p.percent for p in points if p.complete]
    return GradedQuizIndicator(
        scores=points, quizzes=len(done), average=round(sum(done) / len(done), 1) if done else None,
        latest=done[-1] if done else None, trend=score_trend(done, mins.trend_flat_points),
        declining_run=declining_run(done), enough_data=len(done) >= mins.graded_quizzes)


def _games(rows: list[GameParticipation], mins: Minimums) -> GameIndicator:
    held = len({r.quiz_id for r in rows})
    played = sum(1 for r in rows if r.played)
    answered = sum(r.questions_answered for r in rows)
    correct = sum(r.correct_count for r in rows)
    return GameIndicator(games_held=held, games_played=played, participation_rate=_ratio(played, held),
                         questions_answered=answered, correct_count=correct, correct_rate=_ratio(correct, answered),
                         enough_data=held >= mins.games)


def _topics(rows: list[TopicResult], quiz_type: str, mins: Minimums) -> tuple[TopicMastery, ...]:
    out = [TopicMastery(quiz_type=r.quiz_type, topic=r.topic, question_count=r.question_count,
                        answered_count=r.answered_count, correct_count=r.correct_count,
                        pending_count=r.pending_count, correct_rate=r.correct_rate,
                        enough_data=r.question_count - r.pending_count >= mins.topic_questions)
           for r in rows if r.quiz_type == quiz_type]
    return tuple(sorted(out, key=lambda t: (t.topic is None, (t.topic or "").lower(), t.topic or "")))


def build_student(*, student_id: int, matric_no: str, name: str, course_id: int, course_code: str,
                  rate: AttendanceRate | None, records: list[AttendanceRow],
                  session_counts: dict[int, StudentInteractionCounts], scores: list[GradedScore],
                  games: list[GameParticipation], topics: list[TopicResult],
                  minimums: Minimums | None = None) -> StudentIndicators:
    """Every FR-702 figure of one student in one course, from that student's rows of the three reads.
    `records` are the student's closed-session rows, oldest first; `session_counts` maps a session id to
    the student's interaction counts in it."""
    mins = minimums or Minimums.from_settings()
    return StudentIndicators(
        student_id=student_id, matric_no=matric_no, name=name, course_id=course_id, course_code=course_code,
        attendance=_attendance(rate, records, mins), participation=_participation(records, session_counts, mins),
        graded=_graded(scores, mins), games=_games(games, mins),
        topics_graded=_topics(topics, "graded", mins), topics_game=_topics(topics, "game", mins))


# ── reads ──────────────────────────────────────────────────────────────────────

async def _session_counts(db: AsyncSession, session_ids: list[int]
                          ) -> dict[int, dict[int, StudentInteractionCounts]]:
    """{student_id: {session_id: counts}} over the given sessions."""
    out: dict[int, dict[int, StudentInteractionCounts]] = defaultdict(dict)
    for sid in dict.fromkeys(session_ids):
        for c in await interaction_read.session_student_counts(db, sid):
            out[c.student_id][sid] = c
    return out


def _by_student(rows) -> dict[int, list]:
    out: dict[int, list] = defaultdict(list)
    for r in rows:
        out[r.student_id].append(r)
    return out


async def course_indicators(db: AsyncSession, course_id: int, from_date: date | None = None,
                            to_date: date | None = None, *, minimums: Minimums | None = None
                            ) -> list[StudentIndicators]:
    """Every enrolled student's indicators in the course, by matric no. Everything the lecturer may see
    (quiz results whether released or not). For lecturers and admins only."""
    rates = await attendance_read.course_rates(db, course_id, from_date, to_date)
    records = _by_student(await attendance_read.course_records(db, course_id, from_date, to_date))
    counts = await _session_counts(db, [r.session_id for rows in records.values() for r in rows])
    scores = _by_student(await quiz_read.course_graded_scores(db, course_id, from_date, to_date))
    games = _by_student(await quiz_read.course_game_participation(db, course_id, from_date, to_date))
    topics = _by_student(await quiz_read.course_topic_results(db, course_id, from_date, to_date))
    return [build_student(student_id=r.student_id, matric_no=r.matric_no, name=r.name, course_id=r.course_id,
                          course_code=r.course_code, rate=r, records=records[r.student_id],
                          session_counts=counts[r.student_id], scores=scores[r.student_id],
                          games=games[r.student_id], topics=topics[r.student_id], minimums=minimums)
            for r in rates]


async def student_indicators(db: AsyncSession, student_id: int, course_id: int, *, audience: Audience,
                             from_date: date | None = None, to_date: date | None = None,
                             minimums: Minimums | None = None) -> StudentIndicators | None:
    """One student's indicators in one course, or None when they aren't enrolled in it.
    `audience="student"` for the student's own view: only released quiz results count (FR-618)."""
    if audience not in ("student", "lecturer"):
        raise ValueError(f"unknown audience {audience!r}")
    rate = next((r for r in await attendance_read.student_rates(db, student_id, from_date, to_date)
                 if r.course_id == course_id), None)
    if rate is None:
        return None
    records = await attendance_read.student_records(db, student_id, course_id, from_date, to_date)
    counts = (await _session_counts(db, [r.session_id for r in records])).get(student_id, {})
    return build_student(
        student_id=rate.student_id, matric_no=rate.matric_no, name=rate.name, course_id=rate.course_id,
        course_code=rate.course_code, rate=rate, records=records, session_counts=counts,
        scores=await quiz_read.student_graded_scores(db, student_id, course_id, audience=audience,
                                                     from_date=from_date, to_date=to_date),
        games=await quiz_read.student_game_participation(db, student_id, course_id, from_date, to_date),
        topics=await quiz_read.student_topic_results(db, student_id, course_id, audience=audience,
                                                     from_date=from_date, to_date=to_date),
        minimums=minimums)


async def class_totals(db: AsyncSession, course_id: int, from_date: date | None = None,
                       to_date: date | None = None) -> ClassTotals:
    """The course's interaction totals over its closed sessions, anonymous questions included (FR-713)."""
    closed = {r.session_id for r in await attendance_read.course_records(db, course_id, from_date, to_date)}
    sessions = tuple(t for t in await interaction_read.course_session_totals(db, course_id, from_date, to_date)
                     if t.session_id in closed)

    def total(field: str) -> int:
        return sum(getattr(t, field) for t in sessions)

    return ClassTotals(course_id=course_id, sessions=len(sessions), polls_run=total("polls_run"),
                       poll_answers=total("poll_answers"), questions=total("questions"),
                       anonymous_questions=total("anonymous_questions"), upvotes=total("upvotes"),
                       quick_answers=total("quick_answers"), reactions=total("reactions"),
                       confusion=total("confusion"), by_session=sessions)
