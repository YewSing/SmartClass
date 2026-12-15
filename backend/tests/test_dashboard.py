"""S18: student and lecturer dashboard reads (FR-201, FR-202)."""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import select, update

from app.core.database import AsyncSessionLocal
from app.models.attendance import AttendanceRecord
from app.models.class_ import ClassOccurrence, Course
from app.models.moodle_snapshot import MoodleSnapshot
from app.models.notification import Notification
from app.models.session import AttendanceSession
from app.services import session_schedule, session_service
from app.services.dashboard import reads
from tests.shino_helpers import ShinoClass, build_shino_class

pytestmark = pytest.mark.db

DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


async def record(session_id: int, student_id: int, status: str) -> None:
    async with AsyncSessionLocal() as db:
        db.add(AttendanceRecord(session_id=session_id, student_id=student_id, status=status,
                                detected_at=session_schedule.clock()))
        await db.commit()


async def close(session_id: int) -> None:
    async with AsyncSessionLocal() as db:
        await session_service.close_session(session_id, db)
        await db.commit()


async def past_closed_session(c: ShinoClass, days_ago: int, statuses: list[str]) -> int:
    """A closed session `days_ago` days back with one record per enrolled student (same order)."""
    when = session_schedule.clock() - timedelta(days=days_ago)
    async with AsyncSessionLocal() as db:
        sess = AttendanceSession(occurrence_id=c.occurrence_id, lecturer_id=c.lecturer_id,
                                 class_date=when.date(), starts_at=when, ends_at=when + timedelta(hours=2),
                                 opened_at=when, closed_at=when + timedelta(hours=2),
                                 status="closed", source="manual")
        db.add(sess)
        await db.flush()
        db.add_all([AttendanceRecord(session_id=sess.id, student_id=sid, status=st)
                    for sid, st in zip(c.student_ids, statuses)])
        await db.commit()
        return sess.id


async def notify(user_id: int, priority: str, title: str, read: bool = False,
                 hours_ago: float = 1) -> int:
    created = reads.clock() - timedelta(hours=hours_ago)
    async with AsyncSessionLocal() as db:
        n = Notification(user_id=user_id, event="announcement.posted", priority=priority, title=title,
                         message=f"msg {title}", link="/notifications", subject_key=f"t:{title}:{user_id}",
                         created_at=created, read_at=created + timedelta(minutes=5) if read else None)
        db.add(n)
        await db.commit()
        return n.id


async def get(c: ShinoClass, user_id: int, role: str, path: str):
    async with c.client(user_id, role) as client:
        return await client.get(path)


def today_slot_day() -> str:
    return DAYS[session_schedule.clock().weekday()]


# ── student (FR-201) ───────────────────────────────────────────────────────────

async def test_student_today_class_shows_own_status_while_open(shino_class):
    c = shino_class
    await record(c.session_id, c.student_ids[0], "present")
    await record(c.session_id, c.student_ids[1], "late")

    r = await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")
    assert r.status_code == 200
    body = r.json()
    assert body["date"] == session_schedule.clock().date().isoformat()
    [cls] = body["today_classes"]
    assert cls["occurrence_id"] == c.occurrence_id and cls["course_code"] == "SH101"
    assert cls["session_id"] == c.session_id and cls["session_status"] == "open"
    assert cls["attendance_status"] == "present"
    assert cls["room"] == "SH-R1" and cls["start_time"] is not None

    late = (await get(c, c.student_user_ids[1], "student", "/student/me/dashboard")).json()
    assert late["today_classes"][0]["attendance_status"] == "late"
    unseen = (await get(c, c.student_user_ids[2], "student", "/student/me/dashboard")).json()
    assert unseen["today_classes"][0]["attendance_status"] == "not_recorded"


async def test_student_status_after_close_and_rates_per_course(shino_class):
    c = shino_class
    await past_closed_session(c, 7, ["present", "absent", "excused", "late"])
    await record(c.session_id, c.student_ids[0], "late")
    await close(c.session_id)

    me = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    assert me["today_classes"][0]["session_status"] == "closed"
    assert me["today_classes"][0]["attendance_status"] == "late"
    [rate] = me["attendance_rates"]
    assert rate["course_code"] == "SH101" and rate["course_name"] == "Shino Test Course"
    assert (rate["present"], rate["late"], rate["absent"], rate["closed_sessions"]) == (1, 1, 0, 2)
    assert rate["rate"] == 100.0

    second = (await get(c, c.student_user_ids[1], "student", "/student/me/dashboard")).json()
    assert second["today_classes"][0]["attendance_status"] == "absent"     # close marked them absent
    assert second["attendance_rates"][0]["rate"] == 0.0
    excused = (await get(c, c.student_user_ids[2], "student", "/student/me/dashboard")).json()
    assert excused["attendance_rates"][0]["rate"] == 0.0                   # 0/(2-1): excused left out


