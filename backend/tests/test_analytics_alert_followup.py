"""S65: per-course at-risk list and the lecturer's follow-up on alerts (FR-712, FR-715).

Alerts come from S64's evaluation (`alerts.run_due`) over data put in through M3, as in test_analytics_alerts."""
import json

import pytest
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.audit import AuditLog
from app.services.analytics import alerts
from tests.test_analytics_alerts import T0, course_alerts, eval_clock, week_session  # noqa: F401 (fixture)
from tests.test_analytics_indicators_db import term
from tests.test_analytics_views import admin_user_id, get, url
from tests.test_quiz_publish import clock  # noqa: F401 (fixture)

pytestmark = [pytest.mark.db, pytest.mark.usefixtures("eval_clock")]    # alerts.clock is the controlled clock

ACTION = "ANALYTICS_ALERT_FOLLOW_UP"


async def at_risk(c, expect=200, uid=None, role="lecturer", occ=None, **params):
    return (await get(c, url(c, "/alerts", occ), expect, uid=uid, role=role, **params)).json()


async def mark(c, alert_id, body, expect=200, uid=None, role="lecturer", occ=None):
    async with c.client(uid or c.lecturer_user_id, role) as http:
        r = await http.post(url(c, f"/alerts/{alert_id}/follow-up", occ), json=body)
    assert r.status_code == expect, r.text
    return r.json()


async def audits():
    async with AsyncSessionLocal() as db:
        return (await db.execute(select(AuditLog).where(AuditLog.action == ACTION)
                                 .order_by(AuditLog.id))).scalars().all()


async def with_alerts(c):
    """s1 (66.7%) and s2 (25%) under the 80% minimum: one active attendance alert each."""
    await term(c)
    await alerts.run_due()
    return {a.student_id: a for a in await course_alerts(c.course_id)}


async def test_the_list_shows_each_at_risk_student_with_rules_and_evidence(shino_class):
    c = shino_class
    s1, s2, *_ = c.student_ids
    assert (await at_risk(c))["students"] == []                        # nothing evaluated yet
    rows = await with_alerts(c)

    d = await at_risk(c)
    assert (d["course_id"], d["state"], d["student_count"], d["alert_count"]) == (c.course_id, "active", 2, 2)
    by_id = {s["student_id"]: s for s in d["students"]}
    assert set(by_id) == {s1, s2}
    one = by_id[s1]
    assert one["matric_no"] == "SH000001" and one["name"]
    [a] = one["alerts"]
    assert (a["id"], a["rule"], a["rule_label"], a["state"]) == (rows[s1].id, "attendance_rate", "Low attendance",
                                                                 "active")
    assert (a["value"], a["threshold"]) == (66.7, 80.0) and "66.7%" in a["detail"] and "80%" in a["detail"]
    assert a["raised_at"] == T0.isoformat() and a["cleared_at"] is None
    assert (a["follow_up"], a["follow_up_note"], a["follow_up_by"], a["follow_up_at"]) == (None, None, None, None)
    assert [s["name"] for s in d["students"]] == sorted(s["name"] for s in d["students"])


async def test_acknowledge_follow_up_and_dismiss_with_notes_are_audited(shino_class):
    c = shino_class
    s1, s2, *_ = c.student_ids
    rows = await with_alerts(c)
    a1 = rows[s1].id

    out = await mark(c, a1, {"status": "acknowledged"})
    assert (out["id"], out["follow_up"], out["follow_up_note"], out["follow_up_by"]) == (
        a1, "acknowledged", None, c.lecturer_user_id)
    assert out["follow_up_by_name"] and out["follow_up_at"]
    out = await mark(c, a1, {"status": "followed_up", "note": "  Met after class; family issue.  "})
    assert (out["follow_up"], out["follow_up_note"]) == ("followed_up", "Met after class; family issue.")
    await mark(c, a1, {"status": "followed_up", "note": "Met after class; family issue."})   # same: not audited

    # the list shows the follow-up; a dismissed alert leaves the working list but can still be seen
    [s] = [s for s in (await at_risk(c))["students"] if s["student_id"] == s1]
    assert s["alerts"][0]["follow_up"] == "followed_up"
    await mark(c, rows[s2].id, {"status": "dismissed", "note": "Transferred to another section"})
    d = await at_risk(c)
    assert [s["student_id"] for s in d["students"]] == [s1]
    d = await at_risk(c, include_dismissed="true")
    [s] = [s for s in d["students"] if s["student_id"] == s2]
    assert (s["alerts"][0]["follow_up"], s["alerts"][0]["follow_up_note"]) == ("dismissed",
                                                                              "Transferred to another section")

    logs = await audits()
    assert len(logs) == 3 and {log.actor_id for log in logs} == {c.lecturer_user_id}
    assert [(log.target_type, log.target_id) for log in logs] == [("m7_alert", str(a1))] * 2 + [
        ("m7_alert", str(rows[s2].id))]
    old, new = json.loads(logs[1].old_val), json.loads(logs[1].new_val)
    assert (old["follow_up"], old["note"], old["rule"], old["student_id"], old["course_id"]) == (
        "acknowledged", None, "attendance_rate", s1, c.course_id)
    assert new == {"follow_up": "followed_up", "note": "Met after class; family issue."}
    assert json.loads(logs[2].new_val) == {"follow_up": "dismissed", "note": "Transferred to another section"}


