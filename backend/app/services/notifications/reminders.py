"""Reminders before a deadline (FR-215).

A background job (started in `app/main.py`) runs every `REMINDER_INTERVAL_SECONDS` (<= 0 turns it off):

- `quiz.deadline_reminder` (urgent) to each active enrolled student who hasn't submitted a published graded quiz
  that closes within a reminder time;
- `moodle.deadline_reminder` (important) to each student whose SPeCTRUM snapshot has a deadline within one.

The reminder times are `REMINDER_HOURS` (default "24,1"). At each run an item gets the reminder of the smallest
time it is already inside (a quiz published 2 hours before it closes gets only the 1-hour one), and the
notification subject carries that time, so the store's de-duplication sends each reminder once per user (FR-216).
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.core.timezone import MYT, now_myt
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.moodle_snapshot import MoodleSnapshot
from app.models.quiz import Quiz, QuizAttempt
from app.models.user import Student, User
from app.services import notify
from app.services.dashboard.moodle_snapshot import smartclass_courses

log = logging.getLogger(__name__)


def clock() -> datetime:
    """Current naive MYT time. Tests monkeypatch this (controlled clock)."""
    return now_myt()


def reminder_hours() -> list[int]:
    """The configured reminder times in hours, largest first; bad entries are ignored."""
    out = set()
    for part in str(settings.REMINDER_HOURS).split(","):
        try:
            h = int(part.strip())
        except ValueError:
            continue
        if h > 0:
            out.add(h)
    return sorted(out, reverse=True)


def due_reminder(left: timedelta, hours: list[int]) -> int | None:
    """The reminder time (hours) to send for something `left` away: the smallest one it is inside, else None."""
    if left <= timedelta(0):
        return None
    inside = [h for h in hours if left <= timedelta(hours=h)]
    return min(inside) if inside else None


def remaining_text(left: timedelta) -> str:
    minutes = max(1, int(left.total_seconds() // 60))
    if minutes < 60:
        return f"{minutes} minute{'' if minutes == 1 else 's'}"
    hours = round(minutes / 60)
    return f"{hours} hour{'' if hours == 1 else 's'}"


async def _quiz_reminders(db: AsyncSession, now: datetime, hours: list[int]) -> int:
    horizon = now + timedelta(hours=max(hours))
    quizzes = (await db.execute(
        select(Quiz, Course.code).join(Course, Course.id == Quiz.course_id)
        .where(Quiz.type == "graded", Quiz.status == "published", Quiz.closes_at.is_not(None),
               Quiz.closes_at > now, Quiz.closes_at <= horizon,
               (Quiz.opens_at.is_(None)) | (Quiz.opens_at <= now)))).all()
    sent = 0
    for quiz, code in quizzes:
        h = due_reminder(quiz.closes_at - now, hours)
        if h is None:
            continue
        submitted = exists().where(QuizAttempt.quiz_id == quiz.id, QuizAttempt.student_id == Student.id,
                                   QuizAttempt.status == "submitted")
        users = sorted(set((await db.execute(
            select(User.id).join(Student, Student.user_id == User.id)
            .join(Enrollment, Enrollment.student_id == Student.id)
            .join(ClassOccurrence, ClassOccurrence.id == Enrollment.occurrence_id)
            .where(ClassOccurrence.course_id == quiz.course_id, User.status == "active", User.role == "student",
                   ~submitted))).scalars()))
        if users:
            await notify.emit("quiz.deadline_reminder", users, {
                "quiz_id": quiz.id, "quiz_title": quiz.title, "course_code": code, "reminder": f"{h}h",
                "remaining": remaining_text(quiz.closes_at - now)})
            sent += len(users)
    return sent


def _parse(value) -> datetime | None:
    try:
        return datetime.fromisoformat(value).astimezone(MYT).replace(tzinfo=None)
    except (TypeError, ValueError):
        return None


async def _moodle_reminders(db: AsyncSession, now: datetime, hours: list[int]) -> int:
    rows = (await db.execute(
        select(MoodleSnapshot.user_id, MoodleSnapshot.deadlines).join(User, User.id == MoodleSnapshot.user_id)
        .where(User.status == "active", User.role == "student"))).all()
    course_of = await smartclass_courses([d for _, deadlines in rows for d in deadlines or [] if d.get("course_id")])
    sent = 0
    for user_id, deadlines in rows:
        for d in deadlines or []:
            due = _parse(d.get("date"))
            if due is None or d.get("id") is None:
                continue
            h = due_reminder(due - now, hours)
            if h is None:
                continue
            course_id = course_of.get(d.get("course_id"))
            await notify.emit("moodle.deadline_reminder", [user_id], {
                "link": f"/courses/{course_id}" if course_id else "/home",
                "moodle_event_id": d.get("id"), "deadline_title": d.get("title") or "A deadline",
                "course_code": d.get("course_code"), "reminder": f"{h}h", "remaining": remaining_text(due - now)})
            sent += 1
    return sent


async def run_once(now: datetime | None = None) -> int:
    """Send the reminders due now; returns how many recipients were addressed (duplicates are dropped later)."""
    hours = reminder_hours()
    if not hours:
        return 0
    now = now or clock()
    async with AsyncSessionLocal() as db:
        return await _quiz_reminders(db, now, hours) + await _moodle_reminders(db, now, hours)


async def reminders_loop() -> None:
    """Background task started in main.py."""
    if settings.REMINDER_INTERVAL_SECONDS <= 0:
        return
    while True:
        try:
            await run_once()
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - the job must keep running
            log.warning("deadline reminders failed (%s)", exc.__class__.__name__)
        await _sleep(settings.REMINDER_INTERVAL_SECONDS)


_sleep = asyncio.sleep   # the wait between runs, replaceable on its own
