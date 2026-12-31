

from datetime import datetime

import pytest

from sqlalchemy import select

from app.core.database import AsyncSessionLocal


from app.models.audit import AuditLog






from app.services import quiz_store


from tests.cases.support.quiz_crud import URL

from tests.cases.support.quiz_crud import call

from tests.cases.support.quiz_crud import create

from tests.cases.support.quiz_crud import insert

from tests.cases.support.quiz_crud import question_row

MINE = "/student/me/quizzes"

NOW = datetime(2026, 12, 1, 9, 0)


@pytest.fixture
def clock(monkeypatch):
    class Clock:
        now = NOW

        def __call__(self):
            return self.now

    c = Clock()
    monkeypatch.setattr(quiz_store, "clock", c)
    return c


async def ready(c, body=None, approved=1, unapproved=0) -> dict:
    """A draft with approved and unapproved questions."""
    quiz = await create(c, body)
    await insert(
        *(
            question_row(
                quiz["id"], i, text=f"Secret question {i}", approved=i < approved, explanation="Secret explanation"
            )
            for i in range(approved + unapproved)
        )
    )
    return quiz


async def act(c, qid, action, expect=200, **kw):
    return await call(c, "POST", f"{URL}/{qid}/{action}", expect, **kw)


async def published(c, body=None, **kw) -> dict:
    return await act(c, (await ready(c, body, **kw))["id"], "publish")


async def cards(c, i=0, expect=200, **kw):
    kw = {"uid": c.student_user_ids[i], "role": "student", **kw}
    body = await call(c, "GET", MINE, expect, **kw)
    return body["quizzes"] if expect == 200 else body


async def audits(*actions) -> list[AuditLog]:
    async with AsyncSessionLocal() as db:
        return list(
            (await db.execute(select(AuditLog).where(AuditLog.action.in_(actions)).order_by(AuditLog.id))).scalars()
        )
