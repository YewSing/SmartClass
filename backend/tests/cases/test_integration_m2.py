"""Integration tests of Module 2 through the API: dashboards, Moodle data, notifications, announcements."""
from datetime import datetime, timedelta
from urllib.parse import quote

import pytest
import respx

from app.core.config import settings
from app.core.database import AsyncSessionLocal, run_after_commit
from app.core.timezone import now_myt
from app.services import attendance_service, notify
from app.services.dashboard import reads
from app.services.notifications import announcements, hooks, mailer, push, reminders, retention, store
from tests.cases.steps import as_user, lecturer, notifications, student
from tests.cases.support.announcements import clock, moodle  # noqa: F401 (fixtures)
from tests.cases.support.dashboard import moodle_service, record  # noqa: F401 (moodle_service: fixture)
from tests.cases.support.dashboard import notify as add_notification
from tests.cases.support.moodle_snapshot import _clock as moodle_clock  # noqa: F401 (fixture)
from tests.cases.support.moodle_snapshot import _login as moodle_login
from tests.cases.support.moodle_snapshot import mock_moodle
from tests.cases.support.notifications_email import smtp_on  # noqa: F401 (fixture)
from tests.cases.support.notifications_live import connected, ws
from tests.cases.support.quiz_attempts import quiz_with
from tests.cases.support.quiz_publish import act, published
from tests.cases.support.quiz_publish import clock as quiz_clock  # noqa: F401 (fixture)
from tests.cases.support.quiz_results import release, take
from tests.cases.support.reminders import NOW as REMINDER_TIME
from tests.cases.support.reminders import _quiz as quiz_closing_in
from tests.cases.support.session_schedule import (at, fixed_clock, records_for, rows_for,  # noqa: F401 (fixed_clock: fixture)
                                         run_tick, schedule_url)

pytestmark = pytest.mark.db

HOME = "/student/me/dashboard"
PHONE = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]"
POLL = {"question": "Which topic next?", "options": ["Trees", "Graphs"]}


@pytest.fixture
def announcement_moodle(moodle):     # noqa: F811
    """A fake Moodle that receives announcements."""
    return moodle


async def register_phone(c, n=1):
    await student(c, n, "POST", "/me/push-tokens", 201, json={"token": PHONE, "platform": "android"})


async def start_poll(c):
    url = f"/lecturer/interaction/{c.session_id}/polls"
    poll = await lecturer(c, "POST", url, 201, json=POLL)
    await lecturer(c, "POST", f"{url}/{poll['id']}/start")
    await push.drain()
    return poll


async def submit_quiz(c, n):
    quiz = await quiz_with(c, mcq=1)
    await take(c, quiz, 2, i=n - 1)
    return quiz


async def test_itc_02_01_student_dashboard_shows_class_and_status(test_class):
    c = test_class
    await record(c.session_id, c.student_ids[0], "late")
    [today] = (await student(c, 1, "GET", HOME))["today_classes"]
    assert today["course_code"] == "SH101"
    assert today["attendance_status"] == "late"


async def test_itc_02_02_open_poll_is_listed_on_the_dashboard(test_class):
    c = test_class
    poll = await start_poll(c)
    [activity] = (await student(c, 1, "GET", HOME))["live_activity"]
    assert activity["poll"]["id"] == poll["id"]
    await lecturer(c, "POST", f"/lecturer/interaction/{c.session_id}/polls/{poll['id']}/close")
    assert not (await student(c, 1, "GET", HOME))["live_activity"]


async def test_itc_02_03_lecturer_dashboard_shows_the_class_overview(test_class):
    c = test_class
    await record(c.session_id, c.student_ids[0], "present")
    await record(c.session_id, c.student_ids[1], "late")
    home = await lecturer(c, "GET", "/lecturer/dashboard")
    assert home["today_classes"][0]["course_code"] == "SH101"
    attendance = home["attendance_overview"]
    assert (attendance["enrolled"], attendance["present"], attendance["late"]) == (4, 1, 1)
    assert {"participation", "quizzes", "at_risk_alerts"} <= set(home)


@respx.mock
async def test_itc_02_04_moodle_deadlines_are_shown(client, moodle_clock, monkeypatch):     # noqa: F811
    monkeypatch.setattr(reads, "clock", lambda: datetime(2026, 11, 22, 10, 0))
    mock_moodle()
    token = (await moodle_login(client)).json()["access_token"]
    home = (await client.get(HOME, headers={"Authorization": f"Bearer {token}"})).json()
    assert [d["title"] for d in home["moodle"]["deadlines"]] == ["Project proposal is due", "Assignment 2 is due"]
    assert "Lab 3 released" in [a["title"] for a in home["moodle"]["announcements"]]


