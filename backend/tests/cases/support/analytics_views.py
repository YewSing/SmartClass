






from tests.cases.support.analytics_indicators_db import events

from tests.cases.support.analytics_indicators_db import term

from tests.cases.support.quiz_attempts import quiz_with

from tests.cases.support.quiz_publish import act

from tests.cases.support.quiz_read import game_with

from tests.cases.support.quiz_read import play

from tests.cases.support.quiz_results import take


async def full_term(c):
    """The indicator tests' four weeks plus class events, three graded quizzes (student 1: 100, 100, 0) and one game."""
    s1, s2, *_ = c.student_ids
    w = await term(c)
    await events(
        w[0],
        (s1, "poll_voted", False),
        (s1, "question_asked", False),
        (s1, "question_asked", True),
        (s1, "reaction", False),
        (s2, "question_asked", True),
        (s2, "confusion", False),
    )
    await events(w[1], (s1, "reaction", False))
    await events(w[2], (s1, "poll_voted", False))
    for answer in (2, 2, 0):
        quiz = await quiz_with(c, mcq=1)
        await take(c, quiz, answer)
        await act(c, quiz["id"], "close")
    game_quiz = await game_with(c, "Topicword", "Other")
    await play(game_quiz, s1, 1, 0)
    return w
