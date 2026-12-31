"""Non-functional tests of Modules 2, 5, 6 and 7: the time limits of NFR-19 to NFR-22, NFR-38 and NFR-40.

One class of 20 students and one lecturer (NFR evaluation context). The times are measured at the server, with the
app in the same process as the test and a local database, so they leave out the network and the phone's drawing time.
Print the measured figures with:  python -m pytest tests/cases/test_nonfunctional.py -s

NFR-20 (NFT-07, NFT-08) calls the real LLM: it is skipped without LLM_API_KEY. Run it with:  python -m pytest -m live
tests/cases/test_nonfunctional.py -s
"""
import asyncio
import math
import time
from contextlib import asynccontextmanager
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.quiz import Game, QuizAttempt
from app.services import quiz_store, quiz_timer
from app.services.game import engine
from tests import quiz_draft_cases, quiz_grading_cases
from tests.class_helpers import build_test_class
from tests.cases.steps import student
from tests.cases.support.analytics_indicators_db import week
from tests.cases.support.attendance_read import make_session
from tests.cases.support.interaction_ws import hello, ws
from tests.cases.support.notifications_live import connected
from tests.cases.support.notifications_live import ws as notification_ws
from tests.cases.support.quiz_attempts import quiz_with
from tests.cases.support.quiz_games import as_student, host, playing
from tests.cases.support.quiz_publish import published

pytestmark = pytest.mark.db

CLASS_SIZE = 20
TEN_QUESTIONS = "Graded quiz, 8 MCQ and 2 short-answer on software testing techniques"


def p95(seconds):
    """The 95th percentile (nearest rank)."""
    return sorted(seconds)[math.ceil(0.95 * len(seconds)) - 1]


def report(test_id, what, seconds, limit):
    print(f"\n{test_id} {what}: n={len(seconds)}, p95={p95(seconds):.3f} s, max={max(seconds):.3f} s, "
          f"limit={limit} s")


async def timed(awaitable):
    started = time.perf_counter()
    await awaitable
    return time.perf_counter() - started


async def full_class():
    return await build_test_class(n_students=CLASS_SIZE)


@asynccontextmanager
async def opened(sockets):
    """Open these websockets, and close them afterwards."""
    done = []
    try:
        for socket in sockets:
            done.append(await socket.__aenter__())
        yield done
    finally:
        for socket in done:
            await socket.__aexit__(None, None, None)


@asynccontextmanager
async def running(loop):
    """Run one of the server's background loops, as main.py does."""
    task = asyncio.create_task(loop())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def arrival(screen, started):
    await screen.recv()
    return time.perf_counter() - started


async def test_nft_01_live_updates_reach_the_other_screens():
    c = await full_class()
    times = []

    # A question reaches the lecturer and every student (FR-516).
    screens = [ws(c, c.lecturer_user_id, "lecturer")] + [ws(c, u, "student") for u in c.student_user_ids]
    async with opened(screens) as open_screens:
        for screen in open_screens:
            await hello(screen)
        for n in range(1, CLASS_SIZE + 1):
            started = time.perf_counter()
            waiting = [asyncio.create_task(arrival(s, started)) for s in open_screens]
            await student(c, n, "POST", f"/interaction/{c.session_id}/questions", 201,
                          json={"text": f"Question {n}?", "anonymous": False})
            times += await asyncio.gather(*waiting)

    # A new notification reaches every open app (FR-213).
    async with opened([notification_ws(u, "student") for u in c.student_user_ids]) as phones:
        for phone in phones:
            await connected(phone)
        started = time.perf_counter()
        waiting = [asyncio.create_task(arrival(p, started)) for p in phones]
        await published(c)
        times += await asyncio.gather(*waiting)

    # The next game question reaches every player (FR-610).
    quiz, _ = await playing(c, players=CLASS_SIZE, release=False)
    async with opened([as_student(c, quiz, i) for i in range(CLASS_SIZE)]) as players:
        for player in players:
            await player.state()
        started = time.perf_counter()
        waiting = [asyncio.create_task(arrival(p, started)) for p in players]
        await host(c, quiz, "release", 1)
        times += await asyncio.gather(*waiting)

    report("NFT-01", "live update", times, 2)
    assert p95(times) <= 2


async def test_nft_02_dashboards_load():
    c = await full_class()
    for week_number in range(1, 9):      # eight finished weeks of attendance for the whole class
        await make_session(c.occurrence_id, c.lecturer_id, week(week_number),
                           records={s: "present" if (s + week_number) % 4 else "absent" for s in c.student_ids})
    for _ in range(3):
        await published(c)

    async def load(user_id, role, path):
        async with c.client(user_id, role) as api:
            started = time.perf_counter()
            reply = await api.get(path)
            assert reply.status_code == 200, reply.text
            return time.perf_counter() - started

    times = []
    for _ in range(3):      # the whole class and the lecturer at the same time, three times
        times += await asyncio.gather(
            *(load(u, "student", "/student/me/dashboard") for u in c.student_user_ids),
            load(c.lecturer_user_id, "lecturer", "/lecturer/dashboard"))
    report("NFT-02", "dashboard load", times, 3)
    assert p95(times) <= 3


