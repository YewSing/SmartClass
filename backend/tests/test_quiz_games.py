"""S48: the live game engine (FR-610–FR-612, NFR-41, NFR-44, NFR-47, NFR-50, NFR-54, NFR-56)."""
import asyncio
import json
from datetime import timedelta

import pytest
from sqlalchemy import delete, select, text, update
from sqlalchemy.exc import IntegrityError

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.core.security import create_access_token, create_refresh_token
from app.models.class_ import Enrollment
from app.models.notification import Notification
from app.models.quiz import GAME_PHASES, Game, Quiz, QuizAnswer, QuizAttempt
from app.models.user import User
from app.schemas.quiz import GameLecturerOut, GameQuestionOut, GameStudentOut
from app.services import quiz_attempts, quiz_grading, quiz_read, quiz_release, quiz_timer
from app.services.game import engine, live, play
from tests.test_interaction_ws import Closed, WSClient, wait_until
from tests.test_quiz_attempts import SEC, SECRETS, answers, quiz_ids, row
from tests.test_quiz_crud import URL, call, count, create, delete as remove_quiz, game, get, graded, insert, patch
from tests.test_quiz_crud import question_row
from tests.test_quiz_grading import grader  # noqa: F401 (fixture)
from tests.test_quiz_publish import HOUR, MINE, NOW, act, audits, cards, clock  # noqa: F401 (clock: fixture)

db = pytest.mark.db

BASE, SPEED = 100, 100


@pytest.fixture(autouse=True)
def _fixed(clock, monkeypatch):     # noqa: F811
    """Every test runs on the fake clock, with known points."""
    monkeypatch.setattr(settings, "QUIZ_GAME_BASE_POINTS", BASE)
    monkeypatch.setattr(settings, "QUIZ_GAME_SPEED_POINTS", SPEED)


async def game_quiz(c, mcq=3, short=0, seconds=20, **over) -> dict:
    """A published game (right option: 2) whose questions carry things nobody may get early."""
    quiz = await create(c, game(c, timer_seconds=seconds, **over))
    hidden = {"approved": True, "topic": "Topicword", "explanation": "Secret explanation",
              "origin": "from_material", "source_file": "filename.pdf", "source_type": "slide", "source_page": 3}
    rows = [question_row(quiz["id"], i, text=f"Question {i}?", options=["W", "X", "Y", "Z"], answer=2, **hidden)
            for i in range(mcq)]
    rows += [question_row(quiz["id"], mcq + i, type="short", text=f"Why {i}?", options=None, answer=None,
                          suggested_answer="SHA-answer", **hidden) for i in range(short)]
    await insert(*rows)
    return await act(c, quiz["id"], "publish")


async def host(c, quiz, action="", number=None, expect=200, method="POST", **kw):
    if number is not None:
        kw["json"] = {"number": number}
    return await call(c, method, f"{URL}/{quiz['id']}/game{'/' + action if action else ''}", expect, **kw)


async def start(c, quiz, expect=201, **kw):
    return await host(c, quiz, expect=expect, **kw)


async def seen_by_host(c, quiz, expect=200, **kw):
    return await host(c, quiz, method="GET", expect=expect, **kw)


async def student(c, method, quiz, path="", i=0, expect=200, **kw):
    kw = {"uid": c.student_user_ids[i], "role": "student", **kw}
    return await call(c, method, f"{MINE}/{quiz['id']}/game{path}", expect, **kw)


async def join(c, quiz, i=0, **kw):
    return await student(c, "POST", quiz, "/join", i, **kw)


async def seen(c, quiz, i=0, **kw):
    return await student(c, "GET", quiz, "", i, **kw)


async def answer(c, quiz, question_id, body, i=0, **kw):
    return await student(c, "PUT", quiz, f"/answers/{question_id}", i, json=body, **kw)


async def choose(c, quiz, question_id, option, i=0, **kw):
    return await answer(c, quiz, question_id, {"option_index": option}, i, **kw)


async def playing(c, players=1, release=True, **kw) -> tuple[dict, list[int]]:
    """A started game with players, at question 1; with its question ids."""
    quiz = await game_quiz(c, **kw)
    await start(c, quiz)
    for i in range(players):
        await join(c, quiz, i)
    if release:
        await host(c, quiz, "release", 1)
    return quiz, await quiz_ids(quiz["id"])


async def game_row(quiz) -> Game | None:
    async with AsyncSessionLocal() as s:
        return await s.scalar(select(Game).where(Game.quiz_id == quiz["id"]))


async def notes() -> list[Notification]:
    async with AsyncSessionLocal() as s:
        return list((await s.execute(select(Notification).where(Notification.event == "game.started")
                                     .order_by(Notification.user_id))).scalars())


def nothing_secret(*seen_states) -> None:
    for state in seen_states:
        raw = json.dumps(state).lower()
        for word in SECRETS:
            assert word not in raw, (word, raw)
        assert state["reveal"] is None


# ── starting ─────────────────────────────────────────────────────────────────

@db
async def test_start_opens_the_lobby_and_notifies_the_students(shino_class):
    c = shino_class
    quiz = await game_quiz(c)
    out = await start(c, quiz)
    created = await game_row(quiz)
    assert out == {
        "role": "lecturer", "game_id": created.id, "quiz_id": quiz["id"], "title": "Week 5", "course_code": "SH101",
        "phase": "lobby", "timer_seconds": 20, "speed_bonus": True, "question_count": 3, "current_number": None,
        "question_ends_at": None, "remaining_seconds": None, "server_time": NOW.isoformat(),
        "started_at": NOW.isoformat(), "ended_at": None, "auto_advance": False, "advance_at": None,
        "advance_seconds": None, "question": None, "reveal": None, "player_count": 0, "answered_count": 0}
    assert await seen_by_host(c, quiz) == out
    sent = await notes()
    assert [n.user_id for n in sent] == sorted(c.student_user_ids)
    assert (sent[0].title, sent[0].priority, sent[0].link) == (
        "Live quiz starting: Week 5", "urgent", f"/quizzes/{quiz['id']}/game")
    [log] = await audits("GAME_START")
    assert (log.actor_id, log.target_type, log.target_id) == (c.lecturer_user_id, "m6_game", str(created.id))
    assert json.loads(log.new_val) == {"quiz_id": quiz["id"], "title": "Week 5", "questions": 3}


@db
async def test_starting_again_goes_on_with_the_running_game(shino_class):
    c = shino_class
    quiz, _ = await playing(c)
    out = await start(c, quiz, expect=200)
    assert (out["phase"], out["current_number"], out["player_count"]) == ("question", 1, 1)
    assert await count(Game) == 1 and len(await notes()) == 4 and len(await audits("GAME_START")) == 1


@db
async def test_starting_twice_at_once_makes_one_game(shino_class):
    c = shino_class
    quiz = await game_quiz(c)

    async def one():
        async with c.client(c.lecturer_user_id, "lecturer") as api:
            return (await api.post(f"{URL}/{quiz['id']}/game")).status_code

    assert sorted(await asyncio.gather(*(one() for _ in range(4)))) == [200, 200, 200, 201]
    assert await count(Game) == 1 and len(await notes()) == 4


@db
async def test_only_an_open_published_game_can_be_started(shino_class, clock):     # noqa: F811
    c = shino_class
    draft = await create(c, game(c))
    assert "Publish" in (await start(c, draft, expect=409))["detail"]
    marks = await create(c, graded(c))
    assert "Only a game" in (await start(c, marks, expect=409))["detail"]
    later = await game_quiz(c, opens_at=(NOW + HOUR).isoformat(), closes_at=(NOW + 2 * HOUR).isoformat())
    assert "isn't open yet" in (await start(c, later, expect=409))["detail"]
    clock.now = NOW + 2 * HOUR
    assert "closed" in (await start(c, later, expect=409))["detail"]
    by_hand = await game_quiz(c)
    await act(c, by_hand["id"], "close")
    assert "closed" in (await start(c, by_hand, expect=409))["detail"]
    assert await count(Game) == 0 and await notes() == []
    clock.now = NOW + HOUR
    await start(c, later)


