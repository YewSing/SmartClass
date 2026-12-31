"""Unit tests of Module 6: checks of AI replies, quiz settings, timers, marks and game points."""
from datetime import datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.core.config import settings
from app.models.quiz import Quiz, QuizAttempt, QuizQuestion
from app.schemas.quiz import AnswerIn, QuestionIn
from app.services import quiz_attempts, quiz_cards, quiz_release, quiz_results, quiz_store, quiz_timer
from app.services.game import engine, leaderboard
from app.services.quiz import checks, draft

NOW = datetime(2026, 12, 17, 10, 0)
MINUTE = timedelta(minutes=1)
SECOND = timedelta(seconds=1)
WEEK3_PAGE4 = SimpleNamespace(title="week3.pdf", location_type="page", location_start=4, location_label="page 4")


def ai_question(**changes):
    """A question as the AI returns it."""
    return {"type": "mcq", "text": "What is a heap?", "options": ["A tree", "A list"], "answer": 0,
            "answer_text": "A tree", "topic": "Heaps", "explanation": "It is a tree.", "origin": "from_material",
            "source": 1, **changes}


def check_draft(*questions, wanted=1, only_material=False):
    return checks.check_questions({"questions": list(questions)}, [WEEK3_PAGE4], counts={"mcq": wanted, "short": 0},
                                  only_material=only_material)


def ai_grade(score):
    return {"number": 1, "score": score, "confidence": 0.9, "reason": "Partly right"}


def quiz(**changes):
    """A published 10-minute graded quiz."""
    values = {"type": "graded", "status": "published", "timer_mode": "quiz", "timer_seconds": 600, "shuffle": False,
              "opens_at": None, "closes_at": None, "speed_bonus": True, **changes}
    return Quiz(**values)


def started_attempt(of_quiz, questions=3):
    attempt = QuizAttempt(status="in_progress")
    quiz_timer.start_clock(of_quiz, attempt, NOW, questions)
    return attempt


def answer(score):
    return SimpleNamespace(score=None if score is None else Decimal(str(score)))


def test_utc_06_01_multiple_choice_needs_a_correct_option():
    with pytest.raises(ValidationError):
        QuestionIn(type="mcq", text="2+2?", options=["3", "4"], answer=2)


def test_utc_06_02_short_answer_needs_a_suggested_answer():
    with pytest.raises(ValidationError):
        QuestionIn(type="short", text="Why?")


def test_utc_06_03_source_is_taken_from_the_material():
    [question] = check_draft(ai_question())
    assert (question.source_file, question.source_page) == ("week3.pdf", 4)


def test_utc_06_04_source_that_does_not_exist_is_refused():
    with pytest.raises(ValueError, match="source"):
        check_draft(ai_question(source=9))


def test_utc_06_05_only_the_material_refuses_other_questions():
    extended = ai_question(origin="extended", source=None)
    with pytest.raises(ValueError, match="only the material"):
        check_draft(extended, only_material=True)
    with pytest.raises(ValueError, match="related.*source"):
        check_draft(extended, only_material=False)


def test_utc_06_06_same_question_is_not_drafted_twice():
    with pytest.raises(ValueError, match="twice"):
        check_draft(ai_question(), ai_question(text="what is a  HEAP?"), wanted=2)


def test_utc_06_07_draft_has_the_number_of_questions_asked_for():
    with pytest.raises(checks.TooFewQuestions):
        check_draft(ai_question(), wanted=2)


def test_utc_06_08_limit_of_questions_in_one_draft(monkeypatch):
    monkeypatch.setattr(settings, "QUIZ_DRAFT_MAX_QUESTIONS", 20)
    assert draft.question_counts(SimpleNamespace(mcq_count=10, short_count=2)) == {"mcq": 10, "short": 2}
    with pytest.raises(HTTPException):
        draft.question_counts(SimpleNamespace(mcq_count=20, short_count=1))


def test_utc_06_09_live_game_always_has_a_timer_per_question():
    result = quiz_store.resolve_settings(None, {"title": "Game", "type": "game", "timer_mode": "quiz",
                                                "timer_seconds": 600})
    assert result["timer_mode"] == "question"


@pytest.mark.parametrize("seconds", [4, 601])
def test_utc_06_10_limits_of_the_question_timer(seconds):
    with pytest.raises(HTTPException):
        quiz_store.resolve_settings(None, {"title": "Game", "type": "game", "timer_seconds": seconds})


def test_utc_06_11_closing_time_must_be_after_the_opening_time():
    with pytest.raises(HTTPException):
        quiz_store.resolve_settings(None, {"title": "Week 3", "type": "graded", "opens_at": NOW,
                                           "closes_at": NOW - MINUTE})


def test_utc_06_12_state_of_a_quiz_follows_its_times():
    week3 = quiz(opens_at=NOW, closes_at=NOW + 60 * MINUTE)
    assert quiz_cards.card_state(week3, None, NOW - MINUTE) == "upcoming"
    assert quiz_cards.card_state(week3, None, NOW) == "open"
    assert quiz_cards.card_state(week3, None, NOW + 60 * MINUTE) == "closed"


def test_utc_06_13_submitted_quiz_is_shown_as_attempted():
    submitted = QuizAttempt(status="submitted")
    running = QuizAttempt(status="in_progress", ends_at=NOW + 10 * MINUTE)
    assert quiz_cards.card_state(quiz(), submitted, NOW) == "attempted"
    assert quiz_cards.card_state(quiz(), running, NOW) == "open"


