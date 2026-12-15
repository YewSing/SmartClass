"""Lecturer analytics — class dashboard, student view, CSV (FR-703, FR-704, FR-707, FR-714, FR-716).
Data goes in through M3/M5/M6 as in the indicator tests; the views read it back over HTTP."""
import csv
import io
import json

import pytest

from app.core.database import AsyncSessionLocal
from app.core.security import hash_password
from app.models.user import User
from tests.test_analytics_indicators_db import events, term, week
from tests.test_quiz_attempts import quiz_with
from tests.test_quiz_publish import act, clock  # noqa: F401 (clock: fixture)
from tests.test_quiz_read import game_with, play
from tests.test_quiz_results import take

pytestmark = pytest.mark.db


@pytest.fixture(autouse=True)
def _fixed_time(clock):     # noqa: F811
    """Quiz attempts run on the fake clock."""


def url(c, tail: str = "", occ: int | None = None) -> str:
    return f"/lecturer/classes/{occ or c.occurrence_id}/analytics{tail}"


async def get(c, path, expect=200, uid=None, role="lecturer", **params):
    async with c.client(uid or c.lecturer_user_id, role) as http:
        r = await http.get(path, params=params)
    assert r.status_code == expect, r.text
    return r


async def admin_user_id() -> int:
    async with AsyncSessionLocal() as db:
        u = User(email="shino.admin@um.edu.my", password_hash=hash_password("x"), role="admin", name="Admin",
                 status="active")
        db.add(u)
        await db.commit()
        return u.id


async def full_term(c):
    """The indicator tests' four weeks plus class events, three graded quizzes (student 1: 100, 100, 0) and one game."""
    s1, s2, *_ = c.student_ids
    w = await term(c)
    await events(w[0], (s1, "poll_voted", False), (s1, "question_asked", False), (s1, "question_asked", True),
                 (s1, "reaction", False), (s2, "question_asked", True), (s2, "confusion", False))
    await events(w[1], (s1, "reaction", False))
    await events(w[2], (s1, "poll_voted", False))
    for answer in (2, 2, 0):
        quiz = await quiz_with(c, mcq=1)
        await take(c, quiz, answer)
        await act(c, quiz["id"], "close")
    game_quiz = await game_with(c, "Topicword", "Other")
    await play(game_quiz, s1, 1, 0)
    return w


async def test_class_dashboard(shino_class):
    c = shino_class
    w1, w2, w3, w4 = await full_term(c)
    d = (await get(c, url(c))).json()
    assert (d["course_code"], d["course_name"], d["occurrence_id"], d["student_count"]) == (
        "SH101", "Shino Test Course", c.occurrence_id, 4)

    # attendance trend by session (FR-703): late attended, excused left out of the rate
    assert [(s["session_id"], s["present"], s["late"], s["excused"], s["absent"], s["rate"])
            for s in d["attendance_trend"]] == [
        (w1, 3, 0, 0, 1, 75.0), (w2, 2, 1, 0, 1, 75.0), (w3, 2, 0, 1, 1, 66.7), (w4, 3, 0, 0, 1, 75.0)]
    assert d["attendance_trend"][0]["date"] == week(1).isoformat()

    # participation trend: class level, anonymous questions included without identity (FR-713)
    p = {s["session_id"]: s for s in d["participation_trend"]}
    assert (p[w1]["questions"], p[w1]["anonymous_questions"], p[w1]["participation"], p[w1]["expected"]) == (3, 2, 5, 4)
    assert (p[w1]["per_student"], p[w2]["per_student"], p[w3]["per_student"], p[w4]["per_student"]) == (
        1.25, 0.25, 0.33, 0.0)
    assert "student_id" not in p[w1]

    # lowest-engagement sessions (FR-716)
    assert [s["session_id"] for s in d["lowest_engagement_sessions"]] == [w4, w2, w3]

    # quiz performance by quiz, graded and game apart
    assert [(q["takers"], q["complete"], q["average"]) for q in d["graded_quizzes"]] == [
        (1, 1, 100.0), (1, 1, 100.0), (1, 1, 0.0)]
    [g] = d["games"]
    assert (g["players"], g["answers"], g["correct_rate"]) == (1, 2, 0.5)

    # by topic, and most-missed topics only with enough data
    topics = {(t["quiz_type"], t["topic"]): t for t in d["topics"]}
    assert (topics[("graded", "Topicword")]["question_count"], topics[("graded", "Topicword")]["correct_rate"],
            topics[("graded", "Topicword")]["enough_data"]) == (3, 0.67, True)
    assert topics[("game", "Other")]["correct_rate"] == 0.0 and not topics[("game", "Other")]["enough_data"]
    assert [(t["quiz_type"], t["topic"]) for t in d["most_missed_topics"]] == [("graded", "Topicword")]

    # at-risk: student 1 (66.7%) and student 2 (25%) are under 80% attendance; student 1's participation
    # also fell from 3 (week 1) to 1 and 0 (weeks 2 and 4; week 3 excused), more than half (FR-708 d)
    rows = {r["matric_no"]: r for r in d["students"]}
    assert d["at_risk_count"] == 2
    assert rows["SH000001"]["at_risk"] == ["attendance_rate", "participation_drop"]
    assert rows["SH000002"]["at_risk"] == ["attendance_rate"]
    assert rows["SH000003"]["at_risk"] == [] and rows["SH000003"]["attendance_rate"] == 100.0
    # student 2 asked only anonymously: nothing per student (FR-713); confusion never per student (FR-515),
    # only in the session figures
    assert rows["SH000002"]["questions"] == 0
    assert all("confusion" not in r for r in d["students"])
    assert p[w1]["confusion"] == 1
    assert (rows["SH000001"]["graded_average"], rows["SH000001"]["graded_trend"]) == (66.7, "down")