@db
async def test_a_game_is_played_once(shino_class):
    c = shino_class
    quiz, _ = await playing(c)
    await host(c, quiz, "end")
    assert "already been played" in (await start(c, quiz, expect=409))["detail"]
    for action in ("release", "reveal", "pause", "resume", "skip"):
        assert "over" in (await host(c, quiz, action, 1, expect=409))["detail"]


@db
async def test_only_approved_questions_are_asked(shino_class):
    c = shino_class
    quiz = await create(c, game(c))
    await insert(question_row(quiz["id"], 0, text="Not ready"), question_row(quiz["id"], 1, approved=True))
    await act(c, quiz["id"], "publish")
    assert (await start(c, quiz))["question_count"] == 1
    assert (await host(c, quiz, "release", 1))["question"]["text"] == "2+2?"


@db
async def test_nothing_works_before_the_start(shino_class):
    c = shino_class
    quiz = await game_quiz(c)
    question = (await quiz_ids(quiz["id"]))[0]
    await seen_by_host(c, quiz, expect=404)
    for action in ("release", "reveal", "pause", "resume", "skip"):
        await host(c, quiz, action, 1, expect=404)
    await host(c, quiz, "end", expect=404)
    await seen(c, quiz, expect=404)
    await join(c, quiz, expect=404)
    await choose(c, quiz, question, 0, expect=404)
    assert await count(QuizAttempt) == 0


# ── access (NFR-04) ──────────────────────────────────────────────────────────

@db
async def test_only_the_courses_lecturers_run_it(shino_class):
    c = shino_class
    quiz, _ = await playing(c)
    before = await game_row(quiz)
    for who in ({"uid": c.other_lecturer_user_id}, {"uid": c.student_user_ids[0], "role": "student"}):
        await start(c, quiz, expect=403, **who)
        await seen_by_host(c, quiz, expect=403, **who)
        for action in ("release", "reveal", "pause", "resume", "skip"):
            await host(c, quiz, action, 1, expect=403, **who)
        await host(c, quiz, "end", expect=403, **who)
    await seen_by_host(c, {"id": 999999}, expect=403)
    after = await game_row(quiz)
    assert (after.phase, after.updated_at) == (before.phase, before.updated_at)


@db
async def test_only_enrolled_students_play(shino_class):
    c = shino_class
    quiz, [q, *_] = await playing(c)
    for who in ({"uid": c.outsider_user_id}, {"uid": c.lecturer_user_id, "role": "lecturer"}):
        await seen(c, quiz, expect=403, **who)
        await join(c, quiz, expect=403, **who)
        await choose(c, quiz, q, 2, expect=403, **who)
    await join(c, {"id": 999999}, expect=403)
    async with AsyncSessionLocal() as s:
        await s.execute(delete(Enrollment).where(Enrollment.student_id == c.student_ids[0]))
        await s.commit()
    await choose(c, quiz, q, 2, expect=403)     # left the course meanwhile
    assert await count(QuizAttempt) == 1 and await count(QuizAnswer) == 0


@db
async def test_a_graded_quiz_is_not_played_this_way(shino_class):
    c = shino_class
    quiz = await create(c, graded(c))
    [q] = await insert(question_row(quiz["id"], approved=True))
    await act(c, quiz["id"], "publish")
    await seen_by_host(c, quiz, expect=409)
    await host(c, quiz, "end", expect=409)
    await join(c, quiz, expect=409)
    await seen(c, quiz, expect=409)
    await choose(c, quiz, q, 1, expect=409)


# ── releasing questions one at a time ────────────────────────────────────────

@db
async def test_release_shows_the_question_with_its_countdown(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c)
    clock.now += 5 * SEC
    shown = {"id": q, "number": 1, "type": "mcq", "text": "Question 0?",
             "options": [{"index": 0, "text": "W"}, {"index": 1, "text": "X"}, {"index": 2, "text": "Y"},
                         {"index": 3, "text": "Z"}]}
    mine, theirs = await seen(c, quiz), await seen_by_host(c, quiz)
    for state in (mine, theirs):
        assert (state["phase"], state["current_number"], state["question"]) == ("question", 1, shown)
        assert state["question_ends_at"] == (NOW + 20 * SEC).isoformat() and state["remaining_seconds"] == 15.0
    assert (mine["role"], mine["joined"], mine["points"], mine["answer"]) == ("student", True, 0, None)
    nothing_secret(mine, theirs)


@db
async def test_questions_come_one_at_a_time_in_order(shino_class):
    c = shino_class
    quiz, _ = await playing(c, mcq=2, release=False)
    await host(c, quiz, "release", 2, expect=409)
    await host(c, quiz, "reveal", 1, expect=409)
    await host(c, quiz, "release", 1)
    assert "Reveal or skip" in (await host(c, quiz, "release", 2, expect=409))["detail"]
    await host(c, quiz, "pause", 1)
    await host(c, quiz, "release", 2, expect=409)
    await host(c, quiz, "reveal", 1)
    assert (await host(c, quiz, "release", 2))["question"]["text"] == "Question 1?"
    await host(c, quiz, "reveal", 2)
    assert "last question" in (await host(c, quiz, "release", 3, expect=409))["detail"]
    assert (await seen_by_host(c, quiz))["phase"] == "revealed"


@db
@pytest.mark.parametrize("body", [{"number": 0}, {"number": -1}, {"number": "1"}, {"number": None},
                                  {"number": True}, {}, {"number": 1, "to": 2}])
async def test_the_question_meant_must_be_named(shino_class, body):
    c = shino_class
    quiz, _ = await playing(c, release=False)
    for action in ("release", "reveal", "pause", "resume", "skip"):
        await call(c, "POST", f"{URL}/{quiz['id']}/game/{action}", 422, json=body)
    assert (await game_row(quiz)).phase == "lobby"


