

from tests.cases.support.quiz_crud import call

from tests.cases.support.quiz_publish import MINE


async def board(c, quiz, i=None, expect=200, number=None, **kw):
    """The game's leaderboard: the lecturer's, or student i's."""
    params = {"number": number} if number is not None else {}
    if i is None:
        return await call(c, "GET", f"/lecturer/quizzes/{quiz['id']}/game/leaderboard", expect, params=params, **kw)
    return await call(
        c,
        "GET",
        f"{MINE}/{quiz['id']}/game/leaderboard",
        expect,
        params=params,
        uid=c.student_user_ids[i],
        role="student",
        **kw,
    )
