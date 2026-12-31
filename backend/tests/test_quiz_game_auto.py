"""Live game: going on by itself after each reveal, and the review once the game is over."""
import pytest
from sqlalchemy import select

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.quiz import Game, QuizAttempt
from app.services.game import engine
from tests.test_quiz_attempts import SEC
from tests.test_quiz_crud import URL, call, get, graded, create
from tests.test_quiz_games import (
    choose,
    game_row,
    host,
    playing,
    seen,
    seen_by_host,
    student,
    game_quiz,
)
from tests.test_quiz_games import _fixed  # noqa: F401 (autouse fixture: the fake clock, known points)
from tests.test_quiz_publish import NOW, clock  # noqa: F401 (fixture)

pytestmark = pytest.mark.db
WAIT = settings.QUIZ_GAME_REVEAL_SECONDS * SEC


async def auto(c, quiz, on, expect=200, **kw):
    return await call(c, "POST", f"{URL}/{quiz['id']}/game/auto", expect, json={"on": on}, **kw)


async def review(c, quiz, expect=200, **kw):
    return await call(c, "GET", f"{URL}/{quiz['id']}/game/review", expect, **kw)


async def my_review(c, quiz, i=0, expect=200):
    return await student(c, "GET", quiz, "/review", i=i, expect=expect)


# ── going on by itself ───────────────────────────────────────────────────────

async def test_without_auto_advance_the_game_waits_for_the_lecturer(test_class, clock):     # noqa: F811
    c = test_class
    quiz, _ = await playing(c)
    clock.now = NOW + 20 * SEC
    await engine.sweep()
    clock.now = NOW + 20 * SEC + 10 * WAIT
    await engine.sweep()
    state = await seen_by_host(c, quiz)
    assert (state["phase"], state["current_number"], state["auto_advance"], state["advance_at"]) == (
        "revealed", 1, False, None)


async def test_with_auto_advance_the_next_question_comes_after_the_reveal(test_class, clock):     # noqa: F811
    c = test_class
    quiz, [q, *_] = await playing(c, release=False)
    assert (await auto(c, quiz, True))["auto_advance"] is True
    await host(c, quiz, "release", 1)
    await choose(c, quiz, q, 2)
    clock.now = NOW + 20 * SEC
    await engine.sweep()                                            # the time is up: revealed
    state = await seen_by_host(c, quiz)
    assert state["phase"] == "revealed"
    assert state["advance_seconds"] == settings.QUIZ_GAME_REVEAL_SECONDS
    clock.now += WAIT - SEC
    await engine.sweep()
    assert (await seen_by_host(c, quiz))["phase"] == "revealed"    # not yet
    clock.now += SEC
    await engine.sweep()
    state = await seen(c, quiz)
    assert (state["phase"], state["current_number"], state["advance_at"]) == ("question", 2, None)
    assert state["remaining_seconds"] == 20                         # the next question has its whole time


async def test_a_skipped_question_also_gives_way_by_itself(test_class, clock):     # noqa: F811
    c = test_class
    quiz, _ = await playing(c, release=False)
    await auto(c, quiz, True)
    await host(c, quiz, "release", 1)
    await host(c, quiz, "skip", 1)
    clock.now = NOW + WAIT
    await engine.sweep()
    assert (await seen_by_host(c, quiz))["current_number"] == 2


async def test_after_the_last_question_the_game_ends_by_itself(test_class, clock):     # noqa: F811
    c = test_class
    quiz, _ = await playing(c, mcq=1, release=False)
    await auto(c, quiz, True)
    await host(c, quiz, "release", 1)
    await host(c, quiz, "reveal", 1)
    clock.now = NOW + WAIT
    await engine.sweep()
    stored = await game_row(quiz)
    assert (stored.phase, stored.ended_in, stored.advance_at) == ("ended", "revealed", None)
    assert (await get(c, quiz["id"]))["status"] == "closed"
    async with AsyncSessionLocal() as db:
        statuses = (await db.scalars(select(QuizAttempt.status).where(QuizAttempt.quiz_id == quiz["id"]))).all()
    assert statuses == ["submitted"]