@db
async def test_a_repeated_request_never_hits_the_next_question(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, _ = await playing(c)
    clock.now += 5 * SEC
    again = await host(c, quiz, "release", 1)
    assert (again["current_number"], again["remaining_seconds"]) == (1, 15.0)
    await host(c, quiz, "reveal", 1)
    assert (await host(c, quiz, "reveal", 1))["phase"] == "revealed"
    assert (await host(c, quiz, "release", 1))["phase"] == "revealed"
    await host(c, quiz, "release", 2)
    for action in ("release", "reveal", "skip", "pause", "resume"):
        assert "another question" in (await host(c, quiz, action, 1, expect=409))["detail"] or action == "release"
    state = await seen_by_host(c, quiz)
    assert (state["phase"], state["current_number"], state["remaining_seconds"]) == ("question", 2, 20.0)


@db
async def test_two_devices_releasing_at_once_release_one_question(shino_class):
    c = shino_class
    quiz, _ = await playing(c, release=False)

    async def one():
        async with c.client(c.lecturer_user_id, "lecturer") as api:
            return (await api.post(f"{URL}/{quiz['id']}/game/release", json={"number": 1})).status_code

    assert await asyncio.gather(*(one() for _ in range(5))) == [200] * 5
    assert (await seen_by_host(c, quiz))["current_number"] == 1


@db
async def test_shuffle_is_the_same_for_everyone_and_stays(shino_class, monkeypatch):
    c = shino_class
    import random
    monkeypatch.setattr(quiz_attempts, "_random", random.Random(3))
    quiz, questions = await playing(c, players=2, mcq=6, shuffle=True)
    first = await seen(c, quiz)
    assert await start(c, quiz, expect=200)
    for state in (await seen(c, quiz, 1), await seen_by_host(c, quiz), await seen(c, quiz)):
        assert state["question"] == first["question"]
    order = [first["question"]["id"]]
    options = [o["index"] for o in first["question"]["options"]]
    for n in range(2, 7):
        await host(c, quiz, "reveal", n - 1)
        order.append((await host(c, quiz, "release", n))["question"]["id"])
    assert sorted(order) == sorted(questions) and order != questions
    assert sorted(options) == [0, 1, 2, 3] and [o["text"] for o in first["question"]["options"]] == [
        "WXYZ"[i] for i in options]
    # answers and the split are by the question's own option index
    out = await choose(c, quiz, order[-1], 2)
    assert out["answer"]["option_index"] == 2
    assert (await host(c, quiz, "reveal", 6))["reveal"]["option_counts"] == [0, 0, 1, 0]


# ── the server's countdown ───────────────────────────────────────────────────

@db
async def test_the_time_is_up_at_the_deadline_itself(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c, players=2)
    clock.now = NOW + 20 * SEC - timedelta(milliseconds=1)
    await choose(c, quiz, q, 2)
    clock.now = NOW + 20 * SEC
    assert "time is over" in (await choose(c, quiz, q, 2, 1, expect=409))["detail"]
    [given] = await answers()
    assert given.option_index == 2


@db
async def test_a_late_answer_is_refused_however_late_the_sweep_is(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c)
    clock.now = NOW + HOUR
    await choose(c, quiz, q, 2, expect=409)
    assert (await game_row(quiz)).phase == "question" and await count(QuizAnswer) == 0      # nothing touched it


@db
@pytest.mark.parametrize("touch", ["student", "lecturer", "join", "start", "sweep"])
async def test_a_question_whose_time_is_up_is_revealed(shino_class, clock, touch):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c)
    await choose(c, quiz, q, 2)
    clock.now = NOW + 20 * SEC
    if touch == "sweep":
        assert await engine.sweep() == 1 and await engine.sweep() == 0
    else:
        await {"student": lambda: seen(c, quiz), "lecturer": lambda: seen_by_host(c, quiz),
               "join": lambda: join(c, quiz, 1), "start": lambda: start(c, quiz, expect=200)}[touch]()
    stored = await game_row(quiz)
    assert (stored.phase, stored.question_ends_at) == ("revealed", None)
    [given] = await answers()
    assert (given.correct, given.points) == (True, 200)
    state = await seen(c, quiz)
    assert state["phase"] == "revealed" and state["reveal"]["correct_option_index"] == 2


@db
async def test_the_sweep_leaves_everything_else(shino_class, clock):     # noqa: F811
    c = shino_class
    running, _ = await playing(c, seconds=60)
    paused, _ = await playing(c)
    await host(c, paused, "pause", 1)
    lobby, _ = await playing(c, release=False)
    over, _ = await playing(c)
    await host(c, over, "end")
    clock.now = NOW + 59 * SEC
    assert await engine.sweep() == 0
    assert [(await game_row(g)).phase for g in (running, paused, lobby, over)] == [
        "question", "paused", "lobby", "ended"]


@db
async def test_one_failing_game_doesnt_hold_up_the_others(shino_class, clock, monkeypatch):     # noqa: F811
    c = shino_class
    first, _ = await playing(c)
    second, _ = await playing(c)
    real = engine.reveal

    async def broken(s, row_, now):
        if row_.quiz_id == first["id"]:
            raise RuntimeError("bug")
        await real(s, row_, now)

    monkeypatch.setattr(engine, "reveal", broken)
    clock.now = NOW + 20 * SEC
    await engine.sweep()
    assert [(await game_row(g)).phase for g in (first, second)] == ["question", "revealed"]


@db
async def test_acting_on_a_question_whose_time_is_up(shino_class, clock):     # noqa: F811
    """The lecturer presses a moment too late: the question is over already."""
    c = shino_class
    quiz, _ = await playing(c)
    clock.now = NOW + 20 * SEC
    await host(c, quiz, "pause", 1, expect=409)
    await host(c, quiz, "resume", 1, expect=409)
    await host(c, quiz, "skip", 1, expect=409)
    assert (await host(c, quiz, "reveal", 1))["phase"] == "revealed"
    quiz, _ = await playing(c)
    clock.now += 20 * SEC
    assert (await host(c, quiz, "release", 2))["current_number"] == 2


