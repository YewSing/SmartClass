"""Running and playing a live game (FR-610–FR-612) — S48: who may do what; the rules are in `engine`.

Access (NFR-04): the lecturers of the quiz's course run it (any of them), the students enrolled in the course
play it, own answers only. Everyone else, an unknown quiz and (for students) a draft get 403.

A game quiz is played once. The lecturer's requests name the question they mean, so that one sent twice, or
by two devices, changes nothing the second time and never hits the next question. A student's first answer
stands; sending the same one again is fine at any time (NFR-54).
"""
from __future__ import annotations

from datetime import datetime

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import after_commit
from app.models.class_ import Course
from app.models.quiz import Game, Quiz, QuizAnswer, QuizAttempt, QuizQuestion
from app.models.user import User
from app.schemas.quiz import AnswerIn, GameLecturerOut, GameStudentOut
from app.services import notify, quiz_attempts, quiz_publish, quiz_store
from app.services.audit_service import write_log
from app.services.game import engine, live, state

EVENT_STARTED = "game.started"


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, detail=detail)


def _not_started() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, detail="This game hasn't started")


def _require_game(quiz: Quiz) -> None:
    if quiz.type != "game":
        raise _conflict("Only a game quiz is played live")


# ── the lecturer ─────────────────────────────────────────────────────────────

async def _lecturer_quiz(db: AsyncSession, actor: User, quiz_id: int, *, lock: bool = False) -> Quiz:
    quiz = await quiz_store.get_quiz(db, actor, quiz_id, lock=lock)
    _require_game(quiz)
    return quiz


async def _lecturer_out(db: AsyncSession, game: Game) -> GameLecturerOut:
    return (await state.load(db, game.id)).lecturer()


async def start(db: AsyncSession, actor: User, quiz_id: int) -> tuple[GameLecturerOut, bool]:
    """Open the game's lobby and send `game.started` to the course's students; True when it is new. One
    that is running is simply returned; 409 when the quiz isn't open or its game has been played."""
    quiz = await _lecturer_quiz(db, actor, quiz_id, lock=True)
    game = await engine.find(db, quiz.id)
    if game is not None:
        if game.phase == "ended":
            raise _conflict("This game has already been played")
        return await _lecturer_out(db, await engine.settle_quiz(db, quiz.id)), False
    now = quiz_store.clock()
    if quiz.status == "draft":
        raise _conflict("Publish the quiz before starting its game")
    window = quiz_publish.window(quiz, now)
    if window != "open":
        raise _conflict("This quiz isn't open yet" if window == "upcoming" else "This quiz is closed")
    layout = quiz_attempts.layout_of(quiz, await quiz_publish.published_questions(db, quiz.id))
    game = Game(quiz_id=quiz.id, started_by_user_id=actor.id, phase="lobby", position=-1, layout=layout,
                started_at=now, updated_at=now)
    db.add(game)
    await db.flush()
    await write_log(db, actor.id, "GAME_START", "m6_game", game.id, None,
                    {"quiz_id": quiz.id, "title": quiz.title, "questions": len(layout)})
    user_ids = await quiz_publish.enrolled_user_ids(db, quiz.course_id)
    # the link by quiz, like every endpoint of the game (the event's own one only has the game's id)
    payload = {"game_id": game.id, "quiz_id": quiz.id, "quiz_title": quiz.title, "link": f"/quizzes/{quiz.id}/game",
               "course_code": await db.scalar(select(Course.code).where(Course.id == quiz.course_id))}

    async def _after() -> None:
        await notify.emit(EVENT_STARTED, user_ids, payload)

    after_commit(db, _after)
    return await _lecturer_out(db, game), True


async def lecturer_state(db: AsyncSession, actor: User, quiz_id: int) -> GameLecturerOut:
    quiz = await _lecturer_quiz(db, actor, quiz_id)
    game = await engine.settle_quiz(db, quiz.id)
    if game is None:
        raise _not_started()
    return await _lecturer_out(db, game)


async def _control(db: AsyncSession, actor: User, quiz_id: int) -> tuple[Quiz, Game, datetime]:
    """The running game, locked and brought up to now."""
    quiz = await _lecturer_quiz(db, actor, quiz_id)
    game = await engine.find(db, quiz.id, "update")
    if game is None:
        raise _not_started()
    if game.phase == "ended":
        raise _conflict("This game is over")
    now = quiz_store.clock()
    await engine.settle(db, game, now)
    return quiz, game, now