async def test_empty_class_says_not_enough_data(shino_class):
    c = shino_class
    d = (await get(c, url(c))).json()
    assert (d["at_risk_count"], d["attendance_trend"], d["graded_quizzes"], d["most_missed_topics"]) == (0, [], [], [])
    assert all(not r["attendance_enough_data"] and not r["graded_enough_data"] for r in d["students"])


async def test_date_range(shino_class):
    c = shino_class
    _w1, _w2, w3, w4 = await term(c)
    d = (await get(c, url(c), **{"from": week(3).isoformat(), "to": week(4).isoformat()})).json()
    assert [s["session_id"] for s in d["attendance_trend"]] == [w3, w4]
    assert (d["from_date"], d["to_date"]) == (week(3).isoformat(), week(4).isoformat())
    await get(c, url(c), 422, **{"from": week(4).isoformat(), "to": week(1).isoformat()})


async def test_student_view(shino_class):
    c = shino_class
    w1, _w2, w3, w4 = await full_term(c)
    s1, s2, *_ = c.student_ids
    v = (await get(c, url(c, f"/students/{s1}"))).json()
    ind = v["indicators"]
    assert (ind["matric_no"], ind["attendance"]["rate"], ind["participation"]["questions"]) == ("SH000001", 66.7, 1)
    assert [p["percent"] for p in ind["graded"]["scores"]] == [100.0, 100.0, 0.0]
    assert [(m["session_id"], m["status"]) for m in v["attendance_by_session"]][::2] == [(w1, "present"),
                                                                                       (w3, "excused")]
    assert len(v["attendance_by_session"]) == 4 and v["attendance_by_session"][-1]["session_id"] == w4
    rate, drop = v["at_risk"]
    assert (rate["rule"], rate["value"], rate["threshold"]) == ("attendance_rate", 66.7, 80.0)
    assert (drop["rule"], drop["value"], drop["threshold"]) == ("participation_drop", 0.83, 0.5)
    assert "down from 3.00" in drop["detail"]
    # the anonymous-only asker's own figures show no question (FR-713)
    v2 = (await get(c, url(c, f"/students/{s2}"))).json()
    assert v2["indicators"]["participation"]["questions"] == 0
    # student 2 pressed "I don't understand" in week 1: never shown against their name (FR-515)
    assert "confusion" not in v2["indicators"]["participation"]
    assert all("confusion" not in row for row in v2["indicators"]["participation"]["by_session"])
    assert "confusion" not in json.dumps(v2).lower()
    # a student who isn't in the course
    await get(c, url(c, f"/students/{c.outsider_student_id}"), 404)


async def test_csv_export(shino_class):
    c = shino_class
    await full_term(c)
    async with AsyncSessionLocal() as db:
        (await db.get(User, c.student_user_ids[3])).name = "=HYPERLINK(\"x\")"
        await db.commit()
    r = await get(c, url(c, "/export.csv"))
    assert r.headers["content-type"].startswith("text/csv")
    assert 'filename="analytics_SH101.csv"' in r.headers["content-disposition"]
    rows = list(csv.DictReader(io.StringIO(r.text)))
    by = {row["Matric no"]: row for row in rows}
    assert list(by) == ["SH000001", "SH000002", "SH000003", "SH000004"]
    assert (by["SH000001"]["Attendance rate %"], by["SH000001"]["Graded average %"],
            by["SH000001"]["At-risk rules"]) == ("66.7", "66.7", "attendance_rate; participation_drop")
    assert by["SH000002"]["Questions"] == "0"
    assert by["SH000004"]["Name"].startswith("'=")
    assert by["SH000003"]["Not enough data"] == "graded quizzes"
    # no anonymous or confusion figure per student (FR-713, FR-515)
    assert not any("anonymous" in h.lower() or "confusion" in h.lower() for h in rows[0])
    r = await get(c, url(c, "/export.csv"), **{"from": week(1).isoformat(), "to": week(2).isoformat()})
    assert 'filename="analytics_SH101_20261005_20261012.csv"' in r.headers["content-disposition"]


@pytest.mark.parametrize("tail", ["", "/export.csv", "/students/{s1}"])
async def test_only_the_teaching_lecturer_or_an_admin(shino_class, tail):
    c = shino_class
    await term(c)
    path = url(c, tail.format(s1=c.student_ids[0]))
    await get(c, path, 403, uid=c.other_lecturer_user_id)                  # teaches SH202, not SH101 (FR-714)
    await get(c, path, 403, uid=c.student_user_ids[0], role="student")
    await get(c, url(c, tail.format(s1=c.student_ids[0]), occ=c.other_occurrence_id), 403)   # the other way round
    await get(c, url(c, tail.format(s1=c.student_ids[0]), occ=999999), 403)                 # unknown: still 403
    admin = await admin_user_id()
    await get(c, path, 200, uid=admin, role="admin")
    await get(c, url(c, tail.format(s1=c.student_ids[0]), occ=999999), 404, uid=admin, role="admin")
    await get(c, path, 200)
    async with c.client() as http:
        assert (await http.get(path)).status_code in (401, 403)
