"""Integration tests of Module 6 through the API: drafting, publishing, attempts, grading, results and games.

The AI is replaced by scripted replies, and the clock is controlled.
"""
import json
from datetime import timedelta

import pytest

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.services import quiz_grading, quiz_read, quiz_release, quiz_timer
from app.services.game import engine
from app.services.kb import llm
from tests.cases.steps import as_user, lecturer, notifications, student
from tests.cases.support.quiz_attempts import quiz_ids, quiz_with
from tests.cases.support.quiz_crud import create
from tests.cases.support.quiz_draft import mcq as ai_question
from tests.cases.support.quiz_draft import passage, plan, script, search  # noqa: F401 (script, search: fixtures)
from tests.cases.support.quiz_draft import questions as ai_questions
from tests.cases.support.quiz_game_auto import auto
from tests.cases.support.quiz_games import as_student, choose, host, join, playing, seen, seen_by_host
from tests.cases.support.quiz_grading import grader  # noqa: F401 (fixture)
from tests.cases.support.quiz_leaderboard import board
from tests.cases.support.quiz_publish import NOW, act, audits, cards, clock, ready  # noqa: F401 (clock: fixture)
from tests.cases.support.quiz_questions import add, approve, edit, ids, mcq, order, remove, texts
from tests.cases.support.quiz_refine import about, changes, drop, new, refine_, regenerate, replace, undo
from tests.cases.support.quiz_results import release, result, results, take

pytestmark = pytest.mark.db

SECOND, MINUTE = timedelta(seconds=1), timedelta(minutes=1)
RIGHT, WRONG = 2, 0      # the options of the test quizzes


@pytest.fixture(autouse=True)
def _controlled_clock(clock, monkeypatch):     # noqa: F811
    monkeypatch.setattr(settings, "QUIZ_GAME_BASE_POINTS", 100)
    monkeypatch.setattr(settings, "QUIZ_GAME_SPEED_POINTS", 100)


def attempt(quiz, path=""):
    return f"/student/me/quizzes/{quiz['id']}/attempt{path}"


async def start(c, n, quiz, expect=201):
    return await student(c, n, "POST", attempt(quiz), expect)


async def draft_of(c, *names):
    """A draft quiz with one hand-written question per name."""
    quiz = await create(c)
    for name in names:
        quiz = await add(c, quiz["id"], mcq(name))
    return quiz


async def ask_ai_for_a_quiz(c, prompt, expect=201, **body):
    return await lecturer(c, "POST", "/lecturer/quizzes/draft", expect,
                          json={"course_id": c.course_id, "prompt": prompt, **body})


async def test_itc_06_01_ai_drafts_questions_from_the_selected_material(test_class, script, search):     # noqa: F811
    c = test_class
    script(plan(mcq_count=5, short_count=0, topics=["sorting"]),
           ai_questions(*(ai_question(f"Sorting question {n}?") for n in range(5))))
    search(passage(1, material_id=1, title="Other.pdf"), passage(2, material_id=2, title="Sorting.pdf"))
    quiz = await ask_ai_for_a_quiz(c, "5 MCQ on sorting", material_ids=[2])
    assert quiz["question_count"] == 5
    for question in quiz["questions"]:
        assert question["source_file"] == "Sorting.pdf"
        assert question["topic"] and question["explanation"]


async def test_itc_06_02_settings_are_read_from_the_prompt(test_class, script, search):     # noqa: F811
    c = test_class
    script(plan(type="game", timer_mode="question", timer_seconds=20, short_count=0), ai_questions(ai_question()))
    search(passage(1))
    quiz = await ask_ai_for_a_quiz(c, "Game quiz, 20 seconds per question")
    assert (quiz["type"], quiz["timer_mode"], quiz["timer_seconds"]) == ("game", "question", 20)


async def test_itc_06_03_question_can_be_added_by_hand(test_class):
    c = test_class
    quiz = await create(c)
    quiz = await add(c, quiz["id"], mcq("What is a heap?"))
    assert texts(quiz) == ["What is a heap?"]


