"""Unit tests of Module 2 (Dashboard and Notifications)."""
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.core.config import settings
from app.schemas.announcement import AnnouncementIn
from app.schemas.class_ import WeeklyScheduleRequest
from app.schemas.notification import NotificationPrefsIn
from app.schemas.session import ExtendRequest
from app.services import session_schedule
from app.services.dashboard import lecturer_extras, moodle_course, moodle_snapshot, reads
from app.services.notifications import feed, live, mailer, push, registry, reminders, retention

QUIZ = {"quiz_id": 7, "quiz_title": "Week 3 quiz", "course_code": "WIA1001"}
MONDAY = date(2026, 12, 21)
TOKEN = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]"


def _class(occurrence_id, day, start, end, room="DK1"):
    """A weekly class as the dashboard reads it, without a database."""
    return SimpleNamespace(
        id=occurrence_id, course_id=occurrence_id, type="LECTURE", label=None, room=room,
        course=SimpleNamespace(code=f"WIA100{occurrence_id}", name="Programming"),
        has_schedule=True, day_of_week=day, start_time=start, end_time=end)



def test_utc_02_01_only_todays_classes_are_shown():
    classes = [_class(1, "Mon", "09:00", "11:00"), _class(2, "Tue", "09:00", "11:00")]
    shown = reads._today_classes(classes, {}, MONDAY)
    assert [c["occurrence_id"] for c in shown] == [1]


def test_utc_02_02_student_sees_own_courses_only():
    data = {"announcements": [{"id": 1, "course_id": 5}, {"id": 2, "course_id": 6}], "deadlines": []}
    mine = moodle_snapshot._for_student(data, {5}, set(), None)
    assert [a["id"] for a in mine["announcements"]] == [1]


def test_utc_02_03_announcement_needs_a_title_and_a_message():
    with pytest.raises(ValidationError):
        AnnouncementIn(title=" ", message="Bring your laptop")
    with pytest.raises(ValidationError):
        AnnouncementIn(title="Room change", message=" ")


def test_utc_02_04_notification_shows_title_and_link():
    notification = registry.build("quiz.published", QUIZ)
    assert notification.title == "New quiz: Week 3 quiz"
    assert notification.link == "/quizzes/7"


def test_utc_02_05_priority_comes_from_the_event_type():
    notification = registry.build("quiz.published", {**QUIZ, "priority": "general"})
    assert notification.priority == "important"


def test_utc_02_06_repeated_event_is_recognised():
    first = registry.build("quiz.published", QUIZ).subject_key
    again = registry.build("quiz.published", QUIZ).subject_key
    other = registry.build("quiz.published", {**QUIZ, "quiz_id": 8}).subject_key
    assert first == again
    assert first != other


def test_utc_02_07_read_status_is_shown():
    values = dict(id=1, event="quiz.published", priority="important", title="New quiz",
                  message="A quiz was published.", link=None, created_at=datetime(2026, 12, 21, 9, 0))
    assert feed.out(SimpleNamespace(**values, read_at=None)).read is False
    assert feed.out(SimpleNamespace(**values, read_at=datetime(2026, 12, 21, 10, 0))).read is True


def test_utc_02_08_correct_reminder_is_chosen():
    assert reminders.due_reminder(timedelta(hours=20), [24, 1]) == 24
    assert reminders.due_reminder(timedelta(minutes=40), [24, 1]) == 1


def test_utc_02_09_email_link_opens_the_correct_app(monkeypatch):
    monkeypatch.setattr(settings, "EMAIL_LINK_BASE_URL", "http://server:8000")
    assert mailer.open_url("/quizzes/7", "student") == "http://server:8000/open/student?to=/quizzes/7"
    assert mailer.open_url("/home", "lecturer") == "http://server:8000/open/lecturer?to=/home"


def test_utc_02_10_urgent_and_important_cannot_be_turned_off():
    with pytest.raises(ValidationError):
        NotificationPrefsIn(push={"urgent": False})
    with pytest.raises(ValidationError):
        NotificationPrefsIn(email={"important": False})


def test_utc_02_11_only_a_valid_phone_token_is_accepted():
    assert push.valid_token("ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]") is True
    assert push.valid_token("abc123") is False


def test_utc_02_12_class_shows_time_and_room():
    shown = reads._today_classes([_class(1, "Mon", "09:00", "11:00")], {}, MONDAY)[0]
    assert (shown["course_code"], shown["start_time"], shown["end_time"], shown["room"]) == (
        "WIA1001", "09:00", "11:00", "DK1")


def test_utc_02_13_course_file_shows_name_and_size():
    sections = [{"id": 1, "section": 1, "modules": [
        {"id": 10, "name": "Slides", "modname": "resource", "contents": [
            {"type": "file", "filename": "week1.pdf", "filesize": 2048, "fileurl": "http://moodle/f"}]}]}]
    file = moodle_course.shape(sections)[0]["modules"][0]["file"]
    assert (file["name"], file["size"]) == ("week1.pdf", 2048)


