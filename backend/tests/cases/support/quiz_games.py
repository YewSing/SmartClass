







from app.core.security import create_access_token








from tests.cases.support.interaction_ws import WSClient

from tests.cases.support.quiz_attempts import quiz_ids

from tests.cases.support.quiz_crud import URL

from tests.cases.support.quiz_crud import call

from tests.cases.support.quiz_crud import create

from tests.cases.support.quiz_crud import game

from tests.cases.support.quiz_crud import insert

from tests.cases.support.quiz_crud import question_row

from tests.cases.support.quiz_publish import MINE

from tests.cases.support.quiz_publish import act


async def game_quiz(c, mcq=3, short=0, seconds=20, **over) -> dict:
    """A published game (right option: 2) whose questions carry things nobody may get early."""
    quiz = await create(c, game(c, timer_seconds=seconds, **over))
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


async def host(c, quiz, action="", number=None, expect=200, method="POST", **kw):
    if number is not None:
        kw["json"] = {"number": number}
    return await call(c, method, f"{URL}/{quiz['id']}/game{'/' + action if action else ''}", expect, **kw)


async def start(c, quiz, expect=201, **kw):
    return await host(c, quiz, expect=expect, **kw)


async def seen_by_host(c, quiz, expect=200, **kw):
    return await host(c, quiz, method="GET", expect=expect, **kw)


async def student(c, method, quiz, path="", i=0, expect=200, **kw):
    kw = {"uid": c.student_user_ids[i], "role": "student", **kw}
    return await call(c, method, f"{MINE}/{quiz['id']}/game{path}", expect, **kw)


async def join(c, quiz, i=0, **kw):
    return await student(c, "POST", quiz, "/join", i, **kw)


async def seen(c, quiz, i=0, **kw):
    return await student(c, "GET", quiz, "", i, **kw)


async def answer(c, quiz, question_id, body, i=0, **kw):
    return await student(c, "PUT", quiz, f"/answers/{question_id}", i, json=body, **kw)


async def choose(c, quiz, question_id, option, i=0, **kw):
    return await answer(c, quiz, question_id, {"option_index": option}, i, **kw)


async def playing(c, players=1, release=True, **kw) -> tuple[dict, list[int]]:
    """A started game with players, at question 1; with its question ids."""
    quiz = await game_quiz(c, **kw)
    await start(c, quiz)
    for i in range(players):
        await join(c, quiz, i)
    if release:
        await host(c, quiz, "release", 1)
    return quiz, await quiz_ids(quiz["id"])


class GameWS(WSClient):
    def __init__(self, quiz, token):
        super().__init__(0, token)
        self.path = f"/quizzes/{quiz['id']}/game/ws"

    async def state(self) -> dict:
        msg = await self.recv()
        assert msg.pop("type") == "state", msg
        return msg

    async def nothing(self) -> None:
        assert await self.drain() == []


def as_student(c, quiz, i=0):
    return GameWS(quiz, create_access_token(c.student_user_ids[i], "student"))
