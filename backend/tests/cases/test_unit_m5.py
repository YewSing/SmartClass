"""Unit tests of Module 5: single functions and input rules of the classroom interaction."""
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.core.config import settings
from app.models.interaction import Poll, Question
from app.schemas.interaction import PollCreate, QuestionCreate, QuickQuestionCreate
from app.services.interaction import polls, questions, sessions, signals, summary

NOW = datetime(2026, 12, 17, 10, 0)
ASKER = sessions.Member(user_id=1, role="student", student_id=5)
CLASSMATE = sessions.Member(user_id=2, role="student", student_id=6)


def question_seen_by(member, anonymous):
    question = Question(id=1, attendance_session_id=1, student_id=ASKER.student_id, text="What is a heap?",
                        anonymous=anonymous, answered_at=None, pinned=False, hidden=False, created_at=NOW)
    return questions.to_out(question, member, upvotes=0, upvoted_by_me=False, author_name="Ali")


def poll_with(*options):
    return PollCreate(question="Which topic next?", options=list(options))


def interaction_state(class_status, paused=False):
    row = SimpleNamespace(status="closed", closed_reason="lecturer") if paused else None
    return sessions.effective(SimpleNamespace(status=class_status), row)


def test_utc_05_01_empty_question_is_refused():
    with pytest.raises(ValidationError):
        QuestionCreate(text="   ")


def test_utc_05_02_length_limit_of_a_question():
    assert len(QuestionCreate(text="x" * 500).text) == 500
    with pytest.raises(ValidationError):
        QuestionCreate(text="x" * 501)


def test_utc_05_03_anonymous_question_hides_the_name():
    assert question_seen_by(CLASSMATE, anonymous=True).author_name is None
    assert question_seen_by(CLASSMATE, anonymous=False).author_name == "Ali"


def test_utc_05_04_only_the_asker_sees_a_question_as_their_own():
    assert question_seen_by(ASKER, anonymous=True).mine is True
    assert question_seen_by(CLASSMATE, anonymous=True).mine is False


def test_utc_05_05_poll_needs_2_to_6_options():
    assert len(poll_with("A", "B").options) == 2
    assert len(poll_with("A", "B", "C", "D", "E", "F").options) == 6
    with pytest.raises(ValidationError):
        poll_with("A")
    with pytest.raises(ValidationError):
        poll_with("A", "B", "C", "D", "E", "F", "G")


def test_utc_05_06_two_options_cannot_be_the_same():
    with pytest.raises(ValidationError):
        poll_with("A", "a")


def test_utc_05_07_open_poll_is_closed_when_the_interaction_closes():
    poll = Poll(status="open")
    assert polls._effective_status(poll, interaction_open=True) == "open"
    assert polls._effective_status(poll, interaction_open=False) == "closed"


def test_utc_05_08_length_limit_of_quick_question_answers():
    assert QuickQuestionCreate(prompt="One word?", max_chars=500).max_chars == 500
    with pytest.raises(ValidationError):
        QuickQuestionCreate(prompt="One word?", max_chars=0)
    with pytest.raises(ValidationError):
        QuickQuestionCreate(prompt="One word?", max_chars=501)


def test_utc_05_09_confusion_alert_needs_25_percent_of_the_class(monkeypatch):
    monkeypatch.setattr(settings, "INTERACTION_CONFUSION_SPIKE_SHARE", 0.25)
    assert signals.spike_reached(0, 8) is False
    assert signals.spike_reached(1, 8) is False
    assert signals.spike_reached(2, 8) is True


def test_utc_05_10_confusion_alert_in_a_class_of_20(monkeypatch):
    monkeypatch.setattr(settings, "INTERACTION_CONFUSION_SPIKE_SHARE", 0.25)
    assert signals.spike_reached(4, 20) is False
    assert signals.spike_reached(5, 20) is True


def test_utc_05_11_repeated_presses_within_2_minutes_count_as_one():
    last_press = SimpleNamespace(created_at=NOW)
    assert signals._within(last_press, NOW + timedelta(seconds=119), 120) is True
    assert signals._within(last_press, NOW + timedelta(seconds=120), 120) is False


def test_utc_05_12_interaction_follows_the_state_of_the_class():
    assert interaction_state("scheduled") == ("closed", "not_started")
    assert interaction_state("open") == ("open", None)
    assert interaction_state("closed") == ("closed", "class_ended")


def test_utc_05_13_interaction_is_closed_when_the_lecturer_pauses_it():
    assert interaction_state("open", paused=True) == ("closed", "lecturer")


def test_utc_05_14_presses_are_grouped_by_minute():
    assert signals._bucket_start(datetime(2026, 12, 17, 10, 7, 45), 60) == datetime(2026, 12, 17, 10, 7)


def test_utc_05_15_formula_is_made_safe_for_csv():
    assert summary.safe_cell("=1+1") == "'=1+1"
    assert summary.safe_cell("Heap") == "Heap"
