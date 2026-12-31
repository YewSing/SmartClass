






from app.models.quiz import QuizAnswer, QuizAttempt


from tests.cases.support.quiz_attempts import quiz_ids

from tests.cases.support.quiz_crud import create

from tests.cases.support.quiz_crud import game

from tests.cases.support.quiz_crud import insert

from tests.cases.support.quiz_crud import question_row

from tests.cases.support.quiz_publish import NOW

from tests.cases.support.quiz_publish import act


async def game_with(c, *topics, **over) -> dict:
    """A published game with one question per topic (right option: 1)."""
    quiz = await create(c, game(c, **over))
    await insert(
        *(question_row(quiz["id"], i, text=f"Game {i}?", topic=t, approved=True) for i, t in enumerate(topics))
    )
    return await act(c, quiz["id"], "publish")


async def play(quiz, student_id, *given, at=NOW, status="submitted"):
    """What the live game stores: the student's options by question; None = not answered."""
    [attempt_id] = await insert(
        QuizAttempt(
            quiz_id=quiz["id"],
            student_id=student_id,
            status=status,
            started_at=at,
            submitted_at=at if status == "submitted" else None,
        )
    )
    await insert(
        *(
            QuizAnswer(
                attempt_id=attempt_id,
                question_id=qid,
                option_index=option,
                correct=option == 1,
                score=int(option == 1),
                graded_by="auto",
                answered_at=at,
            )
            for qid, option in zip(await quiz_ids(quiz["id"]), given, strict=True)
            if option is not None
        )
    )