@db
async def test_the_next_question_has_its_whole_time(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [_, q2, _] = await playing(c)
    clock.now += 5 * SEC
    await host(c, quiz, "reveal", 1)
    clock.now += 300 * SEC
    state = await host(c, quiz, "release", 2)
    assert (state["remaining_seconds"], state["question_ends_at"]) == (
        20.0, (NOW + 325 * SEC).isoformat())
    clock.now += 19 * SEC
    await choose(c, quiz, q2, 2)


# ── pause and resume ─────────────────────────────────────────────────────────

@db
async def test_a_pause_stops_the_countdown_and_the_answers(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c)
    clock.now = NOW + 5 * SEC
    state = await host(c, quiz, "pause", 1)
    assert (state["phase"], state["remaining_seconds"], state["question_ends_at"]) == ("paused", 15.0, None)
    clock.now = NOW + 500 * SEC
    assert await engine.sweep() == 0
    mine = await seen(c, quiz)
    assert (mine["phase"], mine["remaining_seconds"]) == ("paused", 15.0)
    assert mine["question"]["id"] == q
    nothing_secret(mine)
    assert "paused" in (await choose(c, quiz, q, 2, expect=409))["detail"]
    assert (await host(c, quiz, "pause", 1))["remaining_seconds"] == 15.0       # again: nothing happens
    state = await host(c, quiz, "resume", 1)
    assert (state["phase"], state["remaining_seconds"]) == ("question", 15.0)
    clock.now += 5 * SEC
    assert (await host(c, quiz, "resume", 1))["remaining_seconds"] == 10.0
    out = await choose(c, quiz, q, 2)
    assert out["answer"]["option_index"] == 2
    clock.now += 10 * SEC
    state = await seen(c, quiz)
    # the bonus is of the question's own time, not of the pause: 10 of 20 seconds were left
    assert (state["phase"], state["points"]) == ("revealed", 150)


@db
async def test_a_pause_at_the_last_moment_keeps_some_time(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, _ = await playing(c)
    clock.now = NOW + 20 * SEC - timedelta(microseconds=10)
    assert (await host(c, quiz, "pause", 1))["remaining_seconds"] == 0.001
    assert (await host(c, quiz, "resume", 1))["phase"] == "question"


@db
async def test_only_a_running_question_can_be_paused(shino_class):
    c = shino_class
    quiz, _ = await playing(c, release=False)
    await host(c, quiz, "pause", 1, expect=409)
    await host(c, quiz, "release", 1)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "pause", 1, expect=409)
    await host(c, quiz, "resume", 1, expect=409)
    await host(c, quiz, "release", 2)
    await host(c, quiz, "skip", 2)
    await host(c, quiz, "pause", 2, expect=409)
    await host(c, quiz, "resume", 2, expect=409)


# ── joining ──────────────────────────────────────────────────────────────────

@db
async def test_join(shino_class):
    c = shino_class
    quiz = await game_quiz(c)
    await start(c, quiz)
    before = await seen(c, quiz)
    assert (before["joined"], before["phase"], before["points"]) == (False, "lobby", 0)
    out = await join(c, quiz)
    assert out == {**before, "joined": True}
    assert await join(c, quiz) == out and await count(QuizAttempt) == 1
    stored = await row(quiz["id"], c.student_ids[0])
    assert (stored.status, stored.started_at, stored.ends_at) == ("in_progress", NOW, None)
    await join(c, quiz, 1)
    assert (await seen_by_host(c, quiz))["player_count"] == 2


@db
async def test_joining_twice_at_once(shino_class):
    c = shino_class
    quiz, _ = await playing(c, players=0)

    async def one():
        async with c.client(c.student_user_ids[0], "student") as api:
            return (await api.post(f"{MINE}/{quiz['id']}/game/join")).status_code

    assert await asyncio.gather(*(one() for _ in range(4))) == [200] * 4
    assert await count(QuizAttempt) == 1


@db
async def test_a_late_joiner_enters_at_the_current_question(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q1, q2, q3] = await playing(c)
    await choose(c, quiz, q1, 2)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    clock.now += 8 * SEC
    out = await join(c, quiz, 1)
    assert (out["phase"], out["current_number"], out["remaining_seconds"], out["points"]) == ("question", 2, 12.0, 0)
    assert out["question"]["id"] == q2
    await choose(c, quiz, q1, 2, 1, expect=409)     # it's over
    await choose(c, quiz, q3, 2, 1, expect=409)     # it's still to come
    await choose(c, quiz, q2, 2, 1)
    await host(c, quiz, "reveal", 2)
    assert (await seen(c, quiz, 1))["points"] == BASE + 60      # 12 of 20 seconds left
    late = await join(c, quiz, 2)                               # joins between the questions
    assert (late["phase"], late["answer"], late["points"]) == ("revealed", None, 0)


@db
async def test_someone_who_lost_the_connection_is_back_where_the_game_is(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c)
    await choose(c, quiz, q, 1)
    clock.now += 5 * SEC
    for state in (await seen(c, quiz), await join(c, quiz)):
        assert state["answer"] == {"option_index": 1, "answer_text": None, "pending": None, "correct": None,
                                   "points": None}
        assert (state["question"]["id"], state["remaining_seconds"]) == (q, 15.0)


@db
async def test_without_joining_there_is_no_question(shino_class):
    c = shino_class
    quiz, [q, *_] = await playing(c)
    state = await seen(c, quiz, 1)
    assert (state["joined"], state["phase"], state["question"], state["answer"]) == (False, "question", None, None)
    assert "Join" in (await choose(c, quiz, q, 2, 1, expect=409))["detail"]
    await host(c, quiz, "reveal", 1)
    nothing_secret(await seen(c, quiz, 1))


@db
async def test_nobody_joins_a_game_that_is_over(shino_class):
    c = shino_class
    quiz, _ = await playing(c)
    await host(c, quiz, "end")
    assert "over" in (await join(c, quiz, 1, expect=409))["detail"]
    assert (await seen(c, quiz, 1))["joined"] is False
    assert await count(QuizAttempt) == 1


# ── answering ────────────────────────────────────────────────────────────────

@db
async def test_the_first_answer_stands(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c)
    out = await choose(c, quiz, q, 1)
    assert out["answer"]["option_index"] == 1
    clock.now += 3 * SEC
    assert "already answered" in (await choose(c, quiz, q, 2, expect=409))["detail"]
    again = await choose(c, quiz, q, 1)
    assert again["answer"] == out["answer"]
    [given] = await answers()
    assert (given.option_index, given.answered_at, given.points_possible) == (1, NOW, 200)
    assert given.correct is given.score is given.points is None
    # the answer reached the server, the reply was lost: the app may repeat it after the time too (NFR-54)
    clock.now += 60 * SEC
    await engine.sweep()
    assert (await choose(c, quiz, q, 1))["phase"] == "revealed"
    await choose(c, quiz, q, 2, expect=409)
    assert await count(QuizAnswer) == 1


@db
async def test_answering_twice_at_once_counts_once(shino_class):
    c = shino_class
    quiz, [q, *_] = await playing(c)

    async def one(option):
        async with c.client(c.student_user_ids[0], "student") as api:
            r = await api.put(f"{MINE}/{quiz['id']}/game/answers/{q}", json={"option_index": option})
            return r.status_code, option

    got = await asyncio.gather(*(one(o) for o in (0, 1, 2, 3)))
    [given] = await answers()
    assert sorted(got) == sorted((200 if o == given.option_index else 409, o) for o in (0, 1, 2, 3))


@db
async def test_a_whole_class_answers_at_once(shino_class):
    c = shino_class
    quiz, [q, *_] = await playing(c, players=4)
    await asyncio.gather(*(choose(c, quiz, q, i % 4, i) for i in range(4)))
    assert (await seen_by_host(c, quiz))["answered_count"] == 4
    assert (await host(c, quiz, "reveal", 1))["reveal"]["option_counts"] == [1, 1, 1, 1]


@db
async def test_answers_at_the_moment_of_the_reveal_are_graded_or_refused(shino_class):
    """Never stored ungraded, whoever comes first."""
    c = shino_class
    quiz, [q, *_] = await playing(c, players=4)

    async def one(i):
        async with c.client(c.student_user_ids[i], "student") as api:
            return (await api.put(f"{MINE}/{quiz['id']}/game/answers/{q}", json={"option_index": 2})).status_code

    *codes, _ = await asyncio.gather(*(one(i) for i in range(4)), host(c, quiz, "reveal", 1))
    given = await answers()
    assert set(codes) <= {200, 409} and len(given) == codes.count(200)
    assert all(a.correct is True and a.points == 200 for a in given)


@db
async def test_ending_while_students_join_and_answer(shino_class):
    """No deadlock, and no attempt is left running."""
    c = shino_class
    quiz, [q, *_] = await playing(c, players=2)

    async def send(method, path, i, body=None):
        async with c.client(c.student_user_ids[i], "student") as api:
            return (await api.request(method, f"{MINE}/{quiz['id']}/game{path}", json=body)).status_code

    codes = await asyncio.wait_for(asyncio.gather(
        send("PUT", f"/answers/{q}", 0, {"option_index": 2}), send("PUT", f"/answers/{q}", 1, {"option_index": 2}),
        send("POST", "/join", 2), send("POST", "/join", 3), act(c, quiz["id"], "close")), 15)
    assert set(codes[:4]) <= {200, 409}
    assert await answers() == []
    async with AsyncSessionLocal() as s:
        assert set((await s.scalars(select(QuizAttempt.status))).all()) == {"submitted"}


@db
async def test_bad_answers(shino_class):
    c = shino_class
    quiz, [q, _, short] = await playing(c, mcq=2, short=1)
    for body in ({}, {"option_index": None}, {"option_index": 4}, {"option_index": -1}, {"text": "Y"},
                 {"option_index": "2"}, {"option_index": 2, "correct": True}):
        await answer(c, quiz, q, body, expect=422)
    for unknown in (999999, 2**40):
        await choose(c, quiz, unknown, 2, expect=409)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    await host(c, quiz, "reveal", 2)
    await host(c, quiz, "release", 3)
    for body in ({"option_index": 0}, {"text": "   "}, {"text": "x" * 2001}):
        await answer(c, quiz, short, body, expect=422)
    assert await count(QuizAnswer) == 0
    out = await answer(c, quiz, short, {"text": "  because  "})
    assert out["answer"]["answer_text"] == "because"
    assert (await answer(c, quiz, short, {"text": "because "}))["answer"]["answer_text"] == "because"
    await answer(c, quiz, short, {"text": "other"}, expect=409)


@db
async def test_a_question_of_another_game_cant_be_answered(shino_class):
    c = shino_class
    quiz, _ = await playing(c)
    _, [other, *_] = await playing(c)
    await choose(c, quiz, other, 2, expect=409)
    assert await count(QuizAnswer) == 0


@db
@pytest.mark.parametrize("phase", ["lobby", "revealed", "skipped", "ended"])
async def test_only_a_running_question_takes_answers(shino_class, phase):
    c = shino_class
    quiz, [q, *_] = await playing(c, release=phase != "lobby")
    if phase == "ended":
        await host(c, quiz, "end")
    elif phase != "lobby":
        await host(c, quiz, {"revealed": "reveal", "skipped": "skip"}[phase], 1)
    await choose(c, quiz, q, 2, expect=409)
    assert (await game_row(quiz)).phase == phase and await count(QuizAnswer) == 0


# ── the reveal (FR-611, NFR-41) ──────────────────────────────────────────────

@db
async def test_the_reveal(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c, players=4)
    await choose(c, quiz, q, 2, 0)
    clock.now += 10 * SEC
    await choose(c, quiz, q, 0, 1)
    await choose(c, quiz, q, 0, 2)
    theirs = await host(c, quiz, "reveal", 1)
    reveal = {"correct_option_index": 2, "suggested_answer": None, "explanation": "Secret explanation",
              "option_counts": [2, 0, 1, 0], "answered_count": 3, "correct_count": 1, "incorrect_count": 2,
              "pending_count": 0}
    assert theirs["reveal"] == reveal and theirs["question"]["id"] == q
    for i, given, points in [(0, {"option_index": 2, "correct": True, "points": 200}, 200),
                             (1, {"option_index": 0, "correct": False, "points": 0}, 0)]:
        mine = await seen(c, quiz, i)
        assert mine["reveal"] == reveal and mine["points"] == points
        assert mine["answer"] == {"answer_text": None, "pending": False, **given}
    mine = await seen(c, quiz, 3)
    assert mine["reveal"] == reveal and (mine["answer"], mine["points"]) == (None, 0)
    stored = [(a.correct, float(a.score), a.graded_by, a.graded_at, a.points) for a in await answers()]
    at = NOW + 10 * SEC
    assert stored == [(True, 1.0, "auto", at, 200), (False, 0.0, "auto", at, 0), (False, 0.0, "auto", at, 0)]


@db
async def test_the_answer_is_never_sent_early(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, q2, _] = await playing(c, players=2, release=False)
    states = [await seen(c, quiz), await seen_by_host(c, quiz), await host(c, quiz, "release", 1)]
    states += [await choose(c, quiz, q, 2), await choose(c, quiz, q, 0, 1)]
    states += [await seen(c, quiz), await seen(c, quiz, 1), await seen_by_host(c, quiz), await join(c, quiz)]
    states += [await host(c, quiz, "pause", 1), await seen(c, quiz), await host(c, quiz, "resume", 1)]
    nothing_secret(*states)
    # nor whether the student was right, nor how the class answered
    for state in states:
        if state.get("answer"):
            assert state["answer"]["correct"] is state["answer"]["points"] is state["answer"]["pending"] is None
        assert state.get("points", 0) == 0 and "option_counts" not in json.dumps(state)
    assert (await cards(c))[0]["state"] == "open"
    await host(c, quiz, "reveal", 1)
    assert (await seen(c, quiz))["points"] == 200
    # the next question hides everything again
    nothing_secret(await host(c, quiz, "release", 2), await seen(c, quiz))
    clock.now += 19 * SEC
    nothing_secret(await choose(c, quiz, q2, 2), await seen(c, quiz, 1))
    await host(c, quiz, "skip", 2)
    nothing_secret(await seen(c, quiz), await seen_by_host(c, quiz))


@db
async def test_a_student_gets_nothing_of_the_others(shino_class):
    c = shino_class
    quiz, [q, *_] = await playing(c, players=3)
    await choose(c, quiz, q, 1, 1)
    mine = await seen(c, quiz)
    assert "answered_count" not in json.dumps(mine) and "player_count" not in mine
    await host(c, quiz, "reveal", 1)
    raw = json.dumps(await seen(c, quiz)) + json.dumps(await seen_by_host(c, quiz))
    for word in ("Shino Student", "SH000", "student_id", "user_id"):
        assert word not in raw


def test_the_states_have_exactly_the_documented_fields():
    """A field added here reaches phones and the projector: check NFR-41 first."""
    assert set(GameQuestionOut.model_fields) == {"id", "number", "type", "text", "options"}
    shared = {"game_id", "quiz_id", "title", "course_code", "phase", "timer_seconds", "speed_bonus",
              "question_count", "current_number", "question_ends_at", "remaining_seconds", "server_time",
              "started_at", "ended_at", "auto_advance", "advance_at", "advance_seconds", "question", "reveal", "role"}
    assert set(GameStudentOut.model_fields) == shared | {"joined", "points", "answer"}
    assert set(GameLecturerOut.model_fields) == shared | {"player_count", "answered_count"}
    assert set(GAME_PHASES) == {"lobby", "question", "paused", "revealed", "skipped", "ended"}


# ── points (FR-612, NFR-50) ──────────────────────────────────────────────────

@pytest.mark.parametrize(("seconds", "left", "points"), [
    (20, 20.0, 200), (20, 15.0, 175), (20, 10.0, 150), (20, 5.0, 125), (20, 0.2, 101), (20, 0.199, 100),
    (20, 0.000001, 100), (30, 10.0, 133), (30, 20.0, 166), (600, 599.999, 199), (5, 4.95, 199), (20, 25.0, 200),
])
def test_points_by_hand(seconds, left, points):
    quiz = Quiz(timer_seconds=seconds, speed_bonus=True)
    assert engine.points_possible(quiz, timedelta(seconds=left)) == points
    quiz.speed_bonus = False
    assert engine.points_possible(quiz, timedelta(seconds=left)) == 100


def test_the_points_are_settings(monkeypatch):
    monkeypatch.setattr(settings, "QUIZ_GAME_BASE_POINTS", 500)
    monkeypatch.setattr(settings, "QUIZ_GAME_SPEED_POINTS", 300)
    quiz = Quiz(timer_seconds=20, speed_bonus=True)
    assert engine.points_possible(quiz, timedelta(seconds=10)) == 650


@db
@pytest.mark.parametrize(("bonus", "totals"), [(True, [350, 160, 100 + 100 + 5]), (False, [200, 100, 200])])
async def test_a_game_by_hand(shino_class, clock, bonus, totals):     # noqa: F811
    """Three players, two questions of 20 s: (seconds taken, option) per question."""
    c = shino_class
    quiz, questions = await playing(c, players=3, mcq=2, speed_bonus=bonus, release=False)
    given = [[(0, 2), (10, 2)], [(8, 2), (3, 1)], [(19, 2), (20 - 0.000001, 2)]]
    for number, q in enumerate(questions, start=1):
        asked = clock.now
        assert (await host(c, quiz, "release", number))["speed_bonus"] is bonus
        for after, i, option in sorted((g[number - 1][0], i, g[number - 1][1]) for i, g in enumerate(given)):
            clock.now = asked + timedelta(seconds=after)
            await choose(c, quiz, q, option, i)
        clock.now = asked + 20 * SEC
        await engine.sweep()
    assert [(await seen(c, quiz, i))["points"] for i in range(3)] == totals
    await host(c, quiz, "end")
    assert [(await seen(c, quiz, i))["points"] for i in range(3)] == totals


# ── skip ─────────────────────────────────────────────────────────────────────

@db
@pytest.mark.parametrize("paused", [False, True])
async def test_a_skipped_question_counts_for_nothing(shino_class, clock, paused):     # noqa: F811
    c = shino_class
    quiz, [q, q2, _] = await playing(c)
    await choose(c, quiz, q, 2)
    if paused:
        await host(c, quiz, "pause", 1)
    state = await host(c, quiz, "skip", 1)
    assert (state["phase"], state["current_number"], state["question"], state["reveal"]) == ("skipped", 1, None, None)
    assert (await host(c, quiz, "skip", 1))["phase"] == "skipped"
    mine = await seen(c, quiz)
    assert (mine["phase"], mine["points"], mine["answer"]) == ("skipped", 0, None)
    assert "skipped" in (await host(c, quiz, "reveal", 1, expect=409))["detail"]
    assert await count(QuizAnswer) == 0
    clock.now += HOUR
    assert await engine.sweep() == 0
    await host(c, quiz, "release", 2)
    await choose(c, quiz, q2, 2)
    await host(c, quiz, "reveal", 2)
    assert (await seen(c, quiz))["points"] == 200


@db
async def test_skipping_drops_only_that_questions_answers(shino_class):
    c = shino_class
    quiz, [q, q2, _] = await playing(c)
    other, [theirs, *_] = await playing(c)
    await choose(c, other, theirs, 2)
    await choose(c, quiz, q, 2)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    await choose(c, quiz, q2, 2)
    await host(c, quiz, "skip", 2)
    assert sorted(a.question_id for a in await answers()) == sorted([q, theirs])
    assert (await seen(c, quiz))["points"] == 200


@db
async def test_a_revealed_question_cant_be_skipped(shino_class):
    c = shino_class
    quiz, [q, *_] = await playing(c)
    await choose(c, quiz, q, 2)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "skip", 1, expect=409)
    assert await count(QuizAnswer) == 1


