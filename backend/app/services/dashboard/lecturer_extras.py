"""The lecturer dashboard's M5/M6/M7 parts (FR-202) — S80. Read only, the lecturer's own courses only.

- `participation(db, overview)`: the overview class session's interaction totals (`interaction_read`), no
  student identity, with how many students were expected (the overview's `enrolled`).
- `quizzes(db, lecturer_id, now)`: graded quizzes open now and live games running, with how many students
  have submitted / are playing; and the graded quizzes that closed in the last `RECENT_DAYS`, newest first, with
  their takers and class average.
- `at_risk(db, lecturer_id)`: open at-risk alerts per course (students, not alerts) and the newest few.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.analytics import Alert
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.quiz import Game, Quiz, QuizAnswer, QuizAttempt, QuizQuestion
from app.models.user import Student, User
from app.services import interaction_read, quiz_publish
from app.services.analytics.alerts import RULE_LABELS

RECENT_DAYS = 14
RECENT_LIMIT = 3
RISK_NEWEST = 3


def _taught(lecturer_id: int):
    return select(ClassOccurrence.course_id).where(ClassOccurrence.lecturer_id == lecturer_id)


async def participation(db: AsyncSession, overview: dict | None) -> dict | None:
    if overview is None:
        return None
    t = await interaction_read.session_totals(db, overview["session_id"])
    if t is None:
        return None
    return {
        "session_id": t.session_id, "course_code": overview["course_code"], "expected": overview["enrolled"],
        "participants": t.participants, "questions": t.questions, "poll_answers": t.poll_answers,
        "quick_answers": t.quick_answers, "reactions": t.reactions, "confusion": t.confusion,
    }


async def _enrolled(db: AsyncSession, course_ids: set[int]) -> dict[int, int]:
    if not course_ids:
        return {}
    rows = (await db.execute(
        select(ClassOccurrence.course_id, func.count(func.distinct(Enrollment.student_id)))
        .join(Enrollment, Enrollment.occurrence_id == ClassOccurrence.id)
        .where(ClassOccurrence.course_id.in_(course_ids)).group_by(ClassOccurrence.course_id))).all()
    return dict(rows)


async def _submitted(db: AsyncSession, quiz_ids: list[int]) -> dict[int, int]:
    if not quiz_ids:
        return {}
    return dict((await db.execute(
        select(QuizAttempt.quiz_id, func.count()).where(QuizAttempt.quiz_id.in_(quiz_ids),
                                                        QuizAttempt.status == "submitted")
        .group_by(QuizAttempt.quiz_id))).all())


async def _averages(db: AsyncSession, quiz_ids: list[int]) -> dict[int, float | None]:
    """Class average (0-100) of the submitted attempts whose answers are all marked."""
    if not quiz_ids:
        return {}
    approved = dict((await db.execute(
        select(QuizQuestion.quiz_id, func.count()).where(QuizQuestion.quiz_id.in_(quiz_ids), QuizQuestion.approved)
        .group_by(QuizQuestion.quiz_id))).all())
    rows = (await db.execute(
        select(QuizAttempt.quiz_id, QuizAttempt.id, func.sum(QuizAnswer.score), func.count(QuizAnswer.id),
               func.count(QuizAnswer.score))
        .join(QuizAnswer, QuizAnswer.attempt_id == QuizAttempt.id, isouter=True)
        .where(QuizAttempt.quiz_id.in_(quiz_ids), QuizAttempt.status == "submitted")
        .group_by(QuizAttempt.quiz_id, QuizAttempt.id))).all()
    per_quiz: dict[int, list[float]] = {}
    for quiz_id, _attempt, total, answers, scored in rows:
        questions = approved.get(quiz_id, 0)
        if not questions or scored < answers:          # still being marked
            continue
        per_quiz.setdefault(quiz_id, []).append(float((total or Decimal(0)) / questions * 100))
    return {qid: round(sum(v) / len(v), 1) if (v := per_quiz.get(qid)) else None for qid in quiz_ids}


async def quizzes(db: AsyncSession, lecturer_id: int, now: datetime) -> dict:
    rows = (await db.execute(
        select(Quiz, Course.code).join(Course, Course.id == Quiz.course_id)
        .where(Quiz.course_id.in_(_taught(lecturer_id)), Quiz.status != "draft"))).all()
    live_games = set((await db.execute(select(Game.quiz_id).where(
        Game.quiz_id.in_([q.id for q, _ in rows] or [0]), Game.phase != "ended"))).scalars())
    running, recent = [], []
    for quiz, code in rows:
        if quiz.type == "game":
            if quiz.id in live_games:
                running.append((quiz, code, "live"))
            continue
        state = quiz_publish.window(quiz, now)
        if state == "open" and quiz.status == "published":
            running.append((quiz, code, "open"))
        elif state == "closed":
            ended = quiz.closes_at if quiz.closes_at and quiz.closes_at <= now else quiz.updated_at
            if ended and ended >= now - timedelta(days=RECENT_DAYS):
                recent.append((quiz, code, ended))
    recent.sort(key=lambda r: (r[2], r[0].id), reverse=True)
    recent = recent[:RECENT_LIMIT]
    ids = [q.id for q, _, _ in running] + [q.id for q, _, _ in recent]
    submitted = await _submitted(db, ids)
    enrolled = await _enrolled(db, {q.course_id for q, _, _ in running})
    averages = await _averages(db, [q.id for q, _, _ in recent])
    running.sort(key=lambda r: (r[2] != "live", r[0].closes_at or datetime.max, r[0].id))
    return {
        "running": [{
            "quiz_id": q.id, "title": q.title, "course_code": code, "type": q.type, "state": state,
            "closes_at": q.closes_at, "submitted": submitted.get(q.id, 0), "expected": enrolled.get(q.course_id, 0),
        } for q, code, state in running],
        "recent": [{
            "quiz_id": q.id, "title": q.title, "course_code": code, "closed_at": ended,
            "takers": submitted.get(q.id, 0), "average": averages.get(q.id),
        } for q, code, ended in recent],
    }


async def at_risk(db: AsyncSession, lecturer_id: int) -> dict:
    rows = (await db.execute(
        select(Alert, Course.code, User.name)
        .join(Course, Course.id == Alert.course_id)
        .join(Student, Student.id == Alert.student_id).join(User, User.id == Student.user_id)
        .where(Alert.course_id.in_(_taught(lecturer_id)), Alert.state == "active")
        .order_by(Alert.raised_at.desc(), Alert.id.desc()))).all()
    per_course: dict[int, dict] = {}
    for alert, code, _name in rows:
        c = per_course.setdefault(alert.course_id, {"course_id": alert.course_id, "course_code": code, "students": set()})
        c["students"].add(alert.student_id)
    courses = sorted(({**c, "students": len(c["students"])} for c in per_course.values()),
                     key=lambda c: (-c["students"], c["course_code"]))
    return {
        "students": len({a.student_id for a, _, _ in rows}),
        "courses": courses,
        "newest": [{"alert_id": a.id, "course_id": a.course_id, "course_code": code, "student_name": name,
                    "rule": a.rule, "rule_label": RULE_LABELS.get(a.rule, a.rule), "raised_at": a.raised_at}
                   for a, code, name in rows[:RISK_NEWEST]],
    }
