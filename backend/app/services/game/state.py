"""What the viewers of a live game see (FR-610, FR-611, NFR-41) — S48.

`load` reads a game once; the snapshot then gives each viewer their own state. Until its question is
revealed, nobody's state (nor the lecturer's, which is on the projector) has the correct answer, the
explanation, how the class answered, or whether an answer was right. A student's points only ever count
revealed questions, because points are only set then (`engine.reveal`).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.class_ import Course
from app.models.quiz import Game, Quiz, QuizAnswer, QuizAttempt, QuizQuestion
from app.schemas.quiz import (
    GameAnswerOut,
    GameLecturerOut,
    GameQuestionOut,
    GameRevealOut,
    GameStudentOut,
)
from app.services import quiz_store

SHOWN = ("question", "paused", "revealed")      # the phases in which the current question is on the screens


@dataclass(frozen=True)
class Snapshot:
    game: Game
    quiz: Quiz
    course_code: str
    now: datetime
    question: QuizQuestion | None               # when it is shown
    points: dict[int, int]                      # every player's total, by students.id
    answers: dict[int, QuizAnswer]              # to the shown question, by students.id

    def _remaining(self) -> float | None:
        if self.game.phase == "question":
            return round(max(0.0, (self.game.question_ends_at - self.now).total_seconds()), 3)
        return self.game.paused_left_ms / 1000 if self.game.phase == "paused" else None

    def _question(self) -> GameQuestionOut | None:
        q = self.question
        if q is None:
            return None
        return GameQuestionOut(id=q.id, number=self.game.position + 1, type=q.type, text=q.text,
                               options=quiz_store.options_out(q, self.game.layout[self.game.position]))

    def _reveal(self) -> GameRevealOut | None:
        q = self.question
        if q is None or self.game.phase != "revealed":
            return None
        answers = self.answers.values()
        counts = None
        if q.type == "mcq":
            counts = [sum(a.option_index == i for a in answers) for i in range(len(q.options))]
        return GameRevealOut(
            correct_option_index=q.answer, suggested_answer=q.suggested_answer, explanation=q.explanation,
            option_counts=counts, answered_count=len(answers),
            correct_count=sum(a.correct is True for a in answers),
            incorrect_count=sum(a.correct is False for a in answers),
            pending_count=sum(a.correct is None for a in answers))

    def _shared(self) -> dict:
        game = self.game
        return {
            "game_id": game.id, "quiz_id": self.quiz.id, "title": self.quiz.title, "course_code": self.course_code,
            "phase": game.phase, "timer_seconds": self.quiz.timer_seconds, "speed_bonus": self.quiz.speed_bonus,
            "question_count": len(game.layout),
            "current_number": game.position + 1 if game.position >= 0 else None,
            "question_ends_at": game.question_ends_at, "remaining_seconds": self._remaining(),
            "server_time": self.now, "started_at": game.started_at, "ended_at": game.ended_at,
            "auto_advance": game.auto_advance, "advance_at": game.advance_at,
            "advance_seconds": (round(max(0.0, (game.advance_at - self.now).total_seconds()), 3)
                                if game.advance_at is not None else None)}

    def lecturer(self) -> GameLecturerOut:
        return GameLecturerOut(**self._shared(), question=self._question(), reveal=self._reveal(),
                               player_count=len(self.points), answered_count=len(self.answers))

    def student(self, student_id: int) -> GameStudentOut:
        if student_id not in self.points:
            return GameStudentOut(**self._shared(), question=None, reveal=None, joined=False, points=0, answer=None)
        given, answer = self.answers.get(student_id), None
        if given is not None:
            revealed = self.game.phase == "revealed"
            answer = GameAnswerOut(
                option_index=given.option_index, answer_text=given.text,
                pending=given.correct is None if revealed else None,
                correct=given.correct if revealed else None, points=given.points if revealed else None)
        return GameStudentOut(**self._shared(), question=self._question(), reveal=self._reveal(), joined=True,
                              points=self.points[student_id], answer=answer)


async def load(db: AsyncSession, game_id: int) -> Snapshot | None:
    """The game as it is in the database now (with the caller's own changes, flushed first)."""
    now = quiz_store.clock()
    await db.flush()
    row = (await db.execute(
        select(Game, Quiz, Course.code).join(Quiz, Quiz.id == Game.quiz_id).join(Course, Course.id == Quiz.course_id)
        .where(Game.id == game_id).execution_options(populate_existing=True))).one_or_none()
    if row is None:
        return None
    game, quiz, course_code = row
    points = {student_id: total for student_id, total in (await db.execute(
        select(QuizAttempt.student_id, func.coalesce(func.sum(QuizAnswer.points), 0))
        .outerjoin(QuizAnswer, QuizAnswer.attempt_id == QuizAttempt.id)
        .where(QuizAttempt.quiz_id == quiz.id).group_by(QuizAttempt.student_id))).all()}
    question, answers = None, {}
    if game.phase in SHOWN:
        question = await db.get(QuizQuestion, game.layout[game.position]["question_id"])
        answers = {student_id: answer for student_id, answer in (await db.execute(
            select(QuizAttempt.student_id, QuizAnswer).join(QuizAnswer, QuizAnswer.attempt_id == QuizAttempt.id)
            .where(QuizAttempt.quiz_id == quiz.id, QuizAnswer.question_id == question.id)
            .execution_options(populate_existing=True))).all()}
    return Snapshot(game=game, quiz=quiz, course_code=course_code, now=now, question=question, points=points,
                    answers=answers)