# ── the end ──────────────────────────────────────────────────────────────────

@db
async def test_the_end_submits_the_players_and_closes_the_quiz(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c, players=2)
    await choose(c, quiz, q, 2)
    await host(c, quiz, "reveal", 1)
    assert (await row(quiz["id"], c.student_ids[0])).status == "in_progress"       # not before the end
    clock.now += 5 * SEC
    out = await host(c, quiz, "end")
    assert (out["phase"], out["ended_at"], out["question"], out["reveal"], out["player_count"]) == (
        "ended", clock.now.isoformat(), None, None, 2)
    for i in range(2):
        stored = await row(quiz["id"], c.student_ids[i])
        assert (stored.status, stored.submitted_at, stored.auto_submitted) == ("submitted", clock.now, False)
    assert (await get(c, quiz["id"]))["status"] == "closed"
    assert [(await cards(c, i))[0]["state"] for i in (0, 2)] == ["attempted", "closed"]
    mine = await seen(c, quiz)
    assert (mine["phase"], mine["points"], mine["joined"]) == ("ended", 200, True)
    [log] = await audits("GAME_END")
    assert (log.actor_id, log.target_id) == (c.lecturer_user_id, str(out["game_id"]))
    assert json.loads(log.old_val) == {"phase": "revealed", "question": 1}
    clock.now += HOUR
    again = await host(c, quiz, "end")
    assert again["ended_at"] == out["ended_at"] and len(await audits("GAME_END")) == 1