async def test_turning_it_on_or_off_during_a_reveal(test_class, clock):     # noqa: F811
    c = test_class
    quiz, _ = await playing(c)
    await host(c, quiz, "reveal", 1)
    clock.now = NOW + 3 * SEC
    on = await auto(c, quiz, True)
    assert on["advance_seconds"] == settings.QUIZ_GAME_REVEAL_SECONDS      # counted from now
    off = await auto(c, quiz, False)
    assert (off["auto_advance"], off["advance_at"]) == (False, None)
    await auto(c, quiz, True)
    # going on by hand before the time is up works as before
    released = await host(c, quiz, "release", 2)
    assert (released["phase"], released["current_number"], released["advance_at"]) == ("question", 2, None)


async def test_who_may_turn_it_on(test_class):
    c = test_class
    quiz, _ = await playing(c)
    await auto(c, quiz, True, expect=403, uid=c.other_lecturer_user_id)
    await auto(c, quiz, True, expect=403, uid=c.student_user_ids[0], role="student")
    await auto(c, quiz, "yes", expect=422)
    await host(c, quiz, "end")
    await auto(c, quiz, True, expect=409)
    other = await game_quiz(c)
    await auto(c, other, True, expect=404)                          # not started


# ── the review ───────────────────────────────────────────────────────────────

async def test_the_review_opens_when_the_game_is_over(test_class, clock):     # noqa: F811
    c = test_class
    quiz, [q1, q2, q3] = await playing(c, players=2)
    await review(c, quiz, expect=409)
    await my_review(c, quiz, expect=409)
    await choose(c, quiz, q1, 2, i=0)
    await choose(c, quiz, q1, 0, i=1)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    await choose(c, quiz, q2, 2, i=0)
    await host(c, quiz, "reveal", 2)
    await host(c, quiz, "release", 3)
    await host(c, quiz, "end")                                     # question 3 was still running

    # Older games can have question IDs without the option-order key in their stored layout.
    async with AsyncSessionLocal() as db:
        game = await db.scalar(select(Game).where(Game.quiz_id == quiz["id"]))
        game.layout = [{"question_id": item["question_id"]} for item in game.layout]
        await db.commit()

    out = await review(c, quiz)
    assert (out["player_count"], out["my_points"], out["title"], out["course_code"]) == (2, None, "Week 5", "SH101")
    assert out["course_id"] == quiz["course_id"]
    first, second, third = out["questions"]
    assert [x["number"] for x in out["questions"]] == [1, 2, 3]
    assert (first["played"], second["played"], third["played"]) == (True, True, False)
    assert [option["index"] for option in first["options"]] == [0, 1, 2, 3]
    assert first["correct_option_index"] == 2 and first["option_counts"][2] == 1 and first["option_counts"][0] == 1
    assert (first["answered_count"], first["correct_count"], first["incorrect_count"]) == (2, 1, 1)
    assert (second["answered_count"], third["answered_count"]) == (1, 0)
    assert first["my_option_index"] is None                         # the lecturer has no answer of their own

    mine = await my_review(c, quiz, i=1)
    assert mine["questions"][0]["my_option_index"] == 0 and mine["questions"][0]["my_correct"] is False
    assert mine["questions"][0]["my_points"] == 0 and mine["questions"][1]["my_option_index"] is None
    best = await my_review(c, quiz, i=0)
    assert best["my_points"] == sum(x["my_points"] or 0 for x in best["questions"]) > 0
    assert best["questions"][0]["my_correct"] is True


async def test_review_access(test_class):
    c = test_class
    quiz, _ = await playing(c)
    await host(c, quiz, "end")
    await review(c, quiz, expect=403, uid=c.other_lecturer_user_id)
    await call(c, "GET", f"/student/me/quizzes/{quiz['id']}/game/review", 403,
               uid=c.outsider_user_id, role="student")
    spectator = await my_review(c, quiz, i=2)                       # enrolled, never joined: no points of their own
    assert spectator["my_points"] is None
    exam = await create(c, graded(c))
    await review(c, exam, expect=409)
