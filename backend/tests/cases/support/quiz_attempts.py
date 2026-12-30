






from app.core.database import AsyncSessionLocal




from app.services import quiz_publish

from tests.cases.support.quiz_crud import call

from tests.cases.support.quiz_crud import create

from tests.cases.support.quiz_crud import graded

from tests.cases.support.quiz_crud import insert

from tests.cases.support.quiz_crud import question_row

from tests.cases.support.quiz_publish import MINE

from tests.cases.support.quiz_publish import act


async def quiz_with(c, mcq=3, short=0, **over) -> dict:
    """A published quiz whose questions carry things a student must not get."""
    quiz = await create(c, graded(c, **{"timer_mode": "quiz", "timer_seconds": 600, **over}))
    hidden = {
        "approved": True,
        "topic": "Topicword",
        "explanation": "Secret explanation",
        "origin": "from_material",
        "source_file": "filename.pdf",
        "source_type": "slide",
        "source_page": 3,
    }
    rows = [
        question_row(quiz["id"], i, text=f"Question {i}?", options=["W", "X", "Y", "Z"], answer=2, **hidden)
        for i in range(mcq)
    ]
    rows += [
        question_row(
            quiz["id"],
            mcq + i,
            type="short",
            text=f"Why {i}?",
            options=None,
            answer=None,
            suggested_answer="SHA-answer",
            **hidden,
        )
        for i in range(short)
    ]
    await insert(*rows)
    return await act(c, quiz["id"], "publish")


async def student(c, method, quiz_id, path="", expect=200, i=0, **kw):
    kw = {"uid": c.student_user_ids[i], "role": "student", **kw}
    return await call(c, method, f"{MINE}/{quiz_id}/attempt{path}", expect, **kw)


async def start(c, quiz_id, expect=201, **kw):
    return await student(c, "POST", quiz_id, expect=expect, **kw)


async def save(c, quiz_id, question_id, body, expect=200, **kw):
    return await student(c, "PUT", quiz_id, f"/answers/{question_id}", expect, json=body, **kw)


async def submit(c, quiz_id, expect=200, **kw):
    return await student(c, "POST", quiz_id, "/submit", expect, **kw)


async def quiz_ids(quiz_id) -> list[int]:
    async with AsyncSessionLocal() as db:
        return [q.id for q in await quiz_publish.published_questions(db, quiz_id)]
