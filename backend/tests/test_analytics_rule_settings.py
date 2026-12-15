"""S63: at-risk thresholds per course and rules on/off (FR-708, FR-709, FR-715).

Pure part: every rule at, below and above a course's own threshold, turned off, and skipping "not enough data".
DB part: GET/PUT `/lecturer/classes/{id}/analytics/rules` — defaults, overrides, reset to default, audit, the
dashboard and student view use the course's settings, teaching lecturer only."""
import json
from dataclasses import replace

import pytest
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.audit import AuditLog
from app.services.analytics import rules
from tests.test_analytics_rules import RS, with_attendance, with_participation, with_scores
from tests.test_quiz_publish import clock  # noqa: F401 (fixture)

ALL_OFF = frozenset()


def names(ind, rs):
    return [h.rule for h in rules.evaluate(ind, rs)]


# ── pure: custom thresholds at / below / above ─────────────────────────────────

@pytest.mark.parametrize("rate, fires", [(59.9, True), (60.0, False), (60.1, False)])
def test_a_custom_minimum(rate, fires):
    rs = replace(RS, min_attendance=60.0)
    assert names(with_attendance(rate=rate), rs) == (["attendance_rate"] if fires else [])


@pytest.mark.parametrize("run, fires", [(4, False), (5, True), (6, True)])
def test_b_custom_run(run, fires):
    rs = replace(RS, consecutive_absences=5)
    assert names(with_attendance(rate=90.0, consecutive=run), rs) == (["consecutive_absences"] if fires else [])


@pytest.mark.parametrize("percents, fires", [([90, 80], True), ([90], False), ([80, 90], False)])
def test_c_custom_run(percents, fires):
    rs = replace(RS, declining_quizzes=2)
    assert names(with_scores(percents), rs) == (["declining_scores"] if fires else [])


@pytest.mark.parametrize("series, fires", [
    ([10, 10, 8, 8], False),      # 20% drop: below 25%
    ([10, 10, 7.5, 7.5], False),  # exactly 25%: not "more than"
    ([10, 10, 7, 7], True),       # 30%: above
])
def test_d_custom_share(series, fires):
    rs = replace(RS, participation_drop=0.25)
    assert names(with_participation(series), rs) == (["participation_drop"] if fires else [])


def test_d_custom_recent_window():
    # [4, 4, 4, 0]: the last session alone dropped to 0; with a 3-session window the average only falls to 2.67
    assert names(with_participation([4, 4, 4, 0]), replace(RS, recent_sessions=1)) == ["participation_drop"]
    assert names(with_participation([4, 4, 4, 0]), replace(RS, recent_sessions=3)) == []


def test_each_rule_can_be_turned_off():
    cases = {
        "attendance_rate": with_attendance(rate=10.0),
        "consecutive_absences": with_attendance(rate=90.0, consecutive=9),
        "declining_scores": with_scores([90, 80, 70, 60]),
        "participation_drop": with_participation([4, 4, 0, 0]),
    }
    for rule, ind in cases.items():
        assert names(ind, RS) == [rule]
        assert names(ind, replace(RS, enabled=frozenset(rules.RULES) - {rule})) == []
        assert names(ind, replace(RS, enabled=frozenset({rule}))) == [rule]
    both = with_attendance(rate=10.0, consecutive=9)
    assert names(both, replace(RS, enabled=frozenset({"consecutive_absences"}))) == ["consecutive_absences"]
    assert names(both, replace(RS, enabled=ALL_OFF)) == []


def test_custom_thresholds_still_skip_not_enough_data():
    rs = replace(RS, min_attendance=100.0, consecutive_absences=1, declining_quizzes=2, participation_drop=0.0)
    assert names(with_attendance(rate=0.0, consecutive=5, enough=False), rs) == []
    assert names(with_scores([90, 10], enough=False), rs) == []
    assert names(with_participation([9, 9, 0, 0], enough=False), rs) == []


# ── db: the API ────────────────────────────────────────────────────────────────

def rules_url(c, occ=None):
    return f"/lecturer/classes/{occ or c.occurrence_id}/analytics/rules"


async def put(c, body, expect=200, uid=None, role="lecturer", occ=None):
    async with c.client(uid or c.lecturer_user_id, role) as http:
        r = await http.put(rules_url(c, occ), json=body)
    assert r.status_code == expect, r.text
    return r.json()


async def audits(course_id):
    async with AsyncSessionLocal() as db:
        return (await db.execute(select(AuditLog).where(AuditLog.action == "ANALYTICS_RULES_UPDATE",
                                                        AuditLog.target_id == str(course_id))
                                 .order_by(AuditLog.id))).scalars().all()


