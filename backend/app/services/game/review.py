"""Looking back at a finished live game: every question with its answer, explanation and how the class
answered; a player also sees their own answer and points. Only once the game has ended (409 before).

Access as for the game (`play`): its course's lecturers, and the students enrolled in it.
"""
from __future__ import annotations

from collections import defaultdict

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.class_ import Course
from app.models.quiz import Game, Quiz, QuizAnswer, QuizAttempt, QuizQuestion
from app.models.user import User
from app.schemas.quiz import GameReviewOut, GameReviewQuestionOut
from app.services import quiz_attempts, quiz_store
from app.services.game import engine, leaderboard


async def _ended_game(db: AsyncSession, quiz: Quiz) -> Game:
    if quiz.type != "game":
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Only a game quiz is played live")
    game = await engine.find(db, quiz.id)
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="This game hasn't started")
    if game.phase != "ended":
        raise HTTPException(status.HTTP_409_CONFLICT, detail="The review opens when the game is over")
    return game


async def _review(db: AsyncSession, quiz: Quiz, game: Game, student_id: int | None) -> GameReviewOut:
    ids = [item["question_id"] for item in game.layout]
    questions = {q.id: q for q in (await db.scalars(select(QuizQuestion).where(QuizQuestion.id.in_(ids)))).all()}
    rows = (await db.execute(
        select(QuizAttempt.student_id, QuizAnswer)
        .join(QuizAnswer, QuizAnswer.attempt_id == QuizAttempt.id)
        .where(QuizAttempt.quiz_id == quiz.id))).all()
    by_question: dict[int, list[QuizAnswer]] = defaultdict(list)
    mine: dict[int, QuizAnswer] = {}
    for sid, answer in rows:
        by_question[answer.question_id].append(answer)
        if sid == student_id:
            mine[answer.question_id] = answer
    player_ids = set((await db.scalars(select(QuizAttempt.student_id).where(QuizAttempt.quiz_id == quiz.id))).all())
    over = leaderboard.finished(game)

    out = []
    for n, item in enumerate(game.layout, start=1):
        q = questions[item["question_id"]]
        answers = by_question.get(q.id, [])
        own = mine.get(q.id)
        out.append(GameReviewQuestionOut(
            id=q.id, number=n, type=q.type, text=q.text, options=quiz_store.options_out(q, item),
            correct_option_index=q.answer, suggested_answer=q.suggested_answer, explanation=q.explanation,
            played=n <= over,
            option_counts=([sum(a.option_index == i for a in answers) for i in range(len(q.options))]
                           if q.type == "mcq" else None),
            answered_count=len(answers), correct_count=sum(a.correct is True for a in answers),
            incorrect_count=sum(a.correct is False for a in answers),
            my_option_index=own.option_index if own else None, my_answer_text=own.text if own else None,
            my_correct=own.correct if own else None, my_points=own.points if own else None))
    my_points = (sum((a.points or 0) for a in mine.values()) if student_id in player_ids else None)
    return GameReviewOut(
        game_id=game.id, quiz_id=quiz.id, course_id=quiz.course_id, title=quiz.title,
        course_code=await db.scalar(select(Course.code).where(Course.id == quiz.course_id)),
        ended_at=game.ended_at, player_count=len(player_ids), my_points=my_points, questions=out)


async def lecturer_review(db: AsyncSession, actor: User, quiz_id: int) -> GameReviewOut:
    quiz = await quiz_store.get_quiz(db, actor, quiz_id)
    return await _review(db, quiz, await _ended_game(db, quiz), None)


async def student_review(db: AsyncSession, actor: User, quiz_id: int) -> GameReviewOut:
    quiz, student_id = await quiz_attempts.enrolled_quiz(db, actor, quiz_id)
    return await _review(db, quiz, await _ended_game(db, quiz), student_id)