@respx.mock
async def test_itc_02_05_last_moodle_data_is_kept_when_moodle_is_down(client, moodle_clock, monkeypatch):     # noqa: F811
    monkeypatch.setattr(reads, "clock", lambda: datetime(2026, 11, 22, 10, 0))
    mock_moodle()
    signed_in = {"Authorization": f"Bearer {(await moodle_login(client)).json()['access_token']}"}
    before = (await client.get(HOME, headers=signed_in)).json()["moodle"]
    respx.reset()
    mock_moodle(fail="core_calendar_get_calendar_events")
    assert (await moodle_login(client)).status_code == 200
    after = (await client.get(HOME, headers=signed_in)).json()["moodle"]
    assert after["deadlines"] == before["deadlines"] != []
    assert after["announcements"] == before["announcements"] != []
    assert after["refreshed_at"] == before["refreshed_at"]


async def test_itc_02_06_student_can_open_the_moodle_page_of_a_course(test_class, moodle_service):     # noqa: F811
    c = test_class
    page = await student(c, 1, "GET", f"/student/me/courses/{c.course_id}/moodle")
    assert [section["name"] for section in page["sections"]] == ["General", "Week 1"]
    file = await as_user(c, c.student_user_ids[0], "student", "GET", f"/student/me/courses/{c.course_id}/moodle/files/20")
    assert file.headers["content-type"] == "application/pdf"


async def test_itc_02_07_hidden_moodle_items_are_not_shown(test_class, moodle_service):     # noqa: F811
    c = test_class
    page = await student(c, 1, "GET", f"/student/me/courses/{c.course_id}/moodle")
    shown = [item["id"] for section in page["sections"] for item in section["modules"]]
    hidden_item = 21
    assert 20 in shown
    assert hidden_item not in shown
    await student(c, 1, "GET", f"/student/me/courses/{c.course_id}/moodle/files/{hidden_item}", 404)


async def test_itc_02_08_important_notifications_are_on_top(test_class):
    c = test_class
    for priority in ("important", "urgent", "general"):
        await add_notification(c.student_user_ids[0], priority, f"{priority} one")
    shown = (await student(c, 1, "GET", HOME))["priority_notifications"]
    assert [n["title"] for n in shown] == ["urgent one", "important one"]


async def test_itc_02_09_notification_links_to_its_page_and_is_marked_read(test_class):
    c = test_class
    quiz = await published(c)
    feed = await student(c, 1, "GET", "/notifications")
    [notification] = feed["items"]
    assert feed["unread_count"] == 1
    assert notification["link"] == f"/quizzes/{quiz['id']}"
    reply = await student(c, 1, "POST", f"/notifications/{notification['id']}/read")
    assert reply["notification"]["read"] is True
    assert reply["unread_count"] == 0


async def test_itc_02_10_mark_all_as_read(test_class):
    c = test_class
    for n in range(3):
        await add_notification(c.student_user_ids[0], "general", f"Notification {n}")
    assert (await student(c, 1, "GET", "/notifications"))["unread_count"] == 3
    await student(c, 1, "POST", "/notifications/read-all")
    assert (await student(c, 1, "GET", "/notifications"))["unread_count"] == 0


async def test_itc_02_11_new_notification_is_sent_live(test_class):
    c = test_class
    async with ws(c.student_user_ids[0], "student") as phone:
        assert await connected(phone) == 0
        await published(c)
        message = await phone.recv()
    assert message["type"] == "notification"
    assert message["notification"]["event"] == "quiz.published"
    assert message["unread_count"] == 1


async def test_itc_02_12_only_urgent_and_important_are_pushed(test_class, fake_expo_push):
    c = test_class
    await register_phone(c)
    me = [c.student_user_ids[0]]
    await notify.emit("quiz.deadline_reminder", me, {"quiz_id": 1, "quiz_title": "Urgent quiz", "reminder": "1h"})
    await notify.emit("quiz.published", me, {"quiz_id": 2, "quiz_title": "Important quiz"})
    await notify.emit("poll.started", me, {"poll_id": 3, "attendance_session_id": c.session_id})
    await push.drain()
    assert sorted(m["data"]["priority"] for m in fake_expo_push.messages) == ["important", "urgent"]
    assert (await student(c, 1, "GET", "/notifications"))["unread_count"] == 3


async def test_itc_02_13_results_are_sent_without_marks(test_class, quiz_clock, smtp_on,     # noqa: F811
                                                       fake_expo_push):
    c = test_class
    await register_phone(c)
    quiz = await submit_quiz(c, 1)
    await act(c, quiz["id"], "close")
    await mailer.drain()
    await push.drain()
    smtp_on.sent.clear()
    fake_expo_push.messages.clear()
    await release(c, quiz)
    await mailer.drain()
    await push.drain()
    mail = next(m for m in smtp_on.sent if m.recipients == ["test.student1@siswa.um.edu.my"])
    assert "Quiz results released" in mail.subject
    text = mail.message.get_content()
    assert "100" not in text and "%" not in text
    [message] = fake_expo_push.messages
    assert "Quiz results released" in message["title"]
    shown = message["title"] + message["body"]
    assert "100" not in shown and "%" not in shown