@db
@pytest.mark.parametrize("paused", [False, True])
async def test_a_question_cut_off_by_the_end_counts_for_nothing(shino_class, paused):
    c = shino_class
    quiz, [q, q2, _] = await playing(c, players=2)
    await choose(c, quiz, q, 2)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    await choose(c, quiz, q2, 2)
    if paused:
        await host(c, quiz, "pause", 2)
    await host(c, quiz, "end")
    assert [a.question_id for a in await answers()] == [q]
    assert (await seen(c, quiz))["points"] == 200
    stored = await game_row(quiz)
    assert (stored.question_ends_at, stored.paused_left_ms) == (None, None)


@db
async def test_a_question_whose_time_was_up_counts_at_the_end(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c)
    await choose(c, quiz, q, 2)
    clock.now += 20 * SEC       # nothing has revealed it yet
    await host(c, quiz, "end")
    [given] = await answers()
    assert (given.correct, given.points) == (True, 200)


@db
async def test_a_game_can_be_ended_from_the_lobby(shino_class):
    c = shino_class
    quiz, _ = await playing(c, release=False)
    assert (await host(c, quiz, "end"))["phase"] == "ended"
    assert (await row(quiz["id"], c.student_ids[0])).status == "submitted"


@db
async def test_closing_the_quiz_ends_its_game(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c)
    await choose(c, quiz, q, 2)
    clock.now += 20 * SEC
    out = await act(c, quiz["id"], "close")
    assert out["status"] == "closed" and await get(c, quiz["id"]) == out
    assert (await game_row(quiz)).phase == "ended"
    assert (await row(quiz["id"], c.student_ids[0])).status == "submitted"
    assert [a.points for a in await answers()] == [200]
    [log] = await audits("QUIZ_CLOSE")
    assert json.loads(log.old_val) == {"status": "published"}


@db
async def test_a_running_game_outlives_the_closing_time(shino_class, clock):     # noqa: F811
    """The closing time says until when a game can be started; the lecturer ends it."""
    c = shino_class
    quiz, [q, *_] = await playing(c, release=False, closes_at=(NOW + HOUR).isoformat())
    clock.now = NOW + HOUR
    assert [(await cards(c, i))[0]["state"] for i in (0, 1)] == ["open", "open"]
    await join(c, quiz, 1)
    await host(c, quiz, "release", 1)
    await choose(c, quiz, q, 2, 1)
    await host(c, quiz, "end")
    assert [(await cards(c, i))[0]["state"] for i in (0, 2)] == ["attempted", "closed"]


@db
async def test_unpublishing(shino_class):
    c = shino_class
    quiz, _ = await playing(c, players=0)
    assert "End the game" in (await act(c, quiz["id"], "unpublish", expect=409))["detail"]
    await host(c, quiz, "end")
    await act(c, quiz["id"], "unpublish")       # nobody played it
    assert await count(Game) == 0
    await act(c, quiz["id"], "publish")
    await start(c, quiz)
    await join(c, quiz)
    await host(c, quiz, "end")
    await act(c, quiz["id"], "unpublish", expect=409)
    await patch(c, quiz["id"], {"title": "New"}, expect=409)
    await remove_quiz(c, quiz["id"], expect=409)
    assert await count(Game) == 1


@db
async def test_a_game_left_alone_is_ended(shino_class, clock, monkeypatch):     # noqa: F811
    c = shino_class
    monkeypatch.setattr(settings, "QUIZ_GAME_IDLE_SECONDS", 7200)
    quiz, [q, *_] = await playing(c)
    await choose(c, quiz, q, 2)
    await host(c, quiz, "reveal", 1)
    used, _ = await playing(c)
    clock.now = NOW + 2 * HOUR - SEC
    await engine.sweep()
    assert [(await game_row(g)).phase for g in (quiz, used)] == ["revealed", "revealed"]
    clock.now = NOW + 2 * HOUR
    assert await engine.sweep() == 1
    assert [(await game_row(g)).phase for g in (quiz, used)] == ["ended", "revealed"]
    assert (await row(quiz["id"], c.student_ids[0])).status == "submitted"
    assert (await get(c, quiz["id"]))["status"] == "closed"
    monkeypatch.setattr(settings, "QUIZ_GAME_IDLE_SECONDS", 0)
    clock.now += 10 * HOUR
    assert await engine.sweep() == 0 and (await game_row(used)).phase == "revealed"


# ── short answers ────────────────────────────────────────────────────────────

@db
async def test_short_answers_are_graded_after_the_reveal_and_earn_points(shino_class, clock, grader):     # noqa: F811
    c = shino_class
    quiz, [q] = await playing(c, players=3, mcq=0, short=1)
    nothing_secret(await answer(c, quiz, q, {"text": "0.5 half"}))
    clock.now += 10 * SEC
    await answer(c, quiz, q, {"text": "0.4 not"}, 1)
    await quiz_grading.grade_pending()
    assert grader.calls == []                   # not while the question runs
    nothing_secret(await seen(c, quiz))
    state = await host(c, quiz, "reveal", 1)
    assert state["reveal"] == {
        "correct_option_index": None, "suggested_answer": "SHA-answer", "explanation": "Secret explanation",
        "option_counts": None, "answered_count": 2, "correct_count": 0, "incorrect_count": 0, "pending_count": 2}
    mine = await seen(c, quiz)
    assert mine["answer"] == {"option_index": None, "answer_text": "0.5 half", "pending": True, "correct": None,
                              "points": None}
    await quiz_grading.grade_pending()
    assert [(float(a.score), a.correct, a.points, a.graded_by) for a in await answers()] == [
        (0.5, True, 200, "ai"), (0.4, False, 0, "ai")]
    mine = await seen(c, quiz)
    assert (mine["points"], mine["answer"]["points"], mine["answer"]["pending"]) == (200, 200, False)
    assert (mine["reveal"]["correct_count"], mine["reveal"]["incorrect_count"]) == (1, 1)
    await quiz_grading.grade_pending()
    assert len(grader.calls) == 2