async def test_student_rate_is_null_without_closed_sessions(shino_class):
    c = shino_class
    body = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    [rate] = body["attendance_rates"]
    assert rate["rate"] is None and rate["closed_sessions"] == 0


async def test_outsider_sees_no_classes_rates_or_others_notifications(shino_class):
    c = shino_class
    await notify(c.student_user_ids[0], "urgent", "for-enrolled")
    body = (await get(c, c.outsider_user_id, "student", "/student/me/dashboard")).json()
    assert body["today_classes"] == [] and body["attendance_rates"] == []
    assert body["priority_notifications"] == [] and body["unread_count"] == 0


async def test_student_moodle_snapshot_with_refreshed_at_and_isolation(shino_class):
    c = shino_class
    empty = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    assert empty["moodle"] == {"announcements": [], "deadlines": [], "refreshed_at": None}

    ann = {"course_id": 5, "course_code": "SH101", "course_name": "Shino Test Course", "id": 11,
           "title": "Welcome", "date": "2026-11-20T09:00:00+08:00",
           "link": "http://moodle/mod/forum/discuss.php?d=11"}
    dl = {"course_id": 5, "course_code": "SH101", "course_name": "Shino Test Course", "id": 21,
          "title": "Assignment 1", "type": "assign",
          "date": (reads.clock() + timedelta(days=3)).strftime("%Y-%m-%dT23:59:00+08:00"),
          "link": "http://moodle/calendar/view.php?view=day&course=5&time=1"}
    async with AsyncSessionLocal() as db:
        db.add(MoodleSnapshot(user_id=c.student_user_ids[0], announcements=[ann], deadlines=[dl],
                              refreshed_at=datetime(2026, 11, 22, 8, 30)))
        await db.commit()

    body = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    assert body["moodle"]["announcements"] == [{**ann, "new": False, "notification_id": None}]
    assert body["moodle"]["deadlines"] == [{**dl, "new": False, "notification_id": None}]
    assert body["moodle"]["refreshed_at"].startswith("2026-11-22T08:30")
    other = (await get(c, c.student_user_ids[1], "student", "/student/me/dashboard")).json()
    assert other["moodle"]["announcements"] == [] and other["moodle"]["refreshed_at"] is None


async def test_student_priority_notifications_unread_urgent_first_only_mine(shino_class):
    c = shino_class
    me = c.student_user_ids[0]
    await notify(me, "important", "imp")
    await notify(me, "urgent", "urg")
    await notify(me, "general", "gen")
    await notify(me, "urgent", "old-read", read=True)
    await notify(c.student_user_ids[1], "urgent", "not-mine")

    body = (await get(c, me, "student", "/student/me/dashboard")).json()
    assert [n["title"] for n in body["priority_notifications"]] == ["urg", "imp"]
    assert body["unread_count"] == 3          # every unread, general included
    assert body["live_activity"] is None      # no open poll or quick question


async def test_attention_is_newest_first_and_leaves_out_old_ones(shino_class):
    c = shino_class
    me = c.student_user_ids[0]
    await notify(me, "urgent", "old-urgent", hours_ago=24 * 8)
    await notify(me, "urgent", "urgent-yesterday", hours_ago=24)
    await notify(me, "important", "important-now", hours_ago=0.5)
    body = (await get(c, me, "student", "/student/me/dashboard")).json()
    assert [n["title"] for n in body["priority_notifications"]] == ["important-now", "urgent-yesterday"]
    assert body["unread_count"] == 3          # the old one is still unread in the feed
    lec = (await get(c, c.lecturer_user_id, "lecturer", "/lecturer/dashboard")).json()
    assert lec["priority_notifications"] == []