def _require_current(game: Game, number: int) -> None:
    if number != game.position + 1:
        raise _conflict("The game is at another question")


async def release(db: AsyncSession, actor: User, quiz_id: int, number: int) -> GameLecturerOut:
    """Ask question `number`, which must be the next one (the current one: already asked, nothing happens)."""
    quiz, game, now = await _control(db, actor, quiz_id)
    if number != game.position + 1:
        if game.phase in ("question", "paused"):
            raise _conflict("Reveal or skip the current question first")
        if game.position + 1 == len(game.layout):
            raise _conflict("That was the last question")
        _require_current(game, number - 1)
        await engine.release(db, quiz, game, now)
    return await _lecturer_out(db, game)


async def reveal(db: AsyncSession, actor: User, quiz_id: int, number: int) -> GameLecturerOut:
    """End the question's time now and reveal it (revealed already: nothing happens)."""
    _, game, now = await _control(db, actor, quiz_id)
    _require_current(game, number)
    if game.phase == "skipped":
        raise _conflict("This question was skipped")
    if game.phase != "revealed":
        await engine.reveal(db, game, now)
    return await _lecturer_out(db, game)


async def skip(db: AsyncSession, actor: User, quiz_id: int, number: int) -> GameLecturerOut:
    """Drop the question: nothing is revealed and nobody gets points (skipped already: nothing happens)."""
    _, game, now = await _control(db, actor, quiz_id)
    _require_current(game, number)
    if game.phase == "revealed":
        raise _conflict("This question has been revealed, so it can't be skipped")
    if game.phase != "skipped":
        await engine.skip(db, game, now)
    return await _lecturer_out(db, game)


async def pause(db: AsyncSession, actor: User, quiz_id: int, number: int) -> GameLecturerOut:
    """Stop the countdown; nobody can answer until it goes on."""
    _, game, now = await _control(db, actor, quiz_id)
    _require_current(game, number)
    if game.phase == "question":
        await engine.pause(db, game, now)
    elif game.phase != "paused":
        raise _conflict("This question is over")
    return await _lecturer_out(db, game)


async def resume(db: AsyncSession, actor: User, quiz_id: int, number: int) -> GameLecturerOut:
    """Go on with the time that was left."""
    _, game, now = await _control(db, actor, quiz_id)
    _require_current(game, number)
    if game.phase == "paused":
        await engine.resume(db, game, now)
    elif game.phase != "question":
        raise _conflict("This question is over")
    return await _lecturer_out(db, game)


async def end(db: AsyncSession, actor: User, quiz_id: int) -> GameLecturerOut:
    """End the game, whatever it is at, and close the quiz (over already: nothing happens)."""
    quiz = await _lecturer_quiz(db, actor, quiz_id, lock=True)
    game = await engine.find_running(db, quiz)
    if game is None:
        game = await engine.find(db, quiz.id)
        if game is None:
            raise _not_started()
        return await _lecturer_out(db, game)
    await write_log(db, actor.id, "GAME_END", "m6_game", game.id,
                    {"phase": game.phase, "question": game.position + 1}, {"phase": "ended", "quiz_id": quiz.id})
    await engine.end(db, quiz, game, quiz_store.clock())
    return await _lecturer_out(db, game)


async def set_auto(db: AsyncSession, actor: User, quiz_id: int, on: bool) -> GameLecturerOut:
    """Go on by itself a few seconds after each reveal, or not. Turned on while a question is revealed or
    skipped, the next one comes after the same few seconds from now."""
    _, game, now = await _control(db, actor, quiz_id)
    if game.auto_advance != on:
        game.auto_advance = on
        engine.schedule_advance(game, now)
        await db.flush()
        live.changed(db, game.id)
    return await _lecturer_out(db, game)


# ── the student ──────────────────────────────────────────────────────────────

async def _student_quiz(db: AsyncSession, actor: User, quiz_id: int, *, share_lock: bool = False) -> tuple[Quiz, int]:
    quiz, student_id = await quiz_attempts.enrolled_quiz(db, actor, quiz_id, share_lock=share_lock)
    _require_game(quiz)
    return quiz, student_id


