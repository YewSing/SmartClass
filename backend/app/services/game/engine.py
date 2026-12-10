"""The rules and the server's timers of a live game (FR-610–FR-612, NFR-47, NFR-50) — S48.

    lobby --release--> question <--pause/resume--> paused
    question | paused --reveal--> revealed      (also by itself when the time is up)
    question | paused --skip--> skipped
    revealed | skipped --release--> question    (the next one)
    any --end--> ended

- With `auto_advance` on, a revealed or skipped question stays on screen until `advance_at`
  (`QUIZ_GAME_REVEAL_SECONDS` later); then the sweep asks the next one, or ends the game after the last.
  The lecturer can still go on by hand before that.

- A question's time runs on the server; at `question_ends_at` it is up (the deadline is exclusive). A pause
  keeps the time left, and nothing is answered meanwhile.
- `reveal` is where a question is graded and its points are awarded. Nothing about who was right exists
  before it. Short answers are then graded by the AI (`quiz_grading`) and get their points with that.
- What an answer earns is fixed when it arrives (`points_possible`).
- A question that is skipped, or still running when the game ends, counts for nothing: its answers are deleted.
- The players' attempts are submitted when the game ends, not before (`quiz_read` relies on it).

Every function here needs the game locked (`lock`), and `settle` first. Lock order: quiz, game, attempts; an
answer share-locks the game, so nothing changes the phase while it is written. Read the clock after the lock.
Ending also changes the quiz, so it locks the quiz before the game.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta

from sqlalchemy import case, delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal, run_after_commit
from app.models.quiz import Game, Quiz, QuizAnswer, QuizAttempt, QuizQuestion
from app.services import quiz_grading, quiz_store, quiz_timer
from app.services.game import live

log = logging.getLogger(__name__)

MILLISECOND = timedelta(milliseconds=1)
MICROSECOND = timedelta(microseconds=1)


# ── reading ──────────────────────────────────────────────────────────────────

async def find(db: AsyncSession, quiz_id: int, lock: str | None = None) -> Game | None:
    """The game of a quiz, row-locked with "update" or "share"."""
    stmt = select(Game).where(Game.quiz_id == quiz_id)
    if lock is not None:
        stmt = stmt.with_for_update(read=lock == "share")
    return (await db.execute(stmt.execution_options(populate_existing=True))).scalar_one_or_none()


def is_due(game: Game, now: datetime) -> bool:
    return game.phase == "question" and game.question_ends_at <= now


def points_possible(quiz: Quiz, left: timedelta) -> int:
    """What a right answer earns with `left` of the question's time to go (FR-612)."""
    points = settings.QUIZ_GAME_BASE_POINTS
    if quiz.speed_bonus:
        total = timedelta(seconds=quiz.timer_seconds)
        points += settings.QUIZ_GAME_SPEED_POINTS * (min(left, total) // MICROSECOND) // (total // MICROSECOND)
    return points


def _answers_to_current(game: Game) -> tuple:
    return (QuizAnswer.question_id == game.layout[game.position]["question_id"],
            QuizAnswer.attempt_id.in_(select(QuizAttempt.id).where(QuizAttempt.quiz_id == game.quiz_id)))


# ── changes of phase ─────────────────────────────────────────────────────────

async def _to(db: AsyncSession, game: Game, phase: str, now: datetime, *, ends_at: datetime | None = None,
              left_ms: int | None = None) -> None:
    game.phase, game.question_ends_at, game.paused_left_ms, game.updated_at = phase, ends_at, left_ms, now
    schedule_advance(game, now)
    await db.flush()
    live.changed(db, game.id)


async def release(db: AsyncSession, quiz: Quiz, game: Game, now: datetime) -> None:
    """Ask the next question."""
    game.position += 1
    await _to(db, game, "question", now, ends_at=now + timedelta(seconds=quiz.timer_seconds))


async def reveal(db: AsyncSession, game: Game, now: datetime) -> None:
    """Lock the answers to the current question, grade them and award the points."""
    question = await db.get(QuizQuestion, game.layout[game.position]["question_id"])
    if question.type == "mcq":
        right = QuizAnswer.option_index == question.answer
        values = {"correct": right, "score": case((right, 1), else_=0), "graded_by": "auto", "graded_at": now,
                  "points": case((right, QuizAnswer.points_possible), else_=0)}
    else:
        values = {"grade_after": now}       # the AI's turn
    await db.execute(update(QuizAnswer).where(*_answers_to_current(game), QuizAnswer.score.is_(None))
                     .values(**values).execution_options(synchronize_session=False))
    await _to(db, game, "revealed", now)


async def settle(db: AsyncSession, game: Game, now: datetime) -> None:
    """Reveal the current question if its time is up."""
    if is_due(game, now):
        await reveal(db, game, now)


async def pause(db: AsyncSession, game: Game, now: datetime) -> None:
    await _to(db, game, "paused", now, left_ms=max(1, (game.question_ends_at - now) // MILLISECOND))


async def resume(db: AsyncSession, game: Game, now: datetime) -> None:
    await _to(db, game, "question", now, ends_at=now + game.paused_left_ms * MILLISECOND)


async def _drop_answers(db: AsyncSession, game: Game) -> None:
    await db.execute(delete(QuizAnswer).where(*_answers_to_current(game))
                     .execution_options(synchronize_session=False))


async def skip(db: AsyncSession, game: Game, now: datetime) -> None:
    await _drop_answers(db, game)
    await _to(db, game, "skipped", now)


async def end(db: AsyncSession, quiz: Quiz, game: Game, now: datetime) -> None:
    """End the game and close its quiz (the caller holds both locks)."""
    if game.phase in ("question", "paused"):
        await _drop_answers(db, game)
    attempts = list((await db.execute(
        select(QuizAttempt).where(QuizAttempt.quiz_id == quiz.id, QuizAttempt.status == "in_progress")
        .order_by(QuizAttempt.id).with_for_update().execution_options(populate_existing=True))).scalars())
    for attempt in attempts:
        quiz_timer.submit(attempt, now, auto=False)
    await quiz_grading.on_submit(db, [a.id for a in attempts])
    if quiz.status != "closed":
        quiz.status, quiz.updated_at = "closed", now
    game.ended_at, game.ended_in = now, game.phase
    await _to(db, game, "ended", now)


async def find_running(db: AsyncSession, quiz: Quiz) -> Game | None:
    """The quiz's game, locked and settled, unless it is over or never started. The caller holds the quiz's
    lock."""
    if quiz.type != "game":
        return None
    game = await find(db, quiz.id, "update")
    if game is None or game.phase == "ended":
        return None
    await settle(db, game, quiz_store.clock())
    return game


# ── going on by itself ───────────────────────────────────────────────────────

def schedule_advance(game: Game, now: datetime) -> None:
    """Set when a revealed or skipped question gives way by itself (nothing otherwise)."""
    waiting = game.auto_advance and game.phase in ("revealed", "skipped")
    game.advance_at = now + timedelta(seconds=settings.QUIZ_GAME_REVEAL_SECONDS) if waiting else None


def is_advance_due(game: Game, now: datetime) -> bool:
    return game.advance_at is not None and game.advance_at <= now


async def advance(db: AsyncSession, quiz: Quiz, game: Game, now: datetime) -> None:
    """The next question, or the end after the last one (the caller holds the quiz's and the game's locks)."""
    if game.position + 1 < len(game.layout):
        await release(db, quiz, game, now)
    else:
        await end(db, quiz, game, now)


async def _advance_quiz(db: AsyncSession, quiz_id: int) -> None:
    quiz = await db.get(Quiz, quiz_id, with_for_update=True, populate_existing=True)
    game = await find(db, quiz_id, "update") if quiz is not None else None
    now = quiz_store.clock()
    if game is not None and is_advance_due(game, now):
        await advance(db, quiz, game, now)


# ── sweep ────────────────────────────────────────────────────────────────────

async def settle_quiz(db: AsyncSession, quiz_id: int) -> Game | None:
    """The quiz's game, with a question whose time is up revealed. Locks it only then."""
    game = await find(db, quiz_id)
    if game is not None and is_due(game, quiz_store.clock()):
        game = await find(db, quiz_id, "update")
        if game is not None:
            await settle(db, game, quiz_store.clock())
    return game


async def _end_idle(db: AsyncSession, quiz_id: int) -> None:
    quiz = await db.get(Quiz, quiz_id, with_for_update=True, populate_existing=True)
    game = await find_running(db, quiz) if quiz is not None else None
    now = quiz_store.clock()
    if game is not None and game.updated_at <= now - timedelta(seconds=settings.QUIZ_GAME_IDLE_SECONDS):
        await end(db, quiz, game, now)
        log.info("game sweep: ended game %d, left alone since %s", game.id, game.updated_at)


async def sweep() -> int:
    """Reveal the questions whose time is up, go on where auto-advance is due, and end the games nobody
    runs any more (their players' attempts would never be submitted); how many. One that fails doesn't
    hold up the others."""
    now = quiz_store.clock()
    async with AsyncSessionLocal() as db:
        due = list((await db.scalars(select(Game.quiz_id).where(
            Game.phase == "question", Game.question_ends_at <= now))).all())
        idle = []
        if settings.QUIZ_GAME_IDLE_SECONDS > 0:
            idle = list((await db.scalars(select(Game.quiz_id).where(
                Game.phase != "ended",
                Game.updated_at <= now - timedelta(seconds=settings.QUIZ_GAME_IDLE_SECONDS)))).all())
        going_on = list((await db.scalars(select(Game.quiz_id).where(Game.advance_at <= now))).all())
    jobs = ([(settle_quiz, quiz_id) for quiz_id in due] + [(_advance_quiz, quiz_id) for quiz_id in going_on]
            + [(_end_idle, quiz_id) for quiz_id in idle])
    for job, quiz_id in jobs:
        try:
            async with AsyncSessionLocal() as db:
                await job(db, quiz_id)
                await db.commit()
                await run_after_commit(db)
        except Exception:
            log.exception("game sweep failed for quiz %d", quiz_id)
    return len(jobs)


async def game_sweep_loop() -> None:
    """Background task started in main.py. `QUIZ_SWEEP_SECONDS` <= 0 turns it off."""
    if settings.QUIZ_SWEEP_SECONDS <= 0:
        return
    while True:
        try:
            await sweep()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("game sweep failed")
        await _sleep(settings.QUIZ_SWEEP_SECONDS)


_sleep = asyncio.sleep   # tests replace this (not asyncio.sleep itself)


# ── short answers graded by the AI ───────────────────────────────────────────

async def _graded(answer_ids: list[int]) -> None:
    """`quiz_grading.on_graded` listener: the players see the points of their short answers."""
    if not live.rooms or not answer_ids:
        return
    async with AsyncSessionLocal() as db:
        game_ids = set((await db.scalars(
            select(Game.id).join(QuizAttempt, QuizAttempt.quiz_id == Game.quiz_id)
            .join(QuizAnswer, QuizAnswer.attempt_id == QuizAttempt.id)
            .where(QuizAnswer.id.in_(answer_ids)))).all())
    for game_id in game_ids:
        await live.send(game_id)        # everyone: the revealed counts change too


if _graded not in quiz_grading.on_graded:
    quiz_grading.on_graded.append(_graded)