async def test_follow_up_does_not_change_the_evaluation_and_cleared_alerts_stay_in_history(shino_class):
    from datetime import timedelta
    c = shino_class
    now = alerts.clock                                  # the eval_clock fixture's controlled clock
    s1 = c.student_ids[0]
    rows = await with_alerts(c)
    first = rows[s1].id
    await mark(c, first, {"status": "dismissed"})

    # still holding: still active (only hidden), no second alert
    now.now = T0 + timedelta(hours=1)
    await week_session(c, 5, "present")                 # 75%
    await alerts.run_due()
    [a] = [a for a in await course_alerts(c.course_id) if a.student_id == s1]
    assert (a.id, a.state, a.follow_up) == (first, "active", "dismissed")

    # it clears: gone from the active list, shown under cleared/all with its follow-up
    now.now = T0 + timedelta(hours=2)
    await week_session(c, 6, "present")                 # 80%
    await alerts.run_due()
    assert s1 not in {s["student_id"] for s in (await at_risk(c, include_dismissed="true"))["students"]}
    d = await at_risk(c, state="cleared", include_dismissed="true")
    [a] = [s for s in d["students"] if s["student_id"] == s1][0]["alerts"]
    assert (a["id"], a["state"], a["follow_up"], a["cleared_at"]) == (
        first, "cleared", "dismissed", (T0 + timedelta(hours=2)).isoformat())
    assert s1 not in {s["student_id"] for s in (await at_risk(c, state="cleared"))["students"]}

    # it recurs: a new alert with no follow-up, back on the working list
    now.now = T0 + timedelta(hours=3)
    await week_session(c, 7, "absent")
    await alerts.run_due()
    [s] = [s for s in (await at_risk(c))["students"] if s["student_id"] == s1]
    [a] = s["alerts"]
    assert a["id"] != first and a["follow_up"] is None
    d = await at_risk(c, state="all", include_dismissed="true")
    [s] = [s for s in d["students"] if s["student_id"] == s1]
    assert [x["id"] for x in s["alerts"]] == [a["id"], first]                  # newest first


async def test_only_the_teaching_lecturer_follows_up_and_admins_only_read(shino_class):
    c = shino_class
    s1 = c.student_ids[0]
    a1 = (await with_alerts(c))[s1].id
    admin = await admin_user_id()

    await at_risk(c, 403, uid=c.other_lecturer_user_id)                       # doesn't teach SH101 (FR-714)
    await at_risk(c, 403, occ=999999)
    await at_risk(c, 403, uid=c.student_user_ids[0], role="student")
    assert (await at_risk(c, uid=admin, role="admin"))["alert_count"] == 2
    await at_risk(c, 404, uid=admin, role="admin", occ=999999)

    await mark(c, a1, {"status": "acknowledged"}, 403, uid=c.other_lecturer_user_id)
    await mark(c, a1, {"status": "acknowledged"}, 403, uid=c.student_user_ids[0], role="student")
    await mark(c, a1, {"status": "acknowledged"}, 403, uid=admin, role="admin")
    # an alert of another course can't be reached through a class the lecturer teaches
    await mark(c, a1, {"status": "acknowledged"}, 404, uid=c.other_lecturer_user_id, occ=c.other_occurrence_id)
    await mark(c, 999999, {"status": "acknowledged"}, 404)
    async with c.client() as http:
        assert (await http.post(url(c, f"/alerts/{a1}/follow-up"), json={"status": "acknowledged"})
                ).status_code in (401, 403)
    assert await audits() == []
    assert all(a.follow_up is None for a in await course_alerts(c.course_id))


@pytest.mark.parametrize("body", [
    {}, {"status": "resolved"}, {"status": None}, {"status": "acknowledged", "note": "x" * 1001},
    {"status": "acknowledged", "extra": 1},
])
async def test_bad_follow_ups_are_rejected(shino_class, body):
    c = shino_class
    a1 = (await with_alerts(c))[c.student_ids[0]].id
    await mark(c, a1, body, 422)
    assert await audits() == []


async def test_bad_state_filter_is_rejected(shino_class):
    await at_risk(shino_class, 422, state="open")
