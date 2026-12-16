"""A student's own insights (FR-705) — `GET /student/me/insights?course_id=`.
Data goes in through M3/M5/M6 as in the indicator and view tests; the student reads it back over HTTP."""
import json

import pytest

from app.core.database import AsyncSessionLocal
from app.models.class_ import ClassOccurrence
from tests.test_analytics_indicators_db import term, week
from tests.test_analytics_views import admin_user_id, full_term
from tests.test_quiz_attempts import quiz_with
from tests.test_quiz_publish import act, clock  # noqa: F401 (clock: fixture)
from tests.test_quiz_results import BOTH, MARKS, release, take

pytestmark = pytest.mark.db

URL = "/student/me/insights"


@pytest.fixture(autouse=True)
def _fixed_time(clock):     # noqa: F811
    """Quiz attempts run on the fake clock."""


async def get(c, i=0, expect=200, uid=None, role="student", **params):
    params.setdefault("course_id", c.course_id)
    async with c.client(uid or c.student_user_ids[i], role) as http:
        r = await http.get(URL, params=params)
    assert r.status_code == expect, r.text
    return r


async def test_own_attendance_engagement_quizzes_and_topics(shino_class):
    c = shino_class
    w1, _w2, w3, w4 = await full_term(c)
    d = (await get(c)).json()
    assert (d["course_code"], d["course_name"], d["course_id"]) == ("SH101", "Shino Test Course", c.course_id)

    # attendance: late counts as attended, excused isn't an absence (FR-308)
    a = d["attendance"]
    assert (a["rate"], a["absences"], a["excused"], a["counted_sessions"]) == (66.7, 1, 1, 3)
    marks = [(m["session_id"], m["status"]) for m in d["attendance_by_session"]]
    assert len(marks) == 4 and marks[0] == (w1, "present") and marks[2] == (w3, "excused") and marks[3][0] == w4

    # engagement: own polls, named questions and reactions (the anonymous question isn't counted, FR-713);
    # the week-3 poll is in the student's excused session, so it is left out like the session itself
    e = d["engagement"]
    assert (e["polls_answered"], e["questions"], e["reactions"], e["participation"], e["sessions"]) == (1, 1, 2, 4, 3)

    # graded results are not released yet (FR-616): nothing graded shows, games do
    assert (d["graded"]["scores"], d["graded"]["average"], d["topic_mastery"]["graded"]) == ([], None, [])
    assert (d["games"]["games_played"], d["games"]["correct_rate"]) == (1, 0.5)
    assert [(t["quiz_type"], t["topic"]) for t in d["topic_mastery"]["game"]] == [("game", "Other"),
                                                                                  ("game", "Topicword")]


async def test_graded_results_appear_once_released(shino_class):
    c = shino_class
    quiz = await quiz_with(c, mcq=2)
    await take(c, quiz, 2, 0)
    await act(c, quiz["id"], "close")
    assert (await get(c)).json()["graded"]["scores"] == []
    await release(c, quiz, BOTH)
    d = (await get(c)).json()
    assert [p["percent"] for p in d["graded"]["scores"]] == [50.0]
    assert [(t["quiz_type"], t["correct_count"]) for t in d["topic_mastery"]["graded"]] == [("graded", 1)]
    assert d["topic_mastery"]["game"] == []


async def test_marks_only_release_keeps_topic_correctness_hidden(shino_class):
    """FR-616: with marks released but answers not, the score shows but which questions were right doesn't."""
    c = shino_class
    quiz = await quiz_with(c, mcq=2)
    await take(c, quiz, 2, 0)
    await act(c, quiz["id"], "close")
    await release(c, quiz, MARKS)
    d = (await get(c)).json()
    assert [p["percent"] for p in d["graded"]["scores"]] == [50.0]
    assert all(t["correct_count"] == 0 and t["correct_rate"] is None for t in d["topic_mastery"]["graded"])


async def test_only_ever_the_callers_own_data(shino_class):
    c = shino_class
    await full_term(c)
    s1, s2, *_ = c.student_ids
    mine = (await get(c, 1)).json()                    # student 2: 25% attendance, one anonymous question
    assert mine["attendance"]["rate"] == 25.0 and mine["engagement"]["questions"] == 0
    # naming another student in the request changes nothing: there is no such parameter
    for extra in ({"student_id": s1}, {"student_id": s1, "matric_no": "SH000001"}):
        assert (await get(c, 1, **extra)).json() == mine
    # no identity or other student's figure in the reply
    text = json.dumps(mine)
    assert "SH000001" not in text and "Shino Student 1" not in text and "student_id" not in text
    # student 1 sees their own figures, not student 2's
    assert (await get(c, 0)).json()["attendance"]["rate"] == 66.7


async def test_only_enrolled_courses(shino_class):
    c = shino_class
    await term(c)
    async with AsyncSessionLocal() as db:
        other_course = (await db.get(ClassOccurrence, c.other_occurrence_id)).course_id
    await get(c, expect=403, course_id=other_course)                 # SH202: student 1 isn't in it
    await get(c, expect=403, course_id=999999)                       # unknown course
    await get(c, expect=403, uid=c.outsider_user_id)                 # not enrolled in SH101
    await get(c, expect=422, course_id=None)                         # course_id is required
    await get(c, expect=422, **{"from": week(4).isoformat(), "to": week(1).isoformat()})


async def test_students_only(shino_class):
    c = shino_class
    await get(c, expect=403, uid=c.lecturer_user_id, role="lecturer")
    await get(c, expect=403, uid=await admin_user_id(), role="admin")
    async with c.client() as http:
        assert (await http.get(URL, params={"course_id": c.course_id})).status_code in (401, 403)


async def test_empty_course_says_not_enough_data(shino_class):
    c = shino_class
    d = (await get(c)).json()
    assert d["attendance_by_session"] == [] and d["attendance"]["rate"] is None
    assert not any(d[k]["enough_data"] for k in ("attendance", "engagement", "graded", "games"))


async def test_date_range(shino_class):
    c = shino_class
    _w1, _w2, w3, w4 = await term(c)
    d = (await get(c, 1, **{"from": week(3).isoformat(), "to": week(4).isoformat()})).json()
    assert [m["session_id"] for m in d["attendance_by_session"]] == [w3, w4]
    assert (d["from_date"], d["to_date"]) == (week(3).isoformat(), week(4).isoformat())