async def _student_out(db: AsyncSession, game: Game, student_id: int) -> GameStudentOut:
    return (await state.load(db, game.id)).student(student_id)


async def student_state(db: AsyncSession, actor: User, quiz_id: int) -> GameStudentOut:
    quiz, student_id = await _student_quiz(db, actor, quiz_id)
    game = await engine.settle_quiz(db, quiz.id)
    if game is None:
        raise _not_started()
    return await _student_out(db, game, student_id)


async def join(db: AsyncSession, actor: User, quiz_id: int) -> GameStudentOut:
    """Join a running game, at whatever it is at now. Joining again changes nothing.

    The quiz is share-locked before the game, the order ending it uses."""
    quiz, student_id = await _student_quiz(db, actor, quiz_id, share_lock=True)
    await engine.settle_quiz(db, quiz.id)
    game = await engine.find(db, quiz.id, "share")
    if game is None:
        raise _not_started()
    if game.phase == "ended":
        raise _conflict("This game is over")
    new = await db.scalar(
        insert(QuizAttempt).values(quiz_id=quiz.id, student_id=student_id, status="in_progress",
                                   started_at=quiz_store.clock(), auto_submitted=False)
        .on_conflict_do_nothing(constraint="uq_m6_attempts_quiz_student").returning(QuizAttempt.id))
    if new is not None:
        live.changed(db, game.id, student_id)
    return await _student_out(db, game, student_id)


async def answer(db: AsyncSession, actor: User, quiz_id: int, question_id: int, body: AnswerIn) -> GameStudentOut:
    """Answer the current question, once, while its time runs (409 otherwise)."""
    quiz, student_id = await _student_quiz(db, actor, quiz_id)
    game = await engine.find(db, quiz.id, "share")
    if game is None:
        raise _not_started()
    attempt_id = await db.scalar(select(QuizAttempt.id).where(
        QuizAttempt.quiz_id == quiz.id, QuizAttempt.student_id == student_id))
    if attempt_id is None:
        raise _conflict("Join the game first")
    if all(item["question_id"] != question_id for item in game.layout):
        raise _conflict("This question isn't open for answers")

    async def same_as_given() -> bool | None:
        given = (await db.execute(
            select(QuizAnswer.option_index, QuizAnswer.text)
            .where(QuizAnswer.attempt_id == attempt_id, QuizAnswer.question_id == question_id))).one_or_none()
        return None if given is None else tuple(given) == (body.option_index, body.text)

    same = await same_as_given()
    if same is None:
        now = quiz_store.clock()
        if (game.phase not in ("question", "paused")
                or question_id != game.layout[game.position]["question_id"]):
            raise _conflict("This question isn't open for answers")
        if game.phase == "paused":
            raise _conflict("The game is paused")
        if engine.is_due(game, now):
            raise _conflict("This question's time is over")
        option_index, text = quiz_attempts.checked(await db.get(QuizQuestion, question_id), body)
        if option_index is None and text is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Choose or write an answer")
        # another device of the student may be answering at the same moment: the first answer stands
        new = await db.scalar(
            insert(QuizAnswer).values(
                attempt_id=attempt_id, question_id=question_id, option_index=option_index, text=text, answered_at=now,
                points_possible=engine.points_possible(quiz, game.question_ends_at - now))
            .on_conflict_do_nothing(constraint="uq_m6_answers_attempt_question").returning(QuizAnswer.id))
        if new is not None:
            live.changed(db, game.id, student_id)
        else:
            same = await same_as_given()
    if same is False:
        raise _conflict("You have already answered this question")
    return await _student_out(db, game, student_id)


# ── the websocket ────────────────────────────────────────────────────────────

async def viewer(db: AsyncSession, actor: User, quiz_id: int) -> tuple[int, int | None]:
    """The game's id and the caller's students.id (None: a lecturer of the course); refused as above."""
    student_id = None
    if actor.role == "lecturer":
        quiz = await _lecturer_quiz(db, actor, quiz_id)
    else:
        quiz, student_id = await _student_quiz(db, actor, quiz_id)
    game = await engine.settle_quiz(db, quiz.id)
    if game is None:
        raise _not_started()
    return game.id, student_id