@db
async def test_the_game_goes_on_when_the_ai_is_down(shino_class, clock, grader):     # noqa: F811
    c = shino_class
    quiz, [q, q2] = await playing(c, mcq=0, short=2)
    await answer(c, quiz, q, {"text": "down"})
    await host(c, quiz, "reveal", 1)
    assert await quiz_grading.grade_pending() is False
    await host(c, quiz, "release", 2)
    await answer(c, quiz, q2, {"text": "1 yes"})
    await host(c, quiz, "end")                  # the second one was cut off
    assert [(a.question_id, a.points) for a in await answers()] == [(q, None)]
    async with AsyncSessionLocal() as s:
        await s.execute(update(QuizAnswer).values(text="1 yes"))
        await s.commit()
    clock.now += HOUR
    assert await quiz_grading.grade_pending() is True       # also after the end
    assert (await seen(c, quiz))["points"] == 200


@db
async def test_grading_a_graded_quiz_gives_no_points(shino_class, grader):     # noqa: F811
    from tests.test_quiz_attempts import quiz_with, save, start as begin, submit
    c = shino_class
    quiz = await quiz_with(c, mcq=1, short=1)
    await begin(c, quiz["id"])
    first, second = await quiz_ids(quiz["id"])
    await save(c, quiz["id"], first, {"option_index": 2})
    await save(c, quiz["id"], second, {"text": "1 yes"})
    await submit(c, quiz["id"])
    await quiz_grading.grade_pending()
    assert [(float(a.score), a.points, a.points_possible) for a in await answers()] == [(1.0, None, None)] * 2


@db
async def test_a_failing_listener_doesnt_undo_the_grades(shino_class, grader, monkeypatch):     # noqa: F811
    c = shino_class
    quiz, [q] = await playing(c, mcq=0, short=1)
    await answer(c, quiz, q, {"text": "1 yes"})
    await host(c, quiz, "reveal", 1)

    async def broken(ids):
        raise RuntimeError("bug")

    monkeypatch.setattr(quiz_grading, "on_graded", [broken])
    assert await quiz_grading.grade_pending() is True
    assert [a.points for a in await answers()] == [200] and len(grader.calls) == 1


# ── what other modules read (S44, S46, S47) ──────────────────────────────────

@db
async def test_the_read_interface_of_a_real_game(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q1, q2, q3] = await playing(c, players=2)
    await choose(c, quiz, q1, 2)
    await choose(c, quiz, q1, 0, 1)
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    await choose(c, quiz, q2, 2)
    await host(c, quiz, "skip", 2)
    await host(c, quiz, "release", 3)
    await choose(c, quiz, q3, 0)
    await host(c, quiz, "reveal", 3)

    async def ask(name, *args, **kw):
        async with AsyncSessionLocal() as s:
            return await getattr(quiz_read, name)(s, *args, **kw)

    assert await ask("course_answers", c.course_id) == []       # it is still being played
    assert await ask("course_game_participation", c.course_id) == []
    assert await ask("has_active_graded_attempt", c.student_ids[0], c.course_id) is False
    clock.now += HOUR
    await host(c, quiz, "end")
    got = await ask("student_answers", c.student_ids[0], audience="student")
    assert [(a.quiz_type, a.question_number, a.correct, a.score, a.option_index) for a in got] == [
        ("game", 1, True, 1.0, 2), ("game", 3, False, 0.0, 0)]
    parts = await ask("course_game_participation", c.course_id)
    assert [(p.played, p.questions_asked, p.questions_answered, p.correct_count) for p in parts] == [
        (True, 2, 2, 1), (True, 2, 1, 0), (False, 2, 0, 0), (False, 2, 0, 0)]
    assert {p.date for p in parts} == {NOW.date()}
    [topic] = await ask("student_topic_results", c.student_ids[0], audience="student")
    assert (topic.topic, topic.question_count, topic.correct_count) == ("Topicword", 2, 1)