async def test_itc_06_04_questions_can_be_edited_regenerated_reordered_and_deleted(test_class, script, search):     # noqa: F811
    c = test_class
    quiz = await draft_of(c, "First?", "Second?", "Third?")
    first, second, third = ids(quiz)
    assert texts(await edit(c, quiz["id"], first, mcq("First, edited?"))) == ["First, edited?", "Second?", "Third?"]
    script(ai_questions(ai_question("Second, regenerated?")))
    search(passage(1))
    assert texts(await regenerate(c, quiz, 2)) == ["First, edited?", "Second, regenerated?", "Third?"]
    assert ids(await order(c, quiz["id"], [third, first, second])) == [third, first, second]
    assert ids(await remove(c, quiz["id"], first)) == [third, second]


async def test_itc_06_05_draft_can_be_refined_with_a_prompt(test_class, script, search):     # noqa: F811
    c = test_class
    quiz = await draft_of(c, "First?", "Second?", "Third?")
    script(about(3), changes(replace(3, ai_question("Third, harder?"))))
    search(passage(1))
    after = await refine_(c, quiz, prompt="Make question 3 harder")
    assert texts(after) == ["First?", "Second?", "Third, harder?"]


async def test_itc_06_06_publishing_needs_an_approved_question(test_class):
    c = test_class
    quiz = await draft_of(c, "First?")
    await lecturer(c, "POST", f"/lecturer/quizzes/{quiz['id']}/publish", 422)
    await approve(c, quiz["id"], ids(quiz))
    await lecturer(c, "PATCH", f"/lecturer/quizzes/{quiz['id']}", json={"closes_at": "2099-12-31T23:59:00"})
    assert (await lecturer(c, "POST", f"/lecturer/quizzes/{quiz['id']}/publish"))["status"] == "published"


async def test_itc_06_07_published_quiz_reaches_the_enrolled_students(test_class):
    c = test_class
    quiz = await quiz_with(c)
    [card] = await cards(c)
    assert (card["id"], card["state"]) == (quiz["id"], "open")
    assert [n.user_id for n in await notifications("quiz.published")] == sorted(c.student_user_ids)


async def test_itc_06_08_quiz_cannot_be_started_before_it_opens(test_class):
    c = test_class
    tomorrow = (NOW + timedelta(days=1)).isoformat()
    quiz = await quiz_with(c, opens_at=tomorrow)
    await start(c, 1, quiz, expect=409)
    [card] = await cards(c)
    assert (card["state"], card["opens_at"]) == ("upcoming", tomorrow)


async def test_itc_06_09_quiz_with_attempts_cannot_go_back_to_draft(test_class):
    c = test_class
    quiz = await quiz_with(c)
    await start(c, 1, quiz)
    await act(c, quiz["id"], "unpublish", expect=409)


async def test_itc_06_10_only_one_attempt_is_allowed(test_class):
    c = test_class
    quiz = await quiz_with(c)
    await start(c, 1, quiz)
    await student(c, 1, "POST", attempt(quiz, "/submit"))
    await start(c, 1, quiz, expect=409)


async def test_itc_06_11_resumed_quiz_keeps_answers_and_does_not_extend_the_time(test_class, clock):     # noqa: F811
    c = test_class
    quiz = await quiz_with(c, timer_seconds=600)
    question = (await start(c, 1, quiz))["questions"][0]["id"]
    await student(c, 1, "PUT", attempt(quiz, f"/answers/{question}"), json={"option_index": 1})
    clock.now += 2 * MINUTE
    resumed = await start(c, 1, quiz, expect=200)
    assert resumed["questions"][0]["option_index"] == 1
    assert resumed["remaining_seconds"] == 480


async def test_itc_06_12_quiz_is_submitted_when_the_time_is_up(test_class, clock):     # noqa: F811
    c = test_class
    quiz = await quiz_with(c, timer_seconds=600)
    await start(c, 1, quiz)
    clock.now += 10 * MINUTE
    await quiz_timer.sweep()
    ended = await student(c, 1, "GET", attempt(quiz))
    assert (ended["status"], ended["auto_submitted"]) == ("submitted", True)


async def test_itc_06_13_multiple_choice_is_marked_automatically(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=4)
    await take(c, quiz, RIGHT, RIGHT, RIGHT, WRONG)
    await act(c, quiz["id"], "close")
    await release(c, quiz)
    assert (await result(c, quiz))["marks"]["percent"] == 75.0


