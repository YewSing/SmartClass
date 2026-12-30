





from tests.cases.support.quiz_crud import URL

from tests.cases.support.quiz_crud import call


async def auto(c, quiz, on, expect=200, **kw):
    return await call(c, "POST", f"{URL}/{quiz['id']}/game/auto", expect, json={"on": on}, **kw)