async def test_nft_03_attempts_are_submitted_when_the_timer_ends():
    c = await full_class()
    quiz = await quiz_with(c, mcq=1)
    for n in range(1, CLASS_SIZE + 1):
        await student(c, n, "POST", f"/student/me/quizzes/{quiz['id']}/attempt", 201)
    async with AsyncSessionLocal() as db:      # the timers end one after another, from 1 s from now
        now = quiz_store.clock()
        ends = {}
        for i, attempt in enumerate(await db.scalars(select(QuizAttempt))):
            attempt.ends_at = ends[attempt.id] = now + timedelta(seconds=1 + i * 0.1)
        await db.commit()

    delays = {}
    async with running(quiz_timer.quiz_sweep_loop):
        deadline = time.monotonic() + 15
        while len(delays) < len(ends) and time.monotonic() < deadline:
            async with AsyncSessionLocal() as db:
                done = await db.scalars(select(QuizAttempt.id).where(QuizAttempt.status == "submitted"))
                for attempt_id in done:
                    delays.setdefault(attempt_id, (quiz_store.clock() - ends[attempt_id]).total_seconds())
            await asyncio.sleep(0.05)
    assert len(delays) == CLASS_SIZE
    report("NFT-03", "submitted after the timer ended", list(delays.values()), 2)
    assert max(delays.values()) <= 2


async def test_nft_04_game_question_is_locked_when_the_timer_ends():
    c = await full_class()
    quiz, _ = await playing(c, players=CLASS_SIZE, seconds=5)      # the shortest question timer
    async with AsyncSessionLocal() as db:
        ends = await db.scalar(select(Game.question_ends_at).where(Game.quiz_id == quiz["id"]))

    async with running(engine.game_sweep_loop):
        deadline = time.monotonic() + 15
        phase = "question"
        while phase == "question" and time.monotonic() < deadline:
            await asyncio.sleep(0.05)
            async with AsyncSessionLocal() as db:
                phase = await db.scalar(select(Game.phase).where(Game.quiz_id == quiz["id"]))
            locked = quiz_store.clock()
    assert phase != "question"
    delay = (locked - ends).total_seconds()
    report("NFT-04", "game question locked after the timer ended", [delay], 2)
    assert delay <= 2


async def test_nft_05_answers_are_saved_in_time():
    c = await full_class()
    quiz = await quiz_with(c, mcq=1)
    url = f"/student/me/quizzes/{quiz['id']}/attempt"
    question = None
    for n in range(1, CLASS_SIZE + 1):
        question = (await student(c, n, "POST", url, 201))["questions"][0]["id"]
    times = await asyncio.gather(*(
        timed(student(c, n, "PUT", f"{url}/answers/{question}", json={"option_index": 1}))
        for n in range(1, CLASS_SIZE + 1)))
    report("NFT-05", "answer saved (all 20 at once)", times, 5)
    assert max(times) <= 5
    for n in range(1, CLASS_SIZE + 1):
        assert (await student(c, n, "GET", url))["questions"][0]["option_index"] == 1


async def test_nft_06_disconnected_players_rejoin_the_current_question():
    c = await full_class()
    quiz, [first, *_] = await playing(c, players=CLASS_SIZE)
    times = []
    for i in range(CLASS_SIZE):
        async with as_student(c, quiz, i) as phone:
            await phone.state()
        started = time.perf_counter()
        async with as_student(c, quiz, i) as phone:
            screen = await phone.state()
            times.append(time.perf_counter() - started)
        assert screen["question"]["id"] == first
    report("NFT-06", "rejoin", times, 5)
    assert p95(times) <= 5


@pytest.mark.live
async def test_nft_07_ai_drafts_a_10_question_quiz_in_time(synthetic_kb, users, db_session, monkeypatch):
    started = time.perf_counter()
    quiz = await quiz_draft_cases.run_draft(monkeypatch, db_session, users, synthetic_kb, TEN_QUESTIONS)
    seconds = [time.perf_counter() - started]
    assert len(quiz.questions) == 10
    report("NFT-07", "AI draft of 10 questions", seconds, 60)
    assert seconds[0] <= 60


@pytest.mark.live
async def test_nft_08_ai_grades_a_students_short_answers_in_time():
    seconds = [await timed(quiz_grading_cases.run(quiz_grading_cases.RIGHT + quiz_grading_cases.WRONG))]
    report("NFT-08", "AI grading of one student's 6 short answers", seconds, 60)
    assert seconds[0] <= 60