async def test_itc_06_14_ai_grades_and_the_lecturer_can_change_the_score(test_class, grader):     # noqa: F811
    c = test_class
    quiz = await quiz_with(c, mcq=0, short=1)
    await take(c, quiz, "0.5 partly right")
    await quiz_grading.grade_pending()
    url = f"/lecturer/quizzes/{quiz['id']}/short-answers"
    [graded] = (await lecturer(c, "GET", url))["answers"]
    assert (graded["score"], graded["graded_by"]) == (0.5, "ai")
    changed = await lecturer(c, "PUT", f"{url}/{graded['id']}/score", json={"score": 0.75, "feedback": "Good point"})
    assert (changed["score"], changed["graded_by"], changed["feedback"]) == (0.75, "lecturer", "Good point")


async def test_itc_06_15_students_see_only_what_is_released(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=2)
    await take(c, quiz, RIGHT, WRONG)
    await act(c, quiz["id"], "close")
    before = await result(c, quiz)
    assert (before["marks"], before["questions"]) == (None, None)
    await release(c, quiz, (True, False))
    marks_only = await result(c, quiz)
    assert marks_only["marks"]["percent"] == 50.0 and marks_only["questions"] is None
    await release(c, quiz, (True, True))
    everything = await result(c, quiz)
    assert [q["correct_option_index"] for q in everything["questions"]] == [RIGHT, RIGHT]


async def test_itc_06_16_results_summary_is_correct(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=10)
    for n, correct in enumerate((5, 7, 9)):
        await take(c, quiz, *[RIGHT] * correct, *[WRONG] * (10 - correct), i=n)
    await act(c, quiz["id"], "close")
    summary = await results(c, quiz)
    last_question = (await quiz_ids(quiz["id"]))[-1]
    assert summary["average_percent"] == 70.0
    assert summary["most_missed"][0] == last_question      # nobody got it right


async def test_itc_06_17_students_can_join_a_live_game_and_answer(test_class):
    c = test_class
    quiz, [first, *_] = await playing(c, players=2)
    for n in (0, 1):
        screen = await seen(c, quiz, n)
        assert (screen["question"]["id"], screen["remaining_seconds"]) == (first, 20)
        await choose(c, quiz, first, RIGHT, n)
    assert (await seen_by_host(c, quiz))["answered_count"] == 2


async def test_itc_06_18_answer_is_hidden_until_the_reveal(test_class):
    c = test_class
    quiz, _ = await playing(c)
    assert (await seen(c, quiz))["reveal"] is None
    await host(c, quiz, "reveal", 1)
    assert (await seen(c, quiz))["reveal"]["correct_option_index"] == RIGHT


async def test_itc_06_19_game_can_be_paused_resumed_and_skipped(test_class, clock):     # noqa: F811
    c = test_class
    quiz, [first, *_] = await playing(c)
    await choose(c, quiz, first, RIGHT)
    clock.now += 5 * SECOND
    await host(c, quiz, "pause", 1)
    clock.now += 60 * SECOND
    assert (await seen(c, quiz))["remaining_seconds"] == 15
    await host(c, quiz, "resume", 1)
    clock.now += 5 * SECOND
    assert (await seen(c, quiz))["remaining_seconds"] == 10
    await host(c, quiz, "skip", 1)
    screen = await seen(c, quiz)
    assert (screen["phase"], screen["points"]) == ("skipped", 0)


async def test_itc_06_20_reconnecting_returns_to_the_current_question(test_class, clock):     # noqa: F811
    c = test_class
    quiz, [_, second, _] = await playing(c)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    async with as_student(c, quiz) as phone:
        await phone.state()
    clock.now += 4 * SECOND
    async with as_student(c, quiz) as phone:
        screen = await phone.state()
    assert (screen["question"]["id"], screen["remaining_seconds"]) == (second, 16)


async def test_itc_06_21_student_cannot_open_a_quiz_of_another_course(test_class):
    c = test_class
    quiz = await quiz_with(c)
    await as_user(c, c.outsider_user_id, "student", "POST", attempt(quiz), 403)


