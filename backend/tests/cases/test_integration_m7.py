"""Integration tests of Module 7 through the API: class analytics, student insights, at-risk alerts and exports.

`term` gives four finished classes. Student 1 is present, late, excused, absent (66.7%), student 2 is absent three
times and then present (25%), students 3 and 4 are always present.
"""
import io
import json
from datetime import timedelta

import pytest
from openpyxl import load_workbook
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.audit import AuditLog
from app.services import session_service
from app.services.analytics import alerts
from tests.cases.steps import as_user, lecturer, notifications, student
from tests.cases.support.analytics_alerts import T0, eval_clock, week_session  # noqa: F401 (eval_clock: fixture)
from tests.cases.support.analytics_indicators_db import events, term, week
from tests.cases.support.analytics_views import full_term
from tests.cases.support.quiz_attempts import quiz_with
from tests.cases.support.quiz_publish import act, clock  # noqa: F401 (clock: fixture)
from tests.cases.support.quiz_results import release, take

pytestmark = pytest.mark.db


@pytest.fixture(autouse=True)
def _controlled_clock(clock):     # noqa: F811
    """Quiz attempts run on a controlled clock."""


def analytics(c, path=""):
    return f"/lecturer/classes/{c.occurrence_id}/analytics{path}"


async def insights(c, n):
    return await student(c, n, "GET", "/student/me/insights", params={"course_id": c.course_id})


async def at_risk(c):
    """Matric number of each student on the at-risk list, with the rules they meet."""
    found = (await lecturer(c, "GET", analytics(c, "/alerts")))["students"]
    return {s["matric_no"]: [a["rule"] for a in s["alerts"]] for s in found}


async def student_row(c, n):
    dashboard = await lecturer(c, "GET", analytics(c))
    return next(row for row in dashboard["students"] if row["student_id"] == c.student_ids[n - 1])


async def follow_up_first_alert(c, body):
    alert = (await lecturer(c, "GET", analytics(c, "/alerts")))["students"][0]["alerts"][0]
    return await lecturer(c, "POST", analytics(c, f"/alerts/{alert['id']}/follow-up"), json=body)


async def test_itc_07_01_anonymous_questions_are_not_counted_for_a_student(test_class):
    c = test_class
    first_class, *_ = await term(c)
    me = c.student_ids[0]
    await events(first_class, (me, "question_asked", False), (me, "question_asked", True))
    assert (await student_row(c, 1))["questions"] == 1
    trend = (await lecturer(c, "GET", analytics(c)))["participation_trend"]
    assert trend[0]["questions"] == 2      # both count for the class


async def test_itc_07_02_course_dashboard_shows_the_main_figures(test_class):
    c = test_class
    await full_term(c)
    dashboard = await lecturer(c, "GET", analytics(c))
    assert [s["rate"] for s in dashboard["attendance_trend"]] == [75.0, 75.0, 66.7, 75.0]
    assert len(dashboard["participation_trend"]) == 4
    assert [q["average"] for q in dashboard["graded_quizzes"]] == [100.0, 100.0, 0.0]
    assert dashboard["at_risk_count"] == 2


async def test_itc_07_03_time_range_changes_the_figures(test_class):
    c = test_class
    classes = await term(c)
    everything = await lecturer(c, "GET", analytics(c))
    assert [s["session_id"] for s in everything["attendance_trend"]] == classes
    one_week = await lecturer(c, "GET", analytics(c), params={"from": week(3).isoformat(), "to": week(3).isoformat()})
    assert [s["session_id"] for s in one_week["attendance_trend"]] == [classes[2]]


async def test_itc_07_04_most_missed_topics_and_least_engaged_classes(test_class):
    c = test_class
    classes = await full_term(c)
    dashboard = await lecturer(c, "GET", analytics(c))
    assert [t["topic"] for t in dashboard["most_missed_topics"]] == ["Topicword"]
    assert dashboard["lowest_engagement_sessions"][0]["session_id"] == classes[3]      # no activity at all


async def test_itc_07_05_lecturer_can_view_one_student(test_class):
    c = test_class
    await full_term(c)
    details = await lecturer(c, "GET", analytics(c, f"/students/{c.student_ids[0]}"))
    assert details["indicators"]["attendance"]["rate"] == 66.7
    assert details["indicators"]["graded"]["trend"] == "down"
    assert "attendance_rate" in [hit["rule"] for hit in details["at_risk"]]


async def test_itc_07_06_student_sees_only_their_own_insights(test_class):
    c = test_class
    await term(c)
    assert (await insights(c, 1))["attendance"]["rate"] == 66.7
    mine = await insights(c, 2)
    assert mine["attendance"]["rate"] == 25.0
    asked_for_another = await student(c, 2, "GET", "/student/me/insights",
                                      params={"course_id": c.course_id, "student_id": c.student_ids[0]})
    assert asked_for_another == mine


async def test_itc_07_07_unreleased_results_are_not_in_the_insights(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=2)
    await take(c, quiz, 2, 0)
    await act(c, quiz["id"], "close")
    assert (await insights(c, 1))["graded"]["scores"] == []
    await release(c, quiz)
    assert [s["percent"] for s in (await insights(c, 1))["graded"]["scores"]] == [50.0]


async def test_itc_07_08_not_enough_data(test_class):
    c = test_class
    for n in (1, 2):
        await week_session(c, n, "absent")
    assert (await insights(c, 1))["attendance"]["enough_data"] is False
    row = await student_row(c, 1)
    assert (row["attendance_enough_data"], row["at_risk"]) == (False, [])


async def test_itc_07_09_analytics_can_be_exported(test_class):
    c = test_class
    await full_term(c)
    csv_file = await as_user(c, c.lecturer_user_id, "lecturer", "GET", analytics(c, "/export.csv"),
                             params={"section": "attendance"})
    assert csv_file.headers["content-type"].startswith("text/csv")
    assert len(csv_file.text.strip().splitlines()) == 5      # the header and four classes
    excel_file = await as_user(c, c.lecturer_user_id, "lecturer", "GET", analytics(c, "/export.xlsx"),
                               params={"sections": "attendance,quizzes"})
    assert load_workbook(io.BytesIO(excel_file.content)).sheetnames == [
        "Summary", "Attendance", "Graded quizzes", "Live games", "Topics"]


async def test_itc_07_10_thresholds_can_be_changed_and_a_rule_turned_off(test_class):
    c = test_class
    for n, status in enumerate(("present", "present", "present", "absent"), start=1):      # 75%
        await week_session(c, n, status)
    assert (await student_row(c, 1))["at_risk"] == ["attendance_rate"]
    await lecturer(c, "PUT", analytics(c, "/rules"), json={"min_attendance": 70})
    assert (await student_row(c, 1))["at_risk"] == []
    await lecturer(c, "PUT", analytics(c, "/rules"), json={"min_attendance": 80, "enabled": {"attendance_rate": False}})
    assert (await student_row(c, 1))["at_risk"] == []


async def test_itc_07_11_lecturer_is_alerted_once_and_can_follow_up(test_class, eval_clock):     # noqa: F811
    c = test_class
    await term(c)
    await alerts.run_due()
    eval_clock.now = T0 + timedelta(days=1)
    await alerts.run_due()
    assert [n.user_id for n in await notifications("at_risk.alert")] == [c.lecturer_user_id]
    saved = await follow_up_first_alert(c, {"status": "followed_up", "note": "Met after class"})
    assert (saved["follow_up"], saved["follow_up_note"]) == ("followed_up", "Met after class")


async def test_itc_07_12_lecturer_cannot_open_a_class_they_do_not_teach(test_class):
    c = test_class
    await as_user(c, c.other_lecturer_user_id, "lecturer", "GET", analytics(c), 403)


async def test_itc_07_13_indicators_match_the_recorded_data(test_class):
    c = test_class
    await full_term(c)
    details = (await lecturer(c, "GET", analytics(c, f"/students/{c.student_ids[0]}")))["indicators"]
    assert details["attendance"]["rate"] == 66.7                                # 2 of 3, the excused class left out
    assert details["participation"]["participation"] == 4                       # 1 poll, 1 question, 2 reactions
    assert [s["percent"] for s in details["graded"]["scores"]] == [100.0, 100.0, 0.0]
    assert details["graded"]["average"] == 66.7


async def test_itc_07_14_at_risk_students_are_found_after_a_class_ends(test_class, eval_clock):     # noqa: F811
    c = test_class
    for n in (1, 2):
        await week_session(c, n, "absent")
    await alerts.run_due()
    assert await at_risk(c) == {}
    async with AsyncSessionLocal() as db:      # nobody was recognised in this class, so everyone is absent
        await session_service.close_session(c.session_id, db, now=T0 + timedelta(minutes=5))
        await db.commit()
    await alerts.run_due()
    assert "consecutive_absences" in (await at_risk(c))["SH000001"]


async def test_itc_07_15_rules_are_checked_at_least_once_a_day(test_class, eval_clock):     # noqa: F811
    c = test_class
    assert c.course_id in [r.course_id for r in await alerts.run_due()]
    eval_clock.now = T0 + timedelta(hours=23)
    assert await alerts.run_due() == []
    eval_clock.now = T0 + timedelta(hours=24)
    assert c.course_id in [r.course_id for r in await alerts.run_due()]


async def test_itc_07_16_alert_is_cleared_and_raised_again(test_class, eval_clock):     # noqa: F811
    c = test_class
    await term(c)
    await alerts.run_due()
    assert "SH000001" in await at_risk(c)
    eval_clock.now = T0 + timedelta(days=1)
    for n in (5, 6):
        await week_session(c, n, "present")      # 4 of 5 classes: 80%
    await alerts.run_due()
    assert "SH000001" not in await at_risk(c)
    eval_clock.now = T0 + timedelta(days=2)
    await week_session(c, 7, "absent")           # 4 of 6 classes: 66.7%
    await alerts.run_due()
    assert (await at_risk(c))["SH000001"] == ["attendance_rate"]


async def test_itc_07_17_follow_ups_and_threshold_changes_are_in_the_audit_log(test_class, eval_clock):     # noqa: F811
    c = test_class
    await term(c)
    await alerts.run_due()
    await follow_up_first_alert(c, {"status": "acknowledged"})
    await lecturer(c, "PUT", analytics(c, "/rules"), json={"min_attendance": 70})
    async with AsyncSessionLocal() as db:
        entries = {e.action: e for e in await db.scalars(select(AuditLog))}
    followed_up, changed = entries["ANALYTICS_ALERT_FOLLOW_UP"], entries["ANALYTICS_RULES_UPDATE"]
    assert followed_up.actor_id == changed.actor_id == c.lecturer_user_id
    assert json.loads(followed_up.new_val)["follow_up"] == "acknowledged"
    assert json.loads(changed.new_val) == {"min_attendance": 70.0}