@db
async def test_the_graded_sweep_and_release_leave_games_alone(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, _ = await playing(c, release=False, closes_at=(NOW + HOUR).isoformat())
    clock.now = NOW + 2 * HOUR
    assert await quiz_timer.sweep() == 0 and await quiz_release.release_due() == 0
    assert (await row(quiz["id"], c.student_ids[0])).status == "in_progress"


# ── the table ────────────────────────────────────────────────────────────────

@db
@pytest.mark.parametrize("bad", [
    {"phase": "waiting"}, {"position": 0}, {"position": -2}, {"question_ends_at": NOW}, {"paused_left_ms": 5},
    {"ended_at": NOW}, {"phase": "ended"}, {"phase": "question", "position": 0}, {"phase": "paused", "position": 0},
    {"phase": "paused", "position": 0, "paused_left_ms": 0}, {"phase": "revealed"},
])
async def test_the_table_refuses_impossible_games(shino_class, bad):
    quiz = await game_quiz(shino_class)
    with pytest.raises(IntegrityError):
        await insert(Game(**{"quiz_id": quiz["id"], "phase": "lobby", "position": -1, "layout": [],
                             "started_at": NOW, "updated_at": NOW, **bad}))


@db
@pytest.mark.parametrize("bad", [{"points": 5}, {"points": 101, "points_possible": 100},
                                 {"points": -1, "points_possible": 100}])
async def test_the_table_refuses_impossible_points(shino_class, bad):
    quiz, [q, *_] = await playing(shino_class)
    attempt = await row(quiz["id"], shino_class.student_ids[0])
    with pytest.raises(IntegrityError):
        await insert(QuizAnswer(attempt_id=attempt.id, question_id=q, option_index=1, answered_at=NOW, **bad))


@db
async def test_the_table_has_one_game_per_quiz_and_goes_with_it(shino_class):
    quiz, _ = await playing(shino_class)
    with pytest.raises(IntegrityError):
        await insert(Game(quiz_id=quiz["id"], phase="lobby", position=-1, layout=[], started_at=NOW, updated_at=NOW))
    async with AsyncSessionLocal() as s:
        await s.execute(text("DELETE FROM m6_quizzes"))
        await s.commit()
    assert await count(Game) == 0


# ── the loop ─────────────────────────────────────────────────────────────────

async def test_the_loop_survives_errors_and_can_be_off(monkeypatch):
    runs, sleeps = [], []

    async def work():
        runs.append(1)
        if len(runs) == 1:
            raise RuntimeError("db down")
        return 0

    async def fake_sleep(seconds):
        sleeps.append(seconds)
        if len(sleeps) == 2:
            raise asyncio.CancelledError

    monkeypatch.setattr(engine, "sweep", work)
    monkeypatch.setattr(engine, "_sleep", fake_sleep)
    monkeypatch.setattr(settings, "QUIZ_SWEEP_SECONDS", 1)
    with pytest.raises(asyncio.CancelledError):
        await engine.game_sweep_loop()
    assert len(runs) == 2 and sleeps == [1, 1]
    monkeypatch.setattr(settings, "QUIZ_SWEEP_SECONDS", 0)
    await engine.game_sweep_loop()
    assert len(runs) == 2


# ── the websocket ────────────────────────────────────────────────────────────

class GameWS(WSClient):
    def __init__(self, quiz, token):
        super().__init__(0, token)
        self.path = f"/quizzes/{quiz['id']}/game/ws"

    async def state(self) -> dict:
        msg = await self.recv()
        assert msg.pop("type") == "state", msg
        return msg

    async def nothing(self) -> None:
        assert await self.drain() == []


def as_host(c, quiz):
    return GameWS(quiz, create_access_token(c.lecturer_user_id, "lecturer"))


def as_student(c, quiz, i=0):
    return GameWS(quiz, create_access_token(c.student_user_ids[i], "student"))


async def refused(quiz, token) -> int:
    async with GameWS(quiz, token) as ws:
        with pytest.raises(Closed) as exc:
            await ws.recv()
    return exc.value.code


@db
async def test_only_the_lecturer_and_enrolled_students_connect(shino_class):
    c = shino_class
    quiz, _ = await playing(c)
    me = c.student_user_ids[0]
    for token in (None, "", "junk", create_refresh_token(me), create_access_token(me, "lecturer"),
                  create_access_token(c.outsider_user_id, "student"), create_access_token(999999, "student"),
                  create_access_token(c.other_lecturer_user_id, "lecturer")):
        assert await refused(quiz, token) == 1008, token
    async with AsyncSessionLocal() as s:
        await s.execute(update(User).where(User.id == me).values(status="inactive"))
        await s.commit()
    assert await refused(quiz, create_access_token(me, "student")) == 1008
    hosts = create_access_token(c.lecturer_user_id, "lecturer")
    assert await refused({"id": 999999}, hosts) == 1008
    assert await refused(await game_quiz(c), hosts) == 1008     # not started
    assert live.rooms == {}


@db
async def test_connecting_gives_the_state_at_once(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, _ = await playing(c)
    clock.now += 5 * SEC
    async with as_host(c, quiz) as lecturer, as_student(c, quiz) as player, as_student(c, quiz, 1) as outside:
        assert await lecturer.state() == await seen_by_host(c, quiz)
        mine = await player.state()
        assert mine == await seen(c, quiz) and mine["remaining_seconds"] == 15.0
        theirs = await outside.state()
        assert (theirs["joined"], theirs["question"]) == (False, None)
        for ws in (lecturer, player, outside):
            await ws.nothing()
    await wait_until(lambda: live.rooms == {})


@db
async def test_a_whole_game_is_pushed_without_the_answer_early(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [q, *_] = await playing(c, players=2, release=False)
    async with as_host(c, quiz) as lecturer, as_student(c, quiz) as a, as_student(c, quiz, 1) as b:
        everyone = (lecturer, a, b)
        hidden = [await ws.state() for ws in everyone]
        await host(c, quiz, "release", 1)
        for ws in everyone:
            state = await ws.state()
            assert (state["phase"], state["question"]["id"]) == ("question", q)
            hidden.append(state)

        await choose(c, quiz, q, 2)
        state = await lecturer.state()
        assert (state["answered_count"], state["player_count"]) == (1, 2)
        mine = await a.state()
        assert mine["answer"]["option_index"] == 2
        hidden += [state, mine]
        await b.nothing()                               # nobody else's business
        await choose(c, quiz, q, 2)                     # the same again
        await choose(c, quiz, q, 1, expect=409)
        await lecturer.nothing()

        await host(c, quiz, "pause", 1)
        hidden += [await ws.state() for ws in everyone]
        await host(c, quiz, "resume", 1)
        hidden += [await ws.state() for ws in everyone]
        nothing_secret(*hidden)
        assert all(s.get("points", 0) == 0 for s in hidden)

        clock.now += 20 * SEC
        await engine.sweep()
        for ws, points in ((lecturer, None), (a, 200), (b, 0)):
            state = await ws.state()
            assert state["phase"] == "revealed" and state["reveal"]["correct_option_index"] == 2
            assert state["reveal"]["option_counts"] == [0, 0, 1, 0] and state.get("points") == points
        await engine.sweep()

        await host(c, quiz, "release", 2)
        nothing_secret(*[await ws.state() for ws in everyone])
        await host(c, quiz, "skip", 2)
        assert {(await ws.state())["phase"] for ws in everyone} == {"skipped"}
        await host(c, quiz, "end")
        assert {(await ws.state())["phase"] for ws in everyone} == {"ended"}
        for ws in everyone:
            await ws.nothing()


@db
async def test_a_join_reaches_the_lecturer_and_the_student(shino_class):
    c = shino_class
    quiz, [q, *_] = await playing(c)
    async with as_host(c, quiz) as lecturer, as_student(c, quiz) as a, as_student(c, quiz, 1) as b:
        for ws in (lecturer, a, b):
            await ws.state()
        await join(c, quiz, 1)
        assert (await lecturer.state())["player_count"] == 2
        assert (await b.state())["question"]["id"] == q
        await a.nothing()
        await join(c, quiz, 1)
        await lecturer.nothing()


@db
async def test_nothing_is_pushed_before_the_commit_or_for_a_refusal(shino_class, monkeypatch):
    c = shino_class
    quiz, _ = await playing(c, release=False)
    async with as_host(c, quiz) as lecturer:
        await lecturer.state()
        await host(c, quiz, "reveal", 1, expect=409)
        async with AsyncSessionLocal() as s:
            actor = await s.get(User, c.lecturer_user_id)
            await play.release(s, actor, quiz["id"], 1)
            await lecturer.nothing()        # released, but not committed
            await s.rollback()
        await lecturer.nothing()
        assert (await game_row(quiz)).phase == "lobby"


@db
async def test_closing_the_quiz_is_pushed(shino_class):
    c = shino_class
    quiz, _ = await playing(c)
    async with as_student(c, quiz) as player:
        await player.state()
        await act(c, quiz["id"], "close")
        assert (await player.state())["phase"] == "ended"


@db
async def test_the_points_of_a_short_answer_are_pushed_when_they_are_there(shino_class, grader):     # noqa: F811
    c = shino_class
    quiz, [q] = await playing(c, mcq=0, short=1)
    await answer(c, quiz, q, {"text": "1 yes"})
    await host(c, quiz, "reveal", 1)
    async with as_student(c, quiz) as player:
        assert (await player.state())["answer"]["pending"] is True
        await quiz_grading.grade_pending()
        state = await player.state()
        assert (state["points"], state["answer"]["correct"]) == (200, True)


@db
async def test_other_games_hear_nothing(shino_class):
    c = shino_class
    quiz, _ = await playing(c, release=False)
    other, _ = await playing(c, release=False)
    async with as_student(c, other) as player:
        await player.state()
        await host(c, quiz, "release", 1)
        await player.nothing()


@db
async def test_reconnecting_gives_the_current_question(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz, [_, q2, _] = await playing(c)
    async with as_student(c, quiz) as player:
        await player.state()
    await host(c, quiz, "reveal", 1)
    await host(c, quiz, "release", 2)
    clock.now += 4 * SEC
    async with as_student(c, quiz) as player:
        state = await player.state()
        assert (state["question"]["id"], state["remaining_seconds"]) == (q2, 16.0)


@db
async def test_a_stalled_socket_is_dropped_and_the_others_get_the_state(shino_class, monkeypatch):
    c = shino_class
    quiz, _ = await playing(c, release=False)
    monkeypatch.setattr(live, "SEND_TIMEOUT_SECONDS", 0.2)

    class Stuck:
        closed = None

        async def send_json(self, message):
            await asyncio.sleep(60)

        async def close(self, code):
            self.closed = code

    stuck, game_id = Stuck(), (await game_row(quiz)).id
    async with as_student(c, quiz) as player:
        await player.state()
        live.add(game_id, live.Conn(stuck, None))
        await host(c, quiz, "release", 1)
        assert (await player.state())["phase"] == "question"
        assert stuck.closed == 1011 and len(live.rooms[game_id].conns) == 1


@db
async def test_the_pushed_states_never_go_backwards(shino_class):
    """Many changes at once: a socket's last state is the newest one."""
    c = shino_class
    quiz, [q, *_] = await playing(c, players=4)
    async with as_host(c, quiz) as lecturer:
        await lecturer.state()
        await asyncio.gather(*(choose(c, quiz, q, 1, i) for i in range(4)))
        counts = [m["answered_count"] for m in await lecturer.drain()]
        assert counts == sorted(counts) and counts[-1] == 4
