






from tests.cases.support.quiz_crud import URL

from tests.cases.support.quiz_crud import call


def mcq(text="2+2?", **over) -> dict:
    return {
        "type": "mcq",
        "text": text,
        "options": ["3", "4"],
        "answer": 1,
        "topic": "Sums",
        "origin": "from_material",
        "source_file": "w5.pdf",
        "source_type": "slide",
        "source_page": 3,
        "explanation": "Count.",
        **over,
    }


async def add(c, qid, body, expect=201, **kw):
    return await call(c, "POST", f"{URL}/{qid}/questions", expect, json=body, **kw)


async def edit(c, qid, question_id, body, expect=200, **kw):
    return await call(c, "PUT", f"{URL}/{qid}/questions/{question_id}", expect, json=body, **kw)


async def remove(c, qid, question_id, expect=200, **kw):
    return await call(c, "DELETE", f"{URL}/{qid}/questions/{question_id}", expect, **kw)


async def order(c, qid, ids, expect=200, **kw):
    return await call(c, "PUT", f"{URL}/{qid}/questions/order", expect, json={"question_ids": ids}, **kw)


async def approve(c, qid, ids, approved=True, expect=200, **kw):
    return await call(
        c, "PUT", f"{URL}/{qid}/questions/approval", expect, json={"question_ids": ids, "approved": approved}, **kw
    )


def texts(quiz) -> list[str]:
    assert [q["position"] for q in quiz["questions"]] == list(range(len(quiz["questions"])))
    return [q["text"] for q in quiz["questions"]]


def ids(quiz) -> list[int]:
    return [q["id"] for q in quiz["questions"]]