async def _open_poll_and_quick(session_id: int, lecturer_user_id: int):
    from app.models.interaction import Poll, PollOption, QuickQuestion

    now = reads.clock()
    async with AsyncSessionLocal() as db:
        poll = Poll(attendance_session_id=session_id, question="Which is faster?", multiple=False,
                    status="open", show_results=False, created_by_user_id=lecturer_user_id,
                    created_at=now, started_at=now)
        db.add(poll)
        await db.flush()
        db.add_all([PollOption(poll_id=poll.id, position=i, text=t) for i, t in enumerate(["A", "B"])])
        quick = QuickQuestion(attendance_session_id=session_id, prompt="One word for today?", max_chars=40,
                              status="open", created_by_user_id=lecturer_user_id, created_at=now)
        db.add(quick)
        await db.commit()
        return poll.id, quick.id


async def test_live_activity_shows_the_open_poll_and_quick_question(shino_class):
    from app.models.interaction import PollOption, PollVote, QuickAnswer

    c = shino_class
    poll_id, quick_id = await _open_poll_and_quick(c.session_id, c.lecturer_user_id)
    body = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    assert body["live_activity"] == [{
        "session_id": c.session_id, "course_code": "SH101",
        "poll": {"id": poll_id, "question": "Which is faster?", "voted": False},
        "quick_question": {"id": quick_id, "prompt": "One word for today?", "answered": False},
    }]

    async with AsyncSessionLocal() as db:
        option = await db.scalar(select(PollOption.id).where(PollOption.poll_id == poll_id).limit(1))
        db.add(PollVote(poll_id=poll_id, option_id=option, student_id=c.student_ids[0],
                        created_at=reads.clock()))
        db.add(QuickAnswer(quick_question_id=quick_id, student_id=c.student_ids[0], text="fun",
                           created_at=reads.clock()))
        await db.commit()
    [act] = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()["live_activity"]
    assert act["poll"]["voted"] is True and act["quick_question"]["answered"] is True
    [other] = (await get(c, c.student_user_ids[1], "student", "/student/me/dashboard")).json()["live_activity"]
    assert other["poll"]["voted"] is False
    # not enrolled: nothing
    assert (await get(c, c.outsider_user_id, "student", "/student/me/dashboard")).json()["live_activity"] is None


async def test_live_activity_is_empty_once_the_class_ends(shino_class):
    c = shino_class
    await _open_poll_and_quick(c.session_id, c.lecturer_user_id)
    await close(c.session_id)
    body = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    assert body["live_activity"] is None


async def test_student_weekly_slot_today_without_session(monkeypatch):
    c = await build_shino_class(open_session=False)
    async with AsyncSessionLocal() as db:
        await db.execute(update(ClassOccurrence).where(ClassOccurrence.id == c.occurrence_id)
                         .values(day_of_week=today_slot_day()))
        await db.commit()
    body = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    [cls] = body["today_classes"]
    assert (cls["start_time"], cls["end_time"]) == ("08:00", "10:00")
    assert cls["session_id"] is None and cls["session_status"] is None
    assert cls["attendance_status"] is None


async def test_needs_confirmation_session_has_no_status_yet(shino_class):
    c = shino_class
    async with AsyncSessionLocal() as db:
        await db.execute(update(AttendanceSession).where(AttendanceSession.id == c.session_id)
                         .values(status="needs_confirmation"))
        await db.commit()
    body = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    [cls] = body["today_classes"]
    assert cls["session_status"] == "needs_confirmation" and cls["attendance_status"] is None


async def test_other_days_session_is_not_today(shino_class, monkeypatch):
    c = shino_class
    later = session_schedule.clock() + timedelta(days=3)
    if DAYS[later.weekday()] == "Mon":      # SH101's weekly slot; pick a day without it
        later += timedelta(days=1)
    monkeypatch.setattr(reads, "clock", lambda: later)
    body = (await get(c, c.student_user_ids[0], "student", "/student/me/dashboard")).json()
    assert body["date"] == later.date().isoformat()
    assert body["today_classes"] == []


# ── lecturer (FR-202) ──────────────────────────────────────────────────────────