async def test_itc_06_22_correct_answers_are_not_sent_during_an_attempt(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=1)
    started = await start(c, 1, quiz)
    question = started["questions"][0]["id"]
    saved = await student(c, 1, "PUT", attempt(quiz, f"/answers/{question}"), json={"option_index": RIGHT})
    submitted = await student(c, 1, "POST", attempt(quiz, "/submit"))
    for reply in (started, saved, submitted):
        sent = json.dumps(reply)
        assert "Secret explanation" not in sent
        assert "correct" not in sent


async def test_itc_06_23_no_quiz_is_saved_when_the_ai_is_unavailable(test_class, script, search):     # noqa: F811
    c = test_class
    script(plan(), llm.LLMUnavailable("down"))
    search(passage(1))
    await ask_ai_for_a_quiz(c, "5 MCQ on sorting", expect=503)
    assert (await lecturer(c, "GET", "/lecturer/quizzes"))["quizzes"] == []
    quiz = await add(c, (await create(c))["id"], mcq("Written by hand?"))      # questions can still be typed in
    assert texts(quiz) == ["Written by hand?"]


async def test_itc_06_24_short_answers_wait_while_the_ai_is_unavailable(test_class, clock, monkeypatch):     # noqa: F811
    c = test_class
    quiz = await quiz_with(c, mcq=0, short=1)
    await take(c, quiz, "A tree")
    url = f"/lecturer/quizzes/{quiz['id']}/short-answers"

    async def unavailable(*_args, **_kw):
        raise llm.LLMUnavailable("down")

    async def available(*_args, **_kw):
        return json.dumps({"grades": [{"number": 1, "score": 1, "reason": "Correct.", "confidence": 0.9}]})

    monkeypatch.setattr(llm, "chat", unavailable)
    await quiz_grading.grade_pending()
    assert (await lecturer(c, "GET", url))["answers"][0]["state"] == "pending"
    monkeypatch.setattr(llm, "chat", available)
    clock.now += timedelta(seconds=settings.QUIZ_GRADE_RETRY_SECONDS)
    await quiz_grading.grade_pending()
    [graded] = (await lecturer(c, "GET", url))["answers"]
    assert (graded["state"], graded["score"]) == ("graded", 1)


async def test_itc_06_25_score_change_is_in_the_audit_log(test_class, grader):     # noqa: F811
    c = test_class
    quiz = await quiz_with(c, mcq=0, short=1)
    await take(c, quiz, "0.5 partly right")
    await quiz_grading.grade_pending()
    url = f"/lecturer/quizzes/{quiz['id']}/short-answers"
    [graded] = (await lecturer(c, "GET", url))["answers"]
    await lecturer(c, "PUT", f"{url}/{graded['id']}/score", json={"score": 0.75, "feedback": "Good point"})
    [entry] = await audits("QUIZ_SCORE_CHANGE")
    assert entry.actor_id == c.lecturer_user_id
    assert (json.loads(entry.old_val)["score"], json.loads(entry.new_val)["score"]) == (0.5, 0.75)


async def test_itc_06_26_results_are_released_automatically(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=1, release="on_close")
    await take(c, quiz, RIGHT)
    await act(c, quiz["id"], "close")
    await quiz_release.release_due()
    assert (await result(c, quiz))["marks"]["percent"] == 100.0
    assert [n.user_id for n in await notifications("quiz.graded")] == [c.student_user_ids[0]]


async def test_itc_06_27_late_student_joins_at_the_current_question(test_class):
    c = test_class
    quiz, [_, second, _] = await playing(c)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    screen = await join(c, quiz, 1)
    assert (screen["current_number"], screen["question"]["id"]) == (2, second)


async def test_itc_06_28_game_goes_on_by_itself(test_class, clock, monkeypatch):     # noqa: F811
    c = test_class
    monkeypatch.setattr(settings, "QUIZ_GAME_REVEAL_SECONDS", 8)
    quiz, _ = await playing(c)
    await auto(c, quiz, True)
    await host(c, quiz, "reveal", 1)
    clock.now += 8 * SECOND
    await engine.sweep()
    screen = await seen(c, quiz)
    assert (screen["phase"], screen["current_number"]) == ("question", 2)


