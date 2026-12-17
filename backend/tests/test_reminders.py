"""Reminders before a quiz closes or a SPeCTRUM deadline (FR-215, FR-216)."""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import select

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.moodle_snapshot import MoodleSnapshot
from app.models.notification import Notification
from app.models.quiz import Quiz, QuizAttempt
from app.services.notifications import reminders

NOW = datetime(2026, 11, 23, 10, 0)


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(settings, "REMINDER_HOURS", "24,1")


# ── pure rules ──────────────────────────────────────────────────────────────

def test_the_smallest_reminder_time_it_is_inside():
    hours = [24, 1]
    assert reminders.due_reminder(timedelta(hours=30), hours) is None
    assert reminders.due_reminder(timedelta(hours=24), hours) == 24
    assert reminders.due_reminder(timedelta(hours=5), hours) == 24
    assert reminders.due_reminder(timedelta(minutes=59), hours) == 1
    assert reminders.due_reminder(timedelta(0), hours) is None


def test_reminder_hours_setting(monkeypatch):
    monkeypatch.setattr(settings, "REMINDER_HOURS", " 1, 24,x,-3,48 ")
    assert reminders.reminder_hours() == [48, 24, 1]
    monkeypatch.setattr(settings, "REMINDER_HOURS", "")
    assert reminders.reminder_hours() == []


def test_remaining_text():
    assert reminders.remaining_text(timedelta(minutes=45)) == "45 minutes"
    assert reminders.remaining_text(timedelta(seconds=20)) == "1 minute"
    assert reminders.remaining_text(timedelta(hours=1)) == "1 hour"
    assert reminders.remaining_text(timedelta(hours=23, minutes=40)) == "24 hours"


async def test_the_loop_is_off_at_zero(monkeypatch):
    monkeypatch.setattr(settings, "REMINDER_INTERVAL_SECONDS", 0)
    ran = []

    async def run_once(*a):
        ran.append(1)

    monkeypatch.setattr(reminders, "run_once", run_once)
    await reminders.reminders_loop()
    assert ran == []


# ── with the database ────────────────────────────────────────────────────────

async def _quiz(c, title, closes_in, *, kind="graded", status="published", opens_in=-60) -> int:
    async with AsyncSessionLocal() as db:
        q = Quiz(course_id=c.course_id, title=title, type=kind, status=status,
                 timer_mode="question" if kind == "game" else "quiz", timer_seconds=30 if kind == "game" else 600,
                 opens_at=NOW + timedelta(minutes=opens_in) if kind == "graded" else None,
                 closes_at=NOW + closes_in if kind == "graded" else None,
                 published_at=NOW - timedelta(days=1), created_at=NOW - timedelta(days=2), updated_at=NOW)
        db.add(q)
        await db.commit()
        return q.id


async def _notes(event, user_id=None):
    async with AsyncSessionLocal() as db:
        q = select(Notification).where(Notification.event == event).order_by(Notification.user_id, Notification.id)
        if user_id is not None:
            q = q.where(Notification.user_id == user_id)
        return list((await db.execute(q)).scalars())


@pytest.mark.db
async def test_quiz_reminders_go_once_to_students_who_have_not_submitted(shino_class):
    c = shino_class
    soon = await _quiz(c, "Closes soon", timedelta(minutes=40))
    later = await _quiz(c, "Closes tonight", timedelta(hours=10))
    await _quiz(c, "Next week", timedelta(days=7))
    await _quiz(c, "Not open yet", timedelta(hours=5), opens_in=60)
    await _quiz(c, "Draft", timedelta(minutes=30), status="draft")
    async with AsyncSessionLocal() as db:
        db.add(QuizAttempt(quiz_id=soon, student_id=c.student_ids[0], status="submitted", started_at=NOW,
                           submitted_at=NOW))
        db.add(QuizAttempt(quiz_id=soon, student_id=c.student_ids[1], status="in_progress", started_at=NOW))
        await db.commit()

    await reminders.run_once(NOW)
    sent = await _notes("quiz.deadline_reminder")
    by_quiz = {}
    for n in sent:
        by_quiz.setdefault(n.link, []).append(n)
    soon_notes = by_quiz[f"/quizzes/{soon}"]
    assert sorted(n.user_id for n in soon_notes) == sorted(c.student_user_ids[1:])     # not the one who submitted
    assert soon_notes[0].priority == "urgent" and soon_notes[0].title == "Quiz closing soon: Closes soon"
    assert soon_notes[0].message == "Closes soon closes in 40 minutes." and soon_notes[0].subject_key == f"quiz:{soon}:1h"
    later_notes = by_quiz[f"/quizzes/{later}"]
    assert len(later_notes) == 4 and later_notes[0].subject_key == f"quiz:{later}:24h"
    assert set(by_quiz) == {f"/quizzes/{soon}", f"/quizzes/{later}"}
    assert await _notes("quiz.deadline_reminder", c.outsider_user_id) == []

    # the next run sends nothing new; 9 hours later the evening quiz gets its 1-hour reminder
    await reminders.run_once(NOW + timedelta(minutes=5))
    assert len(await _notes("quiz.deadline_reminder")) == len(sent)
    await reminders.run_once(NOW + timedelta(hours=9, minutes=10))
    one_hour = [n for n in await _notes("quiz.deadline_reminder") if n.subject_key == f"quiz:{later}:1h"]
    assert len(one_hour) == 4


@pytest.mark.db
async def test_moodle_deadline_reminders_from_the_snapshot(shino_class):
    c = shino_class
    me = c.student_user_ids[0]

    def item(i, hours, title):
        return {"course_id": 7, "course_code": "SH101", "course_name": "x", "id": i, "title": title,
                "date": (NOW + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:00+08:00"), "link": "l"}

    async with AsyncSessionLocal() as db:
        db.add(MoodleSnapshot(user_id=me, announcements=[], refreshed_at=NOW,
                              deadlines=[item(1, 20, "Report"), item(2, 0.5, "Lab"), item(3, 48, "Essay"),
                                         item(4, -2, "Past")]))
        db.add(MoodleSnapshot(user_id=c.lecturer_user_id, announcements=[], refreshed_at=NOW,
                              deadlines=[item(5, 2, "Lecturer's own")]))
        await db.commit()
    await reminders.run_once(NOW)
    sent = await _notes("moodle.deadline_reminder")
    assert [(n.user_id, n.title, n.subject_key) for n in sent] == [
        (me, "Deadline soon: Report", "moodle:1:24h"), (me, "Deadline soon: Lab", "moodle:2:1h")]
    assert sent[1].message == "Lab (SH101) is due in 30 minutes." and sent[1].priority == "important"
    assert {n.link for n in sent} == {f"/courses/{c.course_id}"}
    await reminders.run_once(NOW + timedelta(minutes=5))
    assert len(await _notes("moodle.deadline_reminder")) == 2
