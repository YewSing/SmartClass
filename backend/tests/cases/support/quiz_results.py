









from tests.cases.support.quiz_attempts import MINE

from tests.cases.support.quiz_attempts import quiz_ids

from tests.cases.support.quiz_attempts import save

from tests.cases.support.quiz_attempts import start

from tests.cases.support.quiz_attempts import submit

from tests.cases.support.quiz_crud import URL

from tests.cases.support.quiz_crud import call

BOTH, MARKS, ANSWERS, NEITHER = (True, True), (True, False), (False, True), (False, False)


async def release(c, quiz, parts=BOTH, expect=200, **kw):
    kw.setdefault("json", {"marks": parts[0], "answers": parts[1]})
    return await call(c, "PUT", f"{URL}/{quiz['id']}/release", expect, **kw)


async def results(c, quiz, expect=200, **kw):
    return await call(c, "GET", f"{URL}/{quiz['id']}/results", expect, **kw)


async def result(c, quiz, expect=200, i=0, **kw):
    kw = {"uid": c.student_user_ids[i], "role": "student", **kw}
    return await call(c, "GET", f"{MINE}/{quiz['id']}/result", expect, **kw)


async def take(c, quiz, *given, i=0, done=True):
    """Student `i` answers the questions in order: an option, a text or None."""
    await start(c, quiz["id"], i=i)
    for qid, answer in zip(await quiz_ids(quiz["id"]), given, strict=True):
        if answer is not None:
            body = {"text": answer} if isinstance(answer, str) else {"option_index": answer}
            await save(c, quiz["id"], qid, body, i=i)
    if done:
        await submit(c, quiz["id"], i=i)