async def test_itc_06_29_points_and_leaderboard_are_updated_after_a_question(test_class, clock):     # noqa: F811
    c = test_class
    quiz, [first, *_] = await playing(c, players=3)
    await choose(c, quiz, first, RIGHT, 0)      # all of the time left: 200 points
    clock.now += 10 * SECOND
    await choose(c, quiz, first, RIGHT, 1)      # half of the time left: 150 points
    await choose(c, quiz, first, WRONG, 2)
    await host(c, quiz, "reveal", 1)
    ranking = (await board(c, quiz))["top"]
    assert [(row["rank"], row["name"], row["points"]) for row in ranking] == [
        (1, "Test Student 1", 200), (2, "Test Student 2", 150), (3, "Test Student 3", 0)]


async def test_itc_06_30_answers_are_provided_to_the_ai_assistant(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=1)
    await take(c, quiz, WRONG)
    async with AsyncSessionLocal() as db:
        [answer] = await quiz_read.student_answers(db, c.student_ids[0], audience="lecturer")
    assert (answer.topic, answer.source_file, answer.source_page) == ("Topicword", "filename.pdf", 3)
    assert (answer.quiz_type, answer.correct) == ("graded", False)


async def test_itc_06_31_ai_assistant_knows_a_graded_quiz_is_running(test_class):
    c = test_class
    quiz = await quiz_with(c)

    async def running():
        async with AsyncSessionLocal() as db:
            return await quiz_read.has_active_graded_attempt(db, c.student_ids[0], c.course_id)

    assert await running() is False
    await start(c, 1, quiz)
    assert await running() is True
    await student(c, 1, "POST", attempt(quiz, "/submit"))
    assert await running() is False


async def test_itc_06_32_scores_and_topics_are_provided_for_analytics(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=2)
    await take(c, quiz, RIGHT, WRONG)
    async with AsyncSessionLocal() as db:
        [score] = await quiz_read.course_graded_scores(db, c.course_id)
        [topic] = await quiz_read.student_topic_results(db, c.student_ids[0], audience="lecturer")
    assert (score.student_id, score.quiz_id, score.percent) == (c.student_ids[0], quiz["id"], 50.0)
    assert (topic.topic, topic.question_count, topic.correct_count) == ("Topicword", 2, 1)


async def test_itc_06_33_add_questions_keeps_the_existing_ones(test_class, script, search):     # noqa: F811
    c = test_class
    quiz = await draft_of(c, "First?", "Second?", "Third?")
    quiz = await approve(c, quiz["id"], ids(quiz))
    script(about(), changes(new(ai_question("Fourth?")), new(ai_question("Fifth?"))))
    search(passage(1))
    after = await refine_(c, quiz, prompt="Give me 2 MCQ", mode="add")
    assert after["questions"][:3] == quiz["questions"]
    assert [(q["text"], q["approved"]) for q in after["questions"][3:]] == [("Fourth?", False), ("Fifth?", False)]


async def test_itc_06_34_last_ai_change_can_be_undone(test_class, script, search):     # noqa: F811
    c = test_class
    quiz = await draft_of(c, "First?", "Second?", "Third?")
    quiz = await approve(c, quiz["id"], ids(quiz))
    script(about(1, 2), changes(replace(1, ai_question("First, harder?")), drop(2)))
    search(passage(1))
    assert texts(await refine_(c, quiz, prompt="Make question 1 harder and remove question 2")) == [
        "First, harder?", "Third?"]
    assert (await undo(c, quiz))["questions"] == quiz["questions"]


async def test_itc_06_35_undo_is_refused_after_a_change_by_hand(test_class, script, search):     # noqa: F811
    c = test_class
    quiz = await draft_of(c, "First?", "Second?")
    script(about(1), changes(replace(1, ai_question("First, harder?"))))
    search(passage(1))
    assert (await refine_(c, quiz))["can_undo_ai"] is True
    edited = await edit(c, quiz["id"], ids(quiz)[1], mcq("Second, edited?"))
    assert edited["can_undo_ai"] is False       # the app hides its Undo button
    await undo(c, quiz, expect=409)
    after = await lecturer(c, "GET", f"/lecturer/quizzes/{quiz['id']}")
    assert texts(after) == ["First, harder?", "Second, edited?"]