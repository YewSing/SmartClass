"""The analytics CSV per section of the lecturer app (`export.csv?section=`), FR-707.

The default (`everything`) stays the per-student file; each section has its own table, same access checks."""
import csv
import io

import pytest

from tests.test_analytics_alert_followup import mark, with_alerts
from tests.test_analytics_alerts import eval_clock  # noqa: F401 (fixture)
from tests.test_analytics_indicators_db import week
from tests.test_analytics_views import admin_user_id, full_term, get, url
from tests.test_quiz_publish import clock  # noqa: F401 (fixture)

pytestmark = pytest.mark.db


def rows(r) -> list[dict]:
    return list(csv.DictReader(io.StringIO(r.text)))


async def export(c, section=None, expect=200, **params):
    if section is not None:
        params["section"] = section
    return await get(c, url(c, "/export.csv"), expect, **params)


async def test_default_and_everything_are_the_per_student_file(test_class, clock):  # noqa: F811
    c = test_class
    await full_term(c)
    default, everything, students = await export(c), await export(c, "everything"), await export(c, "students")
    assert default.text == everything.text == students.text
    assert rows(default)[0]["Matric no"] == "SH000001" and len(rows(default)) == 4
    assert 'filename="analytics_SH101.csv"' in default.headers["content-disposition"]
    assert 'filename="analytics_SH101.csv"' in everything.headers["content-disposition"]
    assert 'filename="analytics_SH101_students.csv"' in students.headers["content-disposition"]


async def test_attendance_section_one_row_per_class(test_class, clock):  # noqa: F811
    c = test_class
    await full_term(c)
    r = await export(c, "attendance")
    assert 'filename="analytics_SH101_attendance.csv"' in r.headers["content-disposition"]
    got = rows(r)
    assert [(x["Date"], x["Present"], x["Late"], x["Excused"], x["Absent"], x["Attendance rate %"]) for x in got] == [
        (week(1).isoformat(), "3", "0", "0", "1", "75.0"), (week(2).isoformat(), "2", "1", "0", "1", "75.0"),
        (week(3).isoformat(), "2", "0", "1", "1", "66.7"), (week(4).isoformat(), "3", "0", "0", "1", "75.0")]
    assert not any("matric" in h.lower() or "name" == h.lower() for h in got[0])     # class level only
    # the range applies, and its dates are in the name
    r = await export(c, "attendance", **{"from": week(3).isoformat(), "to": week(4).isoformat()})
    assert len(rows(r)) == 2
    assert 'filename="analytics_SH101_attendance_20261019_20261026.csv"' in r.headers["content-disposition"]


async def test_participation_section_class_level_only(test_class, clock):  # noqa: F811
    c = test_class
    await full_term(c)
    got = rows(await export(c, "participation"))
    assert len(got) == 4
    w1 = got[0]
    assert (w1["Expected students"], w1["Questions"], w1["Anonymous questions"], w1["Participation"],
            w1["Participation per student"], w1["I don't understand"]) == ("4", "3", "2", "5", "1.25", "1")
    assert not any("matric" in h.lower() for h in w1)          # no identity: confusion only per session (FR-515)


async def test_quizzes_section_graded_games_and_topics_apart(test_class, clock):  # noqa: F811
    c = test_class
    await full_term(c)
    got = rows(await export(c, "quizzes"))
    kinds = [x["Kind"] for x in got]
    assert kinds == ["Graded quiz"] * 3 + ["Live game", "Graded topic", "Game topic", "Game topic"]
    assert list(got[0]) == ["Kind", "Name", "Date", "Students", "Average or correct %", "Lowest %", "Highest %",
                            "Answers", "Level"]
    for quiz in got[:3]:
        assert 0 <= float(quiz["Lowest %"]) <= float(quiz["Average or correct %"]) <= float(quiz["Highest %"]) <= 100
    game = got[3]
    assert (game["Students"], game["Average or correct %"], game["Answers"], game["Lowest %"]) == ("1", "50.0", "2", "")
    topic = {(x["Kind"], x["Name"]): x for x in got[4:]}
    word = topic[("Graded topic", "Topicword")]
    assert round(float(word["Average or correct %"])) == 67 and word["Level"] == "Fair"
    assert topic[("Game topic", "Other")]["Level"] == "Not enough answers yet"


async def test_at_risk_section_is_the_working_list(test_class, eval_clock, clock):  # noqa: F811
    c = test_class
    s1, s2, *_ = c.student_ids
    empty = rows(await export(c, "at_risk"))
    assert empty == []
    found = await with_alerts(c)
    await mark(c, found[s1].id, {"status": "followed_up", "note": "=cmd note"})
    r = await export(c, "at_risk")
    assert 'filename="analytics_SH101_at_risk.csv"' in r.headers["content-disposition"]
    got = {x["Matric no"]: x for x in rows(r)}
    assert set(got) == {"SH000001", "SH000002"}
    one = got["SH000001"]
    assert (one["Rule"], one["Follow-up"], one["Note"]) == ("Low attendance", "followed up", "'=cmd note")
    assert "66.7%" in one["Evidence"] and one["Since"] and one["Followed up on"]
    assert got["SH000002"]["Follow-up"] == ""
    # the list is today's whatever the range, so the name has no dates
    r = await export(c, "at_risk", **{"from": week(1).isoformat(), "to": week(2).isoformat()})
    assert 'filename="analytics_SH101_at_risk.csv"' in r.headers["content-disposition"]
    assert len(rows(r)) == 2
    # dismissed alerts leave the working list, and the file, as in the At-risk tab
    await mark(c, found[s2].id, {"status": "dismissed"})
    assert [x["Matric no"] for x in rows(await export(c, "at_risk"))] == ["SH000001"]


async def test_unknown_section_is_422(test_class):
    c = test_class
    await export(c, "grades", 422)


@pytest.mark.parametrize("section", ["attendance", "participation", "quizzes", "students", "at_risk"])
async def test_every_section_only_for_the_teaching_lecturer(test_class, section):
    c = test_class
    path = url(c, "/export.csv")
    await get(c, path, 403, uid=c.other_lecturer_user_id, section=section)
    await get(c, path, 403, uid=c.student_user_ids[0], role="student", section=section)
    await get(c, url(c, "/export.csv", occ=c.other_occurrence_id), 403, section=section)
    admin = await admin_user_id()
    await get(c, path, 403, uid=admin, role="admin", section=section)
    await get(c, path, 200, section=section)
