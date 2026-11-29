"""Game leaderboards (FR-613, FR-614) and how a student is shown on them — S49.

- A game's leaderboard ranks everyone who joined it by the points of the questions asked up to question
  `number` (default: the last one that is over). Points only exist once a question is revealed
  (`engine.reveal`), so a running question changes nothing. Top five, plus the student's own place.
- The course leaderboard adds up each student's game points across the course's game quizzes, for the
  students enrolled now.
- Ranks: most points first; equal points share a rank (1, 2, 2, 4) and are listed by student id.
- A student is shown by their nickname, else their account name. One who opted out (`hidden`) keeps their
  place but is never named, to anyone (the lecturer's screen is on the projector). They see their own name.
- Graded quizzes have no leaderboard (FR-605, FR-613): 404, as if there were nothing to find.

Access is the game's (`play`): the lecturers of the course and its enrolled students; 403 for everyone else.
"""
from __future__ import annotations

from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import distinct, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.quiz import Game, GamePlayer, Quiz, QuizAnswer, QuizAttempt
from app.models.user import Student, User
from app.schemas.quiz import (
    CourseLeaderboardEntryOut,
    CourseLeaderboardOut,
    GameLeaderboardEntryOut,
    GameLeaderboardOut,
    GameProfileIn,
    GameProfileOut,
)
from app.services import quiz_attempts, quiz_store
from app.services.game import engine

TOP = 5


def _none(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, detail=detail)


def _no_board(quiz: Quiz) -> None:
    if quiz.type != "game":
        raise _none("Graded quizzes have no leaderboard")


# ── who is shown how ─────────────────────────────────────────────────────────

@dataclass(frozen=True)
class _Shown:
    name: str           # the nickname, else the account name
    hidden: bool


async def _shown(db: AsyncSession, student_ids) -> dict[int, _Shown]:
    rows = (await db.execute(
        select(Student.id, User.name, GamePlayer.nickname, GamePlayer.hidden)
        .join(User, User.id == Student.user_id)
        .outerjoin(GamePlayer, GamePlayer.student_id == Student.id)
        .where(Student.id.in_(list(student_ids))))).all()
    return {sid: _Shown(nickname or name, bool(hidden)) for sid, name, nickname, hidden in rows}


def _ranked(points: dict[int, int]) -> list[tuple[int, int]]:
    """(rank, student id), best first."""
    order = sorted(points, key=lambda sid: (-points[sid], sid))
    out, rank = [], 0
    for i, sid in enumerate(order):
        if i == 0 or points[sid] != points[order[i - 1]]:
            rank = i + 1
        out.append((rank, sid))
    return out


def _entries(points: dict[int, int], shown: dict[int, _Shown], me: int | None, make, **extra):
    """The top five and the caller's own entry."""
    entries = {}
    for rank, sid in _ranked(points):
        who = shown[sid]
        own = sid == me
        entries[sid] = make(rank=rank, name=who.name if own or not who.hidden else None, hidden=who.hidden,
                            points=points[sid], me=own, **{k: v[sid] for k, v in extra.items()})
    top = list(entries.values())[:TOP]
    return top, entries.get(me) if me is not None else None


# ── a game's leaderboard ─────────────────────────────────────────────────────

def finished(game: Game) -> int:
    """How many questions are over (revealed or skipped), counted from the first one."""
    running = ("question", "paused")
    if game.phase in running or (game.phase == "ended" and game.ended_in in running):
        return game.position
    return game.position + 1        # lobby: 0


async def _game_board(db: AsyncSession, quiz: Quiz, student_id: int | None, number: int | None
                      ) -> GameLeaderboardOut:
    _no_board(quiz)
    game = await engine.settle_quiz(db, quiz.id)
    if game is None:
        raise _none("This game hasn't started")
    over = finished(game)
    if number is None:
        number = over or None
    elif number > over:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail="That question isn't over yet" if number <= len(game.layout)
                            else "The game has no such question")
    counted = [item["question_id"] for item in game.layout[:number or 0]]
    last = counted[-1] if counted else None
    rows = (await db.execute(
        select(QuizAttempt.student_id,
               func.coalesce(func.sum(QuizAnswer.points).filter(QuizAnswer.question_id.in_(counted)), 0),
               func.coalesce(func.sum(QuizAnswer.points).filter(QuizAnswer.question_id == last), 0))
        .outerjoin(QuizAnswer, QuizAnswer.attempt_id == QuizAttempt.id)
        .where(QuizAttempt.quiz_id == quiz.id).group_by(QuizAttempt.student_id))).all()
    points = {sid: int(total) for sid, total, _ in rows}
    gained = {sid: int(g) for sid, _, g in rows}
    top, mine = _entries(points, await _shown(db, points), student_id, GameLeaderboardEntryOut, gained=gained)
    return GameLeaderboardOut(game_id=game.id, quiz_id=quiz.id, phase=game.phase, number=number,
                              question_count=len(game.layout), final=game.phase == "ended",
                              player_count=len(points), top=top, mine=mine)


async def lecturer_game_board(db: AsyncSession, actor: User, quiz_id: int, number: int | None
                              ) -> GameLeaderboardOut:
    return await _game_board(db, await quiz_store.get_quiz(db, actor, quiz_id), None, number)


async def student_game_board(db: AsyncSession, actor: User, quiz_id: int, number: int | None
                             ) -> GameLeaderboardOut:
    quiz, student_id = await quiz_attempts.enrolled_quiz(db, actor, quiz_id)
    return await _game_board(db, quiz, student_id, number)


# ── the course's leaderboard ─────────────────────────────────────────────────

def _enrolled(course_id: int):
    return (select(Enrollment.student_id).join(ClassOccurrence, ClassOccurrence.id == Enrollment.occurrence_id)
            .where(ClassOccurrence.course_id == course_id))


async def _course_board(db: AsyncSession, course_id: int, student_id: int | None) -> CourseLeaderboardOut:
    code = await db.scalar(select(Course.code).where(Course.id == course_id))
    games = select(Game.quiz_id).join(Quiz, Quiz.id == Game.quiz_id).where(Quiz.course_id == course_id,
                                                                          Quiz.type == "game")
    game_count = await db.scalar(select(func.count()).select_from(games.subquery()))
    rows = (await db.execute(
        select(QuizAttempt.student_id, func.coalesce(func.sum(QuizAnswer.points), 0),
               func.count(distinct(QuizAttempt.id)))
        .outerjoin(QuizAnswer, QuizAnswer.attempt_id == QuizAttempt.id)
        .where(QuizAttempt.quiz_id.in_(games), QuizAttempt.student_id.in_(_enrolled(course_id)))
        .group_by(QuizAttempt.student_id))).all()
    points = {sid: int(total) for sid, total, _ in rows}
    played = {sid: int(n) for sid, _, n in rows}
    top, mine = _entries(points, await _shown(db, points), student_id, CourseLeaderboardEntryOut, games=played)
    return CourseLeaderboardOut(course_id=course_id, course_code=code, game_count=game_count,
                                player_count=len(points), top=top, mine=mine)


async def lecturer_course_board(db: AsyncSession, actor: User, course_id: int) -> CourseLeaderboardOut:
    await quiz_store.ensure_teaches_course(db, actor, course_id)
    return await _course_board(db, course_id, None)


async def _student_id(db: AsyncSession, actor: User) -> int | None:
    return await db.scalar(select(Student.id).where(Student.user_id == actor.id))


async def student_course_board(db: AsyncSession, actor: User, course_id: int) -> CourseLeaderboardOut:
    student_id = await _student_id(db, actor)
    if student_id is None or await db.scalar(
            _enrolled(course_id).where(Enrollment.student_id == student_id).limit(1)) is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="You are not enrolled in this course")
    return await _course_board(db, course_id, student_id)


# ── the student's nickname ───────────────────────────────────────────────────

async def _profile_out(db: AsyncSession, student_id: int) -> GameProfileOut:
    player = await db.get(GamePlayer, student_id, populate_existing=True)
    name = await db.scalar(select(User.name).join(Student, Student.user_id == User.id).where(Student.id == student_id))
    nickname, hidden = (player.nickname, player.hidden) if player is not None else (None, False)
    return GameProfileOut(nickname=nickname, hidden=hidden, shown_as=None if hidden else nickname or name)


async def _own_student_id(db: AsyncSession, actor: User) -> int:
    student_id = await _student_id(db, actor)
    if student_id is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only students play games")
    return student_id


async def read_profile(db: AsyncSession, actor: User) -> GameProfileOut:
    return await _profile_out(db, await _own_student_id(db, actor))


async def set_profile(db: AsyncSession, actor: User, body: GameProfileIn) -> GameProfileOut:
    """Applies to every leaderboard, past games included: they are read when they are shown."""
    student_id = await _own_student_id(db, actor)
    values = {"nickname": body.nickname, "hidden": body.hidden, "updated_at": quiz_store.clock()}
    await db.execute(insert(GamePlayer).values(student_id=student_id, **values)
                     .on_conflict_do_update(index_elements=[GamePlayer.student_id], set_=values))
    return await _profile_out(db, student_id)