async def test_itc_02_14_push_carries_the_link_to_its_page(test_class, fake_expo_push):
    c = test_class
    await register_phone(c)
    quiz = await published(c)
    await push.drain()
    [message] = fake_expo_push.messages
    assert message["to"] == PHONE
    assert message["data"]["link"] == f"/quizzes/{quiz['id']}"


async def test_itc_02_15_general_push_can_be_turned_on_and_off(test_class, fake_expo_push):
    c = test_class
    await register_phone(c)
    for setting, pushes in ((False, 0), (True, 1), (False, 1)):
        await student(c, 1, "PUT", "/me/notification-preferences", json={"push": {"general": setting}})
        await start_poll(c)
        assert len(fake_expo_push.messages) == pushes


async def test_itc_02_16_no_push_after_logout(test_class, fake_expo_push):
    c = test_class
    await register_phone(c)
    await student(c, 1, "DELETE", f"/me/push-tokens/{quote(PHONE)}", 204)
    await published(c)
    await push.drain()
    assert fake_expo_push.messages == []


async def test_itc_02_17_reminder_goes_to_students_who_have_not_submitted(test_class, quiz_clock, monkeypatch):     # noqa: F811
    c = test_class
    monkeypatch.setattr(settings, "REMINDER_HOURS", "24,1")
    quiz_clock.now = REMINDER_TIME
    quiz_id = await quiz_closing_in(c, "Week 3", timedelta(minutes=40))
    await student(c, 1, "POST", f"/student/me/quizzes/{quiz_id}/attempt", 201)
    await student(c, 1, "POST", f"/student/me/quizzes/{quiz_id}/attempt/submit")
    await reminders.run_once(REMINDER_TIME)
    reminded = [n.user_id for n in await notifications("quiz.deadline_reminder")]
    assert reminded == sorted(c.student_user_ids[1:])


async def test_itc_02_18_same_notification_is_not_sent_twice(test_class):
    c = test_class
    quiz = await published(c)
    await act(c, quiz["id"], "unpublish")
    await act(c, quiz["id"], "publish")
    assert [n.user_id for n in await notifications("quiz.published")] == sorted(c.student_user_ids)


async def test_itc_02_19_announcement_reaches_students_and_moodle(test_class, announcement_moodle):
    c = test_class
    await lecturer(c, "POST", f"/lecturer/classes/{c.occurrence_id}/announcements", 201,
                   json={"title": "Room change", "message": "We meet in DK2.", "post_to_moodle": True})
    await announcements.drain()
    assert [n.user_id for n in await notifications("announcement.posted")] == sorted(c.student_user_ids)
    [post] = announcement_moodle.added()
    assert post["subject"] == "Room change"


async def test_itc_02_20_lecturer_is_told_when_moodle_refuses_the_post(test_class, announcement_moodle, clock,     # noqa: F811
                                                                       monkeypatch):
    c = test_class
    monkeypatch.setattr(settings, "ANNOUNCEMENT_MOODLE_MAX_ATTEMPTS", 3)
    announcement_moodle.fail_next = 99
    await lecturer(c, "POST", f"/lecturer/classes/{c.occurrence_id}/announcements", 201,
                   json={"title": "Room change", "message": "We meet in DK2.", "post_to_moodle": True})
    await announcements.drain()
    for _ in range(3):
        clock.now += timedelta(hours=1)
        await announcements.run_due()
    assert len(await notifications("announcement.posted")) == 4
    assert [n.user_id for n in await notifications("announcement.failed")] == [c.lecturer_user_id]


async def test_itc_02_21_failed_push_and_email_do_not_lose_the_notification(test_class, fake_expo_push, smtp_on):     # noqa: F811
    c = test_class
    await register_phone(c)
    fake_expo_push.fail_network = True
    smtp_on.fail_next = 1000
    quiz = await published(c)
    await push.drain()
    await mailer.drain()
    assert quiz["status"] == "published"
    assert smtp_on.sent == []
    [notification] = (await student(c, 1, "GET", "/notifications"))["items"]
    assert notification["event"] == "quiz.published"


async def test_itc_02_22_user_can_send_a_test_notification(test_class):
    c = test_class
    assert await student(c, 1, "POST", "/notifications/test") == {"sent": True}
    assert await student(c, 1, "POST", "/notifications/test") == {"sent": False}
    assert (await student(c, 1, "GET", "/notifications"))["unread_count"] == 1