@pytest.mark.db
async def test_defaults_then_override_and_reset(shino_class):
    from tests.test_analytics_views import get
    c = shino_class
    d = (await get(c, rules_url(c))).json()
    assert (d["min_attendance"], d["consecutive_absences"], d["declining_quizzes"], d["participation_drop"],
            d["recent_sessions"]) == (80.0, 3, 3, 0.5, 2)
    assert d["enabled"] == {r: True for r in rules.RULES}
    assert (d["overridden"], d["updated_at"], d["updated_by"]) == ([], None, None)
    assert d["defaults"]["min_attendance"] == 80.0

    out = await put(c, {"min_attendance": 70, "enabled": {"participation_drop": False}})
    assert (out["min_attendance"], out["consecutive_absences"], out["overridden"]) == (70.0, 3, ["min_attendance"])
    assert out["enabled"]["participation_drop"] is False and out["enabled"]["attendance_rate"] is True
    assert out["updated_by"] == c.lecturer_user_id and out["updated_at"]

    # fields not sent keep their value; null resets a threshold to the default
    out = await put(c, {"consecutive_absences": 4})
    assert (out["min_attendance"], out["consecutive_absences"], out["enabled"]["participation_drop"]) == (70.0, 4, False)
    out = await put(c, {"min_attendance": None, "enabled": {"participation_drop": True}})
    assert (out["min_attendance"], out["overridden"], out["enabled"]["participation_drop"]) == (
        80.0, ["consecutive_absences"], True)
    assert (await get(c, rules_url(c))).json() == out


@pytest.mark.db
async def test_every_change_is_audited_and_no_change_is_not(shino_class):
    c = shino_class
    await put(c, {"min_attendance": 75, "enabled": {"declining_scores": False}})
    await put(c, {"min_attendance": 75})                        # same value: nothing changes, nothing audited
    await put(c, {"min_attendance": None})
    logs = await audits(c.course_id)
    assert len(logs) == 2
    assert [log.actor_id for log in logs] == [c.lecturer_user_id] * 2 and logs[0].target_type == "course"
    assert (json.loads(logs[0].old_val), json.loads(logs[0].new_val)) == (
        {"min_attendance": None, "declining_scores_on": True}, {"min_attendance": 75.0, "declining_scores_on": False})
    assert (json.loads(logs[1].old_val), json.loads(logs[1].new_val)) == ({"min_attendance": 75.0},
                                                                          {"min_attendance": None})


@pytest.mark.db
async def test_views_use_the_course_settings(shino_class, clock):     # noqa: F811 (quiz attempts on the fake clock)
    from tests.test_analytics_views import full_term, get, url
    c = shino_class
    await full_term(c)
    s1 = c.student_ids[0]
    before = (await get(c, url(c, f"/students/{s1}"))).json()
    assert [h["rule"] for h in before["at_risk"]] == ["attendance_rate", "participation_drop"]
    count = (await get(c, url(c))).json()["at_risk_count"]

    await put(c, {"min_attendance": 60, "enabled": {"participation_drop": False}})
    v = (await get(c, url(c, f"/students/{s1}"))).json()
    assert v["at_risk"] == []                                    # 66.7% is above 60%, drop rule off
    d = (await get(c, url(c))).json()
    row = next(r for r in d["students"] if r["student_id"] == s1)
    assert row["at_risk"] == [] and d["at_risk_count"] == count - 1

    await put(c, {"min_attendance": 70})
    [hit] = (await get(c, url(c, f"/students/{s1}"))).json()["at_risk"]
    assert (hit["rule"], hit["value"], hit["threshold"]) == ("attendance_rate", 66.7, 70.0)


@pytest.mark.db
async def test_settings_are_per_course(shino_class):
    from tests.test_analytics_views import get
    c = shino_class
    await put(c, {"min_attendance": 50})
    other = (await get(c, rules_url(c, c.other_occurrence_id), uid=c.other_lecturer_user_id)).json()
    assert (other["min_attendance"], other["overridden"]) == (80.0, [])


@pytest.mark.db
async def test_only_the_teaching_lecturer_changes_them(shino_class):
    from tests.test_analytics_views import admin_user_id, get
    c = shino_class
    await put(c, {"min_attendance": 50}, 403, uid=c.other_lecturer_user_id)          # doesn't teach SH101
    await put(c, {"min_attendance": 50}, 403, occ=999999)                            # unknown class
    await put(c, {"min_attendance": 50}, 403, uid=c.student_user_ids[0], role="student")
    admin = await admin_user_id()
    await put(c, {"min_attendance": 50}, 403, uid=admin, role="admin")                # admins may only read
    await get(c, rules_url(c), 200, uid=admin, role="admin")
    await get(c, rules_url(c), 403, uid=c.other_lecturer_user_id)
    await get(c, rules_url(c), 403, uid=c.student_user_ids[0], role="student")
    async with c.client() as http:
        assert (await http.put(rules_url(c), json={})).status_code in (401, 403)
    assert await audits(c.course_id) == []
    assert (await get(c, rules_url(c))).json()["overridden"] == []


@pytest.mark.db
@pytest.mark.parametrize("body", [
    {"min_attendance": -1}, {"min_attendance": 101}, {"consecutive_absences": 0}, {"declining_quizzes": 1},
    {"participation_drop": 1.0}, {"participation_drop": -0.1}, {"recent_sessions": 0},
    {"enabled": {"no_such_rule": False}}, {"enabled": {"attendance_rate": None}}, {"unknown_field": 1},
])
async def test_bad_values_are_rejected(shino_class, body):
    c = shino_class
    await put(c, body, 422)
    assert await audits(c.course_id) == []