async def test_lecturer_dashboard_current_open_session_counts(shino_class):
    c = shino_class
    await record(c.session_id, c.student_ids[0], "present")
    await record(c.session_id, c.student_ids[1], "late")
    await record(c.session_id, c.student_ids[2], "absent")

    r = await get(c, c.lecturer_user_id, "lecturer", "/lecturer/dashboard")
    assert r.status_code == 200
    body = r.json()
    [cls] = body["today_classes"]
    assert cls["occurrence_id"] == c.occurrence_id and cls["session_status"] == "open"
    assert "attendance_status" not in cls
    ov = body["attendance_overview"]
    assert ov["session_id"] == c.session_id and ov["session_status"] == "open"
    assert ov["course_code"] == "SH101"
    assert (ov["enrolled"], ov["present"], ov["late"], ov["excused"], ov["absent"], ov["not_recorded"]) \
        == (4, 1, 1, 0, 1, 1)
    assert ov["rate"] is None
    # S80: no interaction, quizzes or alerts yet
    assert body["participation"] == ({
        "session_id": c.session_id, "course_code": "SH101", "expected": 4, "participants": 0, "questions": 0,
        "poll_answers": 0, "quick_answers": 0, "reactions": 0, "confusion": 0})
    assert body["quizzes"] == {"running": [], "recent": []}
    assert body["at_risk_alerts"] == {"students": 0, "courses": [], "newest": []}


async def test_lecturer_latest_closed_session_counts(shino_class):
    c = shino_class
    await past_closed_session(c, 14, ["absent", "absent", "absent", "absent"])
    await record(c.session_id, c.student_ids[0], "present")
    await record(c.session_id, c.student_ids[1], "late")
    await record(c.session_id, c.student_ids[2], "excused")
    await close(c.session_id)

    ov = (await get(c, c.lecturer_user_id, "lecturer", "/lecturer/dashboard")).json()["attendance_overview"]
    assert ov["session_id"] == c.session_id and ov["session_status"] == "closed"
    assert (ov["enrolled"], ov["present"], ov["late"], ov["excused"], ov["absent"], ov["not_recorded"]) \
        == (4, 1, 1, 1, 1, 0)
    assert ov["rate"] == round(2 / 3 * 100, 1)


async def test_lecturer_overview_prefers_open_over_newer_closed(shino_class):
    c = shino_class
    async with AsyncSessionLocal() as db:   # the open session started a while ago
        await db.execute(update(AttendanceSession).where(AttendanceSession.id == c.session_id).values(
            starts_at=session_schedule.clock() - timedelta(hours=1)))
        await db.commit()
    await past_closed_session(c, 0, ["present"] * 4)
    ov = (await get(c, c.lecturer_user_id, "lecturer", "/lecturer/dashboard")).json()["attendance_overview"]
    assert ov["session_id"] == c.session_id and ov["session_status"] == "open"


async def test_other_lecturer_sees_nothing_of_the_class(shino_class):
    c = shino_class
    await notify(c.lecturer_user_id, "urgent", "for-teacher")
    body = (await get(c, c.other_lecturer_user_id, "lecturer", "/lecturer/dashboard")).json()
    assert all(cls["occurrence_id"] != c.occurrence_id for cls in body["today_classes"])
    assert body["attendance_overview"] is None
    assert body["priority_notifications"] == []


async def test_lecturer_priority_notifications(shino_class):
    c = shino_class
    await notify(c.lecturer_user_id, "urgent", "u1")
    await notify(c.lecturer_user_id, "general", "g1")
    body = (await get(c, c.lecturer_user_id, "lecturer", "/lecturer/dashboard")).json()
    assert [n["title"] for n in body["priority_notifications"]] == ["u1"]
    assert body["unread_count"] == 2


async def test_lecturer_without_sessions_has_no_overview():
    c = await build_shino_class(open_session=False)
    body = (await get(c, c.lecturer_user_id, "lecturer", "/lecturer/dashboard")).json()
    assert body["attendance_overview"] is None


# ── access ─────────────────────────────────────────────────────────────────────

async def test_roles_and_auth(shino_class):
    c = shino_class
    assert (await get(c, c.student_user_ids[0], "student", "/lecturer/dashboard")).status_code == 403
    assert (await get(c, c.lecturer_user_id, "lecturer", "/student/me/dashboard")).status_code == 403
    async with c.client() as anon:
        # no token: HTTPBearer refuses before the role check (401 or 403, as in S11's feed tests)
        assert (await anon.get("/student/me/dashboard")).status_code in (401, 403)
        assert (await anon.get("/lecturer/dashboard")).status_code in (401, 403)