def test_utc_06_14_deadline_of_an_attempt():
    assert started_attempt(quiz()).ends_at == NOW + 10 * MINUTE


def test_utc_06_15_deadline_is_not_later_than_the_closing_time():
    assert started_attempt(quiz(closes_at=NOW + 5 * MINUTE)).ends_at == NOW + 5 * MINUTE


def test_utc_06_16_attempt_is_submitted_when_the_time_is_up():
    attempt = started_attempt(quiz())
    quiz_timer.settle(quiz(), attempt, NOW + 9 * MINUTE)
    assert attempt.status == "in_progress"
    quiz_timer.settle(quiz(), attempt, NOW + 12 * MINUTE)
    assert attempt.status == "submitted"
    assert attempt.submitted_at == NOW + 10 * MINUTE


def test_utc_06_17_quiz_moves_on_when_the_time_of_a_question_is_up():
    per_question = quiz(timer_mode="question", timer_seconds=60)
    attempt = started_attempt(per_question)
    quiz_timer.settle(per_question, attempt, NOW + 90 * SECOND)
    assert attempt.current_index == 1


def test_utc_06_18_option_that_does_not_exist_cannot_be_answered():
    question = QuizQuestion(type="mcq", options=["3", "4"])
    assert quiz_attempts.checked(question, AnswerIn(option_index=1)) == (1, None)
    with pytest.raises(HTTPException):
        quiz_attempts.checked(question, AnswerIn(option_index=2))


def test_utc_06_19_shuffling_keeps_every_question_and_option():
    questions = [QuizQuestion(id=n, type="mcq", options=["A", "B", "C"]) for n in range(1, 6)]
    layout = quiz_attempts.layout_of(quiz(shuffle=True), questions)
    assert sorted(item["question_id"] for item in layout) == [1, 2, 3, 4, 5]
    assert all(sorted(item["options"]) == [0, 1, 2] for item in layout)


def test_utc_06_20_all_of_the_above_stays_the_last_option():
    question = QuizQuestion(id=1, type="mcq", options=["Heap", "Stack", "Queue", "All of the above"])
    for _ in range(20):
        [item] = quiz_attempts.layout_of(quiz(shuffle=True), [question])
        assert item["options"] == [0, 1, 2, 3]


def test_utc_06_21_marks_of_a_quiz():
    marks = quiz_results.marks_of([answer(1), answer(1), answer(1), answer(0)], question_count=4)
    assert (marks.score, marks.max_score, marks.percent) == (3, 4, 75.0)


def test_utc_06_22_ungraded_short_answer_is_pending():
    marks = quiz_results.marks_of([answer(1), answer(0.5), answer(None)], question_count=3)
    assert marks.pending_count == 1


def test_utc_06_23_ai_score_outside_0_to_1_is_refused():
    [grade] = checks.check_grades({"grades": [ai_grade(0.5)]}, total=1)
    assert grade.score == 0.5
    for wrong in (1.1, -0.1):
        with pytest.raises(ValueError):
            checks.check_grades({"grades": [ai_grade(wrong)]}, total=1)


def test_utc_06_24_ai_must_grade_every_answer():
    with pytest.raises(ValueError):
        checks.check_grades({"grades": [ai_grade(0.5)]}, total=2)


def test_utc_06_25_only_released_parts_are_shown():
    not_released = quiz(released_at=None, release_marks=True, release_answers=True)
    only_marks = quiz(released_at=NOW, release_marks=True, release_answers=False)
    assert quiz_release.released_parts(not_released) == (False, False)
    assert quiz_release.released_parts(only_marks) == (True, False)


def test_utc_06_26_most_missed_questions_come_first():
    def question(number, wrong):
        return SimpleNamespace(id=number, number=number, correct_count=4 - wrong, incorrect_count=wrong,
                               unanswered_count=0)

    assert quiz_results._most_missed([question(1, 0), question(2, 3), question(3, 1)]) == [2, 3]


def test_utc_06_27_points_and_speed_bonus():
    game = quiz(type="game", timer_mode="question", timer_seconds=20)
    assert engine.points_possible(game, left=20 * SECOND) == 200
    assert engine.points_possible(game, left=10 * SECOND) == 150
    assert engine.points_possible(game, left=0 * SECOND) == 100


def test_utc_06_28_points_without_the_speed_bonus():
    game = quiz(type="game", timer_mode="question", timer_seconds=20, speed_bonus=False)
    assert engine.points_possible(game, left=20 * SECOND) == 100


def test_utc_06_29_equal_points_share_a_rank():
    points = {1: 300, 2: 200, 3: 200, 4: 100}      # student id: points
    assert leaderboard._ranked(points) == [(1, 1), (2, 2), (2, 3), (4, 4)]


def test_utc_06_30_game_question_ends_when_its_time_is_up():
    game = SimpleNamespace(phase="question", question_ends_at=NOW)
    assert engine.is_due(game, NOW - SECOND) is False
    assert engine.is_due(game, NOW) is True


def test_utc_06_31_add_questions_refuses_changes_to_existing_ones():
    new = {"action": "add", "question": ai_question(text="What is a stack?")}
    changed = {"action": "replace", "number": 1, "question": ai_question(text="What is a stack?")}
    removed = {"action": "remove", "number": 1}

    def check_reply(change):
        return checks.check_changes({"changes": [change]}, [WEEK3_PAGE4], ["What is a heap?", "What is a list?"],
                                    only_material=False, add_only=True)

    assert len(check_reply(new).added) == 1
    for refused in (changed, removed):
        with pytest.raises(ValueError, match="only wants new questions"):
            check_reply(refused)
