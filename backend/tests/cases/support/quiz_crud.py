




from app.core.database import AsyncSessionLocal


from app.core.timezone import now_myt



from app.models.quiz import QuizQuestion


URL = "/lecturer/quizzes"


def graded(c, **over) -> dict:
    return {"course_id": c.course_id, "title": "Week 5", "type": "graded", **over}


def game(c, **over) -> dict:
    return graded(c, type="game", **over)


async def call(c, method, url, expect, *, uid=None, role="lecturer", **kw):
    async with c.client(uid or c.lecturer_user_id, role) as api:
        r = await api.request(method, url, **kw)
    assert r.status_code == expect, r.text
    return r.json() if r.content else None


async def create(c, body=None, expect=201, **kw):
    return await call(c, "POST", URL, expect, json=body or graded(c), **kw)


async def insert(*rows):
    async with AsyncSessionLocal() as db:
        db.add_all(rows)
        await db.commit()
        return [r.id for r in rows]


def question_row(quiz_id, position=0, **over) -> QuizQuestion:
    values = {
        "quiz_id": quiz_id,
        "position": position,
        "type": "mcq",
        "text": "2+2?",
        "options": ["3", "4"],
        "answer": 1,
        "topic": "Sums",
        "origin": "extended",
        "approved": False,
        "created_at": now_myt(),
        "updated_at": now_myt(),
        **over,
    }
    return QuizQuestion(**values)