async def test_utc_02_14_lecturer_dashboard_counts_at_risk_students():
    alert = dict(rule="low_attendance", raised_at=datetime(2026, 12, 21, 9, 0))
    rows = [(SimpleNamespace(id=1, course_id=5, student_id=100, **alert), "WIA1001", "Ali"),
            (SimpleNamespace(id=2, course_id=5, student_id=101, **alert), "WIA1001", "Mei")]

    class Database:
        async def execute(self, statement):
            return SimpleNamespace(all=lambda: rows)

    result = await lecturer_extras.at_risk(Database(), lecturer_id=1)
    assert result["students"] == 2
    assert result["courses"][0]["students"] == 2


def test_utc_02_15_events_from_other_modules_create_notifications():
    events = ("attendance.recorded", "face_enrolment.result", "quiz.published", "poll.started",
              "confusion.spike", "at_risk.alert", "announcement.posted", "moodle.deadline_reminder")
    for event in events:
        assert registry.build(event, {}) is not None, event


async def test_utc_02_16_only_recent_important_notifications_are_on_top(monkeypatch):
    now = datetime(2026, 12, 21, 12, 0)
    notes = [SimpleNamespace(id=i, created_at=now - timedelta(days=age), priority="important")
             for i, age in ((1, 30), (2, 2), (3, 1))]

    async def pinned(db, user_id):
        return notes

    async def unread_count(db, user_id):
        return 3

    monkeypatch.setattr(settings, "DASHBOARD_ATTENTION_DAYS", 7)
    monkeypatch.setattr(reads, "clock", lambda: now)
    monkeypatch.setattr(reads.feed, "pinned", pinned)
    monkeypatch.setattr(reads.feed, "unread_count", unread_count)
    monkeypatch.setattr(reads.feed, "out", lambda n: n.id)
    result = await reads._notifications(None, user_id=1)
    assert result["priority_notifications"] == [3, 2]


async def test_utc_02_17_push_is_for_urgent_and_important_on_android(monkeypatch):
    statements = []

    class Database:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *error):
            return False

        async def execute(self, statement):
            statements.append(statement)
            return SimpleNamespace(all=lambda: [])

    monkeypatch.setattr(settings, "PUSH_PLATFORMS", "android")
    monkeypatch.setattr(push, "AsyncSessionLocal", Database)
    await push._messages([1])
    query = str(statements[0].compile(compile_kwargs={"literal_binds": True}))
    assert "'urgent', 'important'" in query
    assert "'android'" in query


async def test_utc_02_18_new_notification_reaches_only_its_owner():
    received = {1: [], 2: []}

    class Socket:
        def __init__(self, user_id):
            self.user_id = user_id

        async def send_json(self, message):
            received[self.user_id].append(message)

    hub = live.NotificationHub()
    hub.add(1, Socket(1))
    hub.add(2, Socket(2))
    await hub.send(1, {"type": "notification"})
    assert received == {1: [{"type": "notification"}], 2: []}


async def test_utc_02_19_old_notifications_are_deleted(monkeypatch):
    statements = []

    class Database:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *error):
            return False

        async def execute(self, statement):
            statements.append(statement)
            return SimpleNamespace(rowcount=1)

        async def commit(self):
            pass

    monkeypatch.setattr(settings, "NOTIFICATION_RETENTION_DAYS", 90)
    monkeypatch.setattr(retention, "clock", lambda: datetime(2026, 12, 21, 12, 0))
    monkeypatch.setattr(retention, "AsyncSessionLocal", Database)
    assert await retention.purge() == 1
    cutoff = datetime(2026, 12, 21, 12, 0) - timedelta(days=90)
    assert list(statements[0].compile().params.values()) == [cutoff]


# ── Class session lifecycle (FR-219 to FR-221) ──────────────────────────────

def test_utc_02_20_weekly_slot_gives_the_class_times_on_its_day():
    occ = _class(1, "Mon", "09:00", "11:00")
    assert session_schedule.scheduled_times(occ, MONDAY) == (
        datetime(2026, 12, 21, 9, 0), datetime(2026, 12, 21, 11, 0))
    assert session_schedule.scheduled_times(occ, MONDAY + timedelta(days=1)) is None


def test_utc_02_21_end_time_must_be_after_start_time():
    with pytest.raises(ValidationError):
        WeeklyScheduleRequest(day_of_week="Mon", start_time="11:00", end_time="10:00")


def test_utc_02_22_extension_must_be_1_to_240_minutes():
    assert ExtendRequest(minutes=15).minutes == 15
    for minutes in (0, 241):
        with pytest.raises(ValidationError):
            ExtendRequest(minutes=minutes)