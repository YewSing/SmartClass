"""The leaderboard of a game (FR-613).

- It ranks everyone who joined the game by the points of the questions asked up to question `number`
  (default: the last one that is over). Points only exist once a question is revealed (`engine.reveal`), so
  a running question changes nothing. Top five, plus the student's own place.
- Ranks: most points first; equal points share a rank (1, 2, 2, 4) and are listed by student id.
- Graded quizzes have no leaderboard (FR-605, FR-613): 404, as if there were nothing to find.

Access is the game's (`play`): the lecturers of the course and its enrolled students; 403 for everyone else.
"""
from __future__ import annotations

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.quiz import Game, Quiz, QuizAnswer, QuizAttempt
from app.models.user import Student, User
from app.schemas.quiz import GameLeaderboardEntryOut, GameLeaderboardOut
from app.services import quiz_attempts, quiz_store
from app.services.game import engine

TOP = 5


def _none(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, detail=detail)


def _no_board(quiz: Quiz) -> None:
    if quiz.type != "game":
        raise _none("Graded quizzes have no leaderboard")


def _ranked(points: dict[int, int]) -> list[tuple[int, int]]:
    """(rank, student id), best first."""
    order = sorted(points, key=lambda sid: (-points[sid], sid))
    out, rank = [], 0
    for i, sid in enumerate(order):
        if i == 0 or points[sid] != points[order[i - 1]]:
            rank = i + 1
        out.append((rank, sid))
    return out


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
    named = await db.execute(select(Student.id, User.name).join(User, User.id == Student.user_id)
                             .where(Student.id.in_(list(points))))
    names = {sid: name for sid, name in named}
    entries = {sid: GameLeaderboardEntryOut(rank=rank, name=names[sid], points=points[sid], gained=gained[sid],
                                            me=sid == student_id) for rank, sid in _ranked(points)}
    return GameLeaderboardOut(game_id=game.id, quiz_id=quiz.id, phase=game.phase, number=number,
                              question_count=len(game.layout), final=game.phase == "ended",
                              player_count=len(points), top=list(entries.values())[:TOP],
                              mine=entries.get(student_id))


async def lecturer_game_board(db: AsyncSession, actor: User, quiz_id: int, number: int | None
                              ) -> GameLeaderboardOut:
    return await _game_board(db, await quiz_store.get_quiz(db, actor, quiz_id), None, number)


async def student_game_board(db: AsyncSession, actor: User, quiz_id: int, number: int | None
                             ) -> GameLeaderboardOut:
    quiz, student_id = await quiz_attempts.enrolled_quiz(db, actor, quiz_id)
    return await _game_board(db, quiz, student_id, number)