async def _snapshot(user_id: int, announcements: list, deadlines: list) -> None:
    async with AsyncSessionLocal() as db:
        db.add(MoodleSnapshot(user_id=user_id, announcements=announcements, deadlines=deadlines,
                              refreshed_at=datetime(2026, 11, 22, 8, 30)))
        await db.commit()


def _item(i, course_id, code, date, title=None):
    return {"course_id": course_id, "course_code": code, "course_name": code, "id": i,
            "title": title or f"Item {i}", "date": date, "link": f"http://moodle/x?id={i}"}


async def test_student_sees_the_newest_three_announcements_and_upcoming_deadlines(shino_class):
    c = shino_class
    me = c.student_user_ids[0]
    day = lambda n: (reads.clock() + timedelta(days=n)).strftime("%Y-%m-%dT%H:%M:00+08:00")  # noqa: E731
    # the snapshot keeps them newest first / soonest first
    anns = [_item(i, 5 if i % 2 else 6, "SH101" if i % 2 else "SH202", day(-i)) for i in range(1, 6)]
    hour_ago = (reads.clock() - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:00+08:00")
    dls = [_item(9, 5, "SH101", day(-1)), _item(10, 5, "SH101", hour_ago)] + [
        _item(10 + i, 5, "SH101", day(i)) for i in range(1, 7)]
    await _snapshot(me, anns, dls)
    body = (await get(c, me, "student", "/student/me/dashboard")).json()["moodle"]
    assert [a["id"] for a in body["announcements"]] == [1, 2, 3]
    # deadlines already past are gone; at most five, soonest first
    assert [d["id"] for d in body["deadlines"]] == [11, 12, 13, 14, 15]


async def test_new_spectrum_items_are_marked_until_their_notification_is_read(shino_class):
    c = shino_class
    me = c.student_user_ids[0]
    when = (reads.clock() + timedelta(days=2)).strftime("%Y-%m-%dT10:00:00+08:00")
    await _snapshot(me, [_item(7, 5, "SH101", "2026-12-01T09:00:00+08:00")], [_item(8, 5, "SH101", when)])
    async with AsyncSessionLocal() as db:
        notes = [Notification(user_id=me, event=event, priority="general", title="t", message="m", link=None,
                              subject_key=key, created_at=reads.clock())
                 for event, key in (("moodle.announcement", "moodle_announcement:7"),
                                    ("moodle.deadline_added", "moodle_deadline:8"))]
        other = Notification(user_id=c.student_user_ids[1], event="moodle.announcement", priority="general",
                             title="t", message="m", link=None, subject_key="moodle_announcement:7",
                             created_at=reads.clock())
        db.add_all([*notes, other])
        await db.commit()
        ids = [n.id for n in notes]
    body = (await get(c, me, "student", "/student/me/dashboard")).json()["moodle"]
    assert (body["announcements"][0]["new"], body["announcements"][0]["notification_id"]) == (True, ids[0])
    assert (body["deadlines"][0]["new"], body["deadlines"][0]["notification_id"]) == (True, ids[1])

    async with c.client(me, "student") as client:
        assert (await client.post(f"/notifications/{ids[0]}/read")).status_code == 200
    body = (await get(c, me, "student", "/student/me/dashboard")).json()["moodle"]
    assert body["announcements"][0]["new"] is False and body["deadlines"][0]["new"] is True


async def test_lecturer_announcements_show_before_the_snapshot_has_them(shino_class):
    from app.models.announcement import Announcement

    c = shino_class
    me = c.student_user_ids[0]
    now = reads.clock()
    async with AsyncSessionLocal() as db:
        posted = Announcement(occurrence_id=c.occurrence_id, course_id=c.course_id, title="Posted one", message="m",
                              recipient_count=4, moodle_status="posted", moodle_discussion_id=901,
                              created_at=now - timedelta(minutes=30))
        pending = Announcement(occurrence_id=c.occurrence_id, course_id=c.course_id, title="Just sent", message="m",
                               recipient_count=4, moodle_status="pending", created_at=now - timedelta(minutes=1))
        private = Announcement(occurrence_id=c.occurrence_id, course_id=c.course_id, title="Not to Moodle",
                               message="m", recipient_count=4, moodle_status="not_requested", created_at=now)
        other = Announcement(occurrence_id=c.other_occurrence_id, course_id=c.course_id + 1, title="Other course",
                             message="m", recipient_count=0, moodle_status="posted", created_at=now)
        failed = Announcement(occurrence_id=c.occurrence_id, course_id=c.course_id, title="Never reached Moodle",
                              message="m", recipient_count=4, moodle_status="failed", created_at=now)
        db.add_all([posted, pending, private, other, failed])
        await db.flush()
        db.add(Notification(user_id=me, event="announcement.posted", priority="important", title="Just sent",
                            message="m", link=None, subject_key=f"announcement:{pending.id}", created_at=now))
        db.add(Notification(user_id=me, event="announcement.posted", priority="important", title="Posted one",
                            message="m", link=None, subject_key=f"announcement:{posted.id}", created_at=now))
        await db.commit()
        pending_id = pending.id
    # the snapshot already has the posted one (same discussion id): it is listed once
    await _snapshot(me, [_item(901, 55, "SH101", (now - timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M:00+08:00"),
                               title="Posted one")], [])
    body = (await get(c, me, "student", "/student/me/dashboard")).json()["moodle"]
    assert [a["title"] for a in body["announcements"]] == ["Just sent", "Posted one"]
    just = body["announcements"][0]
    assert just["id"] == f"sc{pending_id}" and just["link"] is None and just["course_code"] == "SH101"
    assert just["new"] is True and just["notification_id"] is not None
    # the snapshot's copy of a SmartClass post is new while its announcement.posted notification is unread
    assert body["announcements"][1]["new"] is True and body["announcements"][1]["notification_id"] is not None
    # a student of another course sees none of them
    assert (await get(c, c.outsider_user_id, "student", "/student/me/dashboard")).json()["moodle"]["announcements"] == []


async def test_lecturer_dashboard_participation_quizzes_and_at_risk(shino_class):
    from app.models.analytics import Alert
    from app.models.interaction import InteractionEvent
    from app.models.quiz import Game, Quiz, QuizAnswer, QuizAttempt, QuizQuestion

    c = shino_class
    now = reads.clock()
    async with AsyncSessionLocal() as db:
        db.add_all([InteractionEvent(attendance_session_id=c.session_id, student_id=sid, type="poll_voted", ref_id=1,
                                     created_at=now) for sid in c.student_ids[:3]])

        def quiz(title, kind="graded", status="published", opens=None, closes=60 * 24):
            opens = min(-60, closes - 60) if opens is None else opens
            return Quiz(course_id=c.course_id, title=title, type=kind, status=status,
                        timer_mode="question" if kind == "game" else "quiz", timer_seconds=30 if kind == "game" else 600,
                        opens_at=now + timedelta(minutes=opens) if kind == "graded" else None,
                        closes_at=now + timedelta(minutes=closes) if kind == "graded" else None,
                        published_at=now - timedelta(days=1), created_at=now - timedelta(days=2), updated_at=now)
        open_q, upcoming, done, old, game = (quiz("Open one"), quiz("Later", opens=60), quiz("Done", closes=-60),
                                             quiz("Long ago", closes=-60 * 24 * 30), quiz("Game", kind="game"))
        db.add_all([open_q, upcoming, done, old, game])
        await db.flush()
        q1 = QuizQuestion(quiz_id=done.id, position=0, type="mcq", text="q", options=["a", "b"], answer=0,
                          origin="extended", approved=True, created_at=now, updated_at=now)
        q2 = QuizQuestion(quiz_id=done.id, position=1, type="mcq", text="q2", options=["a", "b"], answer=0,
                          origin="extended", approved=True, created_at=now, updated_at=now)
        db.add_all([q1, q2, Game(quiz_id=game.id, phase="question", position=0, layout=[{"question_id": 1}],
                                 question_ends_at=now + timedelta(seconds=20), started_at=now, updated_at=now)])
        await db.flush()
        for sid, right in ((c.student_ids[0], 2), (c.student_ids[1], 1)):
            for qid_quiz in (open_q.id, done.id):
                att = QuizAttempt(quiz_id=qid_quiz, student_id=sid, status="submitted", started_at=now, submitted_at=now)
                db.add(att)
                await db.flush()
                if qid_quiz == done.id:
                    db.add_all([QuizAnswer(attempt_id=att.id, question_id=q.id, option_index=0, correct=i < right,
                                           score=1 if i < right else 0, answered_at=now)
                                for i, q in enumerate((q1, q2))])
        db.add_all([Alert(course_id=c.course_id, student_id=c.student_ids[2], rule=r, state="active", value=1,
                          threshold=1, detail="d", raised_at=now - timedelta(hours=h), last_seen_at=now)
                    for r, h in (("attendance_rate", 2), ("consecutive_absences", 1))])
        await db.commit()

    body = (await get(c, c.lecturer_user_id, "lecturer", "/lecturer/dashboard")).json()
    p = body["participation"]
    assert (p["session_id"], p["participants"], p["poll_answers"], p["expected"]) == (c.session_id, 3, 3, 4)
    q = body["quizzes"]
    assert [(r["title"], r["state"]) for r in q["running"]] == [("Game", "live"), ("Open one", "open")]
    assert q["running"][1]["submitted"] == 2 and q["running"][1]["expected"] == 4
    assert [(r["title"], r["takers"], r["average"]) for r in q["recent"]] == [("Done", 2, 75.0)]
    risk = body["at_risk_alerts"]
    assert risk["students"] == 1 and risk["courses"] == [{"course_id": c.course_id, "course_code": "SH101", "students": 1}]
    assert [n["rule_label"] for n in risk["newest"]] == ["Consecutive absences", "Low attendance"]
    # another lecturer sees none of it
    other = (await get(c, c.other_lecturer_user_id, "lecturer", "/lecturer/dashboard")).json()
    assert other["quizzes"] == {"running": [], "recent": []} and other["at_risk_alerts"]["students"] == 0


# ── a course's SPeCTRUM page ──────────────────────────────────────────────────

MOODLE_CONTENTS = [
    {"id": 1, "section": 0, "name": "", "visible": 1, "summary": "",
     "modules": [{"id": 10, "name": "Announcements", "modname": "forum", "visible": 1,
                  "url": "http://moodle.test/mod/forum/view.php?id=10"}]},
    {"id": 2, "section": 1, "name": "Week 1", "visible": 1,
     "summary": "<p>Read <b>chapter 1</b>&nbsp;first.</p><ul><li>Slides</li><li>Lab</li></ul>",
     "modules": [
         {"id": 20, "name": "Week 1 slides", "modname": "resource", "visible": 1,
          "url": "http://moodle.test/mod/resource/view.php?id=20",
          "contents": [{"type": "file", "filename": "w1.pdf", "mimetype": "application/pdf", "filesize": 4,
                        "fileurl": "http://moodle.test/webservice/pluginfile.php/1/w1.pdf"}]},
         {"id": 21, "name": "Hidden draft", "modname": "resource", "visible": 0,
          "contents": [{"type": "file", "filename": "d.pdf",
                        "fileurl": "http://moodle.test/webservice/pluginfile.php/1/d.pdf"}]},
         {"id": 22, "name": "Stealth", "modname": "page", "visible": 1, "visibleoncoursepage": 0},
         {"id": 24, "name": "Restricted quiz", "modname": "resource", "visible": 1, "uservisible": True,
          "availability": '{"op":"&","c":[{"type":"date","d":">=","t":1999999999}]}',
          "contents": [{"type": "file", "filename": "r.pdf",
                        "fileurl": "http://moodle.test/webservice/pluginfile.php/1/r.pdf"}]},
         {"id": 25, "name": "Elsewhere", "modname": "resource", "visible": 1,
          "contents": [{"type": "file", "filename": "e.html", "mimetype": "text/html",
                        "fileurl": "http://evil.test/pluginfile.php/1/e.html"}]},
         {"id": 26, "name": "Web page", "modname": "resource", "visible": 1,
          "contents": [{"type": "file", "filename": "p.html", "mimetype": "text/html",
                        "fileurl": "http://moodle.test/webservice/pluginfile.php/1/p.html"}]},
         {"id": 23, "name": "Assignment 1", "modname": "assign", "visible": 1,
          "description": "<p>Due Friday</p>", "url": "http://moodle.test/mod/assign/view.php?id=23"},
     ]},
    {"id": 3, "section": 2, "name": "Week 2", "visible": 0, "summary": "hidden",
     "modules": [{"id": 30, "name": "Secret", "modname": "page", "visible": 1}]},
    {"id": 4, "section": 3, "name": "Empty", "visible": 1, "summary": "", "modules": []},
]


@pytest.fixture
def moodle_service(monkeypatch):
    import respx
    from httpx import Response
    from urllib.parse import parse_qs

    from app.core.config import settings

    monkeypatch.setattr(settings, "MOODLE_URL", "http://moodle.test")
    monkeypatch.setattr(settings, "MOODLE_PUBLIC_URL", "https://spectrum.example")
    monkeypatch.setattr(settings, "MOODLE_TOKEN", "service-token")
    calls = []

    def ws(request):
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        calls.append(form)
        if form["wsfunction"] == "core_course_get_courses_by_field":
            return Response(200, json={"courses": [{"id": 55}]} if form["value"] == "SH101" else {"courses": []})
        if form["wsfunction"] == "core_course_get_contents":
            assert form["courseid"] == "55"
            return Response(200, json=MOODLE_CONTENTS)
        raise AssertionError(form["wsfunction"])

    with respx.mock(assert_all_called=False) as mock:
        mock.post("http://moodle.test/webservice/rest/server.php").mock(side_effect=ws)
        mock.get("http://moodle.test/webservice/pluginfile.php/1/p.html").mock(
            return_value=Response(200, content=b"<script>", headers={"content-type": "text/html"}))
        mock.get("http://moodle.test/webservice/pluginfile.php/1/w1.pdf").mock(
            return_value=Response(200, content=b"%PDF", headers={"content-type": "application/pdf"}))
        yield mock, calls


async def test_course_page_shows_only_what_students_see(shino_class, moodle_service):
    c = shino_class
    resp = await get(c, c.student_user_ids[0], "student", f"/student/me/courses/{c.course_id}/moodle")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["course_code"] == "SH101"
    assert body["moodle_url"] == "https://spectrum.example/course/view.php?id=55"
    assert [(s["name"], [m["id"] for m in s["modules"]]) for s in body["sections"]] == [
        ("General", [10]), ("Week 1", [20, 25, 26, 23])]
    week = body["sections"][1]
    assert week["summary"] == "Read chapter 1 first.\n• Slides\n• Lab"
    slides, _, _, assign = week["modules"]
    assert slides["file"] == {"name": "w1.pdf", "mimetype": "application/pdf", "size": 4}
    assert slides["url"] == "https://spectrum.example/mod/resource/view.php?id=20"
    assert assign["file"] is None and assign["description"] == "Due Friday"
    assert "service-token" not in resp.text


async def test_course_page_file_streams_through_the_backend(shino_class, moodle_service):
    c = shino_class
    path = f"/student/me/courses/{c.course_id}/moodle/files"
    resp = await get(c, c.student_user_ids[0], "student", f"{path}/20")
    assert resp.status_code == 200 and resp.content == b"%PDF"
    assert resp.headers["content-type"] == "application/pdf"
    assert resp.headers["x-content-type-options"] == "nosniff"
    page = await get(c, c.student_user_ids[0], "student", f"{path}/26")
    assert page.status_code == 200 and page.headers["content-type"] == "application/octet-stream"
    assert page.headers["content-disposition"].startswith("attachment")
    # restricted, another host, hidden, not a file, other section, unknown
    for hidden in (24, 25, 21, 22, 23, 30, 999):
        assert (await get(c, c.student_user_ids[0], "student", f"{path}/{hidden}")).status_code == 404


async def test_course_page_only_for_enrolled_students(shino_class, moodle_service):
    c = shino_class
    mock, calls = moodle_service
    page = f"/student/me/courses/{c.course_id}/moodle"
    assert (await get(c, c.outsider_user_id, "student", page)).status_code == 403
    assert (await get(c, c.outsider_user_id, "student", f"{page}/files/20")).status_code == 403
    assert (await get(c, c.lecturer_user_id, "lecturer", page)).status_code == 403
    assert calls == []


async def test_course_page_errors(shino_class, moodle_service):
    from httpx import Response

    c = shino_class
    mock, _ = moodle_service
    async with AsyncSessionLocal() as db:
        await db.execute(update(Course).where(Course.id == c.course_id).values(code="SH101X"))
        await db.commit()
    page = f"/student/me/courses/{c.course_id}/moodle"
    assert (await get(c, c.student_user_ids[0], "student", page)).status_code == 404
    mock.post("http://moodle.test/webservice/rest/server.php").mock(return_value=Response(500))
    resp = await get(c, c.student_user_ids[0], "student", page)
    assert resp.status_code == 502 and "service-token" not in resp.text
