"""Unit tests of Module 2: single functions of notifications, reminders and announcements."""
from datetime import timedelta

import pytest
from pydantic import ValidationError

from app.core.config import settings
from app.schemas.announcement import AnnouncementIn
from app.services.dashboard.moodle_course import plain_text
from app.services.notifications import announcements, mailer, push, registry, reminders

QUIZ = {"quiz_id": 7, "quiz_title": "Week 3 quiz", "course_code": "WIA1001"}


def test_utc_02_01_priority_comes_from_the_event_type():
    notification = registry.build("quiz.published", {**QUIZ, "priority": "general"})
    assert notification.priority == "important"


def test_utc_02_02_title_and_link_are_filled_in():
    notification = registry.build("quiz.published", QUIZ)
    assert notification.title == "New quiz: Week 3 quiz"
    assert notification.link == "/quizzes/7"


def test_utc_02_03_default_text_when_data_is_missing():
    notification = registry.build("quiz.published", {})
    assert notification.title == "New quiz"
    assert notification.link is None


def test_utc_02_04_unknown_event_creates_nothing():
    assert registry.build("no.such.event", {}) is None


def test_utc_02_05_link_outside_the_app_is_refused():
    with pytest.raises(registry.UnsafeLink):
        registry.check_link("https://example.com")
    assert registry.check_link("/quizzes/7") == "/quizzes/7"


def test_utc_02_06_repeated_events_have_the_same_key():
    first = registry.build("quiz.published", QUIZ).subject_key
    again = registry.build("quiz.published", QUIZ).subject_key
    other = registry.build("quiz.published", {**QUIZ, "quiz_id": 8}).subject_key
    assert first == again
    assert first != other


def test_utc_02_07_correct_reminder_is_chosen():
    assert reminders.due_reminder(timedelta(hours=20), [24, 1]) == 24
    assert reminders.due_reminder(timedelta(minutes=40), [24, 1]) == 1


def test_utc_02_08_no_reminder_too_early_or_after_the_deadline():
    assert reminders.due_reminder(timedelta(hours=48), [24, 1]) is None
    assert reminders.due_reminder(timedelta(hours=-1), [24, 1]) is None


def test_utc_02_09_time_left_is_written_correctly():
    assert reminders.remaining_text(timedelta(minutes=40)) == "40 minutes"
    assert reminders.remaining_text(timedelta(minutes=60)) == "1 hour"
    assert reminders.remaining_text(timedelta(minutes=180)) == "3 hours"


def test_utc_02_10_only_a_valid_phone_token_is_accepted():
    assert push.valid_token("ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]") is True
    assert push.valid_token("abc123") is False


def test_utc_02_11_wait_before_a_retry_doubles_up_to_a_limit(monkeypatch):
    monkeypatch.setattr(settings, "ANNOUNCEMENT_MOODLE_RETRY_BASE_SECONDS", 30)
    monkeypatch.setattr(settings, "ANNOUNCEMENT_MOODLE_RETRY_MAX_SECONDS", 1800)
    waits = [announcements.retry_delay(failed).total_seconds() for failed in (1, 2, 3, 20)]
    assert waits == [30, 60, 120, 1800]


def test_utc_02_12_email_link_opens_the_correct_app(monkeypatch):
    monkeypatch.setattr(settings, "EMAIL_LINK_BASE_URL", "http://server:8000")
    assert mailer.open_url("/quizzes/7", "student") == "http://server:8000/open/student?to=/quizzes/7"
    assert mailer.open_url("/home", "lecturer") == "http://server:8000/open/lecturer?to=/home"


def test_utc_02_13_line_breaks_are_removed_from_an_email_title():
    assert mailer._one_line("Room\r\nchange") == "Room change"


def test_utc_02_14_announcement_needs_a_title_and_a_message():
    with pytest.raises(ValidationError):
        AnnouncementIn(title=" ", message="Bring your laptop")
    with pytest.raises(ValidationError):
        AnnouncementIn(title="Room change", message=" ")


def test_utc_02_15_moodle_text_is_shown_without_html():
    assert plain_text("<p>Read <b>chapter 3</b></p>") == "Read chapter 3"