async def test_itc_02_23_old_notifications_are_deleted(test_class, monkeypatch):
    c = test_class
    today = datetime(2026, 12, 17, 3, 0)
    monkeypatch.setattr(settings, "NOTIFICATION_RETENTION_DAYS", 90)
    for days_ago in (91, 10):
        monkeypatch.setattr(store, "clock", lambda d=days_ago: today - timedelta(days=d))
        await notify.emit("quiz.published", [c.student_user_ids[0]], {"quiz_id": days_ago, "quiz_title": f"{days_ago} days"})
    monkeypatch.setattr(retention, "clock", lambda: today)
    await retention.purge()
    [kept] = (await student(c, 1, "GET", "/notifications"))["items"]
    assert kept["title"] == "New quiz: 10 days"


async def test_itc_02_24_attendance_and_face_enrolment_events_notify_the_right_user(test_class):
    c = test_class
    async with AsyncSessionLocal() as db:      # the camera recognises student 1
        seen, _ = await attendance_service.mark_present(c.session_id, c.student_ids[0], db, now=now_myt())
        await attendance_service.broadcast_attendance_update(c.session_id, seen, "Test Student 1", "SH000001", db)
        await db.commit()
        await run_after_commit(db)
    await student(c, 2, "POST", f"/student/me/sessions/{c.session_id}/flag", 201)      # "I'm here" from student 2
    async with AsyncSessionLocal() as db:      # the face enrolment of student 3 is approved
        hooks.face_enrolment_decided(db, c.student_user_ids[2], 1, approved=True)
        await db.commit()
        await run_after_commit(db)
    assert [n.user_id for n in await notifications("attendance.recorded")] == [c.student_user_ids[0]]
    assert [n.user_id for n in await notifications("attendance.flagged")] == [c.lecturer_user_id]
    assert [n.user_id for n in await notifications("face_enrolment.result")] == [c.student_user_ids[2]]



# ── Class session lifecycle (FR-219 to FR-221) ──────────────────────────────
# The `classroom` class is Mondays 08:00 to 10:00 with 3 students.

async def open_scheduled(classroom, db_session):
    await run_tick(at(7, 50))
    [row] = await rows_for(db_session, classroom["occurrence_id"])
    return row


async def test_itc_02_25_session_opens_10_minutes_before_class(lecturer_client, classroom, db_session):
    await run_tick(at(7, 49))
    assert await rows_for(db_session, classroom["occurrence_id"]) == []
    row = await open_scheduled(classroom, db_session)
    assert (row.status, row.starts_at, row.ends_at) == ("open", at(8, 0), at(10, 0))


async def test_itc_02_26_session_closes_at_the_scheduled_end(lecturer_client, classroom, db_session):
    row = await open_scheduled(classroom, db_session)
    await record(row.id, classroom["student_ids"][0], "present")
    await run_tick(at(10, 0))
    [row] = await rows_for(db_session, classroom["occurrence_id"])
    assert row.status == "closed"
    assert sorted(r.status for r in await records_for(db_session, row.id)) == ["absent", "absent", "present"]


async def test_itc_02_27_lecturer_sets_the_weekly_schedule(lecturer_client, classroom, db_session):
    body = {"day_of_week": "Wed", "start_time": "14:00", "end_time": "16:00", "room": "DK3"}
    assert (await lecturer_client.put(schedule_url(classroom["occurrence_id"]), json=body)).status_code == 200
    classes = (await lecturer_client.get("/classes?full=true")).json()
    occ = next(o for o in classes if o["id"] == classroom["occurrence_id"])
    assert {k: occ[k] for k in body} == body


async def test_itc_02_28_lecturer_starts_a_class_now(lecturer_client, classroom, fixed_clock):  # noqa: F811
    fixed_clock(at(6, 0))
    reply = await lecturer_client.post("/lecturer/sessions", json={"occurrence_id": classroom["occurrence_id"]})
    assert reply.status_code == 201
    assert (reply.json()["status"], datetime.fromisoformat(reply.json()["starts_at"])) == ("open", at(6, 0))


async def test_itc_02_29_lecturer_ends_a_class_early(lecturer_client, classroom, db_session, fixed_clock):  # noqa: F811
    row = await open_scheduled(classroom, db_session)
    fixed_clock(at(8, 40))
    reply = await lecturer_client.put(f"/lecturer/sessions/{row.id}/close")
    assert reply.status_code == 200
    assert (reply.json()["status"], reply.json()["absent"]) == ("closed", 3)


async def test_itc_02_30_failed_email_is_retried(test_class, smtp_on):     # noqa: F811
    c = test_class
    smtp_on.fail_next = 2
    await notify.emit("quiz.published", [c.student_user_ids[0]], {"quiz_id": 1, "quiz_title": "Week 3"})
    await mailer.drain()
    assert smtp_on.attempts == 3      # 2 failures, then sent
    [mail] = smtp_on.sent
    assert "Week 3" in mail.subject
