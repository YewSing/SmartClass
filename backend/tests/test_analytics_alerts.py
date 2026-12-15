"""At-risk rule evaluation and alerts (FR-710, FR-711).

Data goes in through M3/M6 as in the indicator and view tests; the evaluation job (`alerts.run_due`) runs on a controlled
clock. Alerts reach the lecturer as Module 2 notifications (`at_risk.alert`)."""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.analytics import Alert
from app.models.notification import Notification
from app.services import session_service
from app.services.analytics import alerts
from tests.test_analytics_indicators_db import term, week
from tests.test_attendance_read import make_session
from tests.test_quiz_attempts import quiz_with
from tests.test_quiz_publish import act, clock  # noqa: F401 (clock: fixture)
from tests.test_quiz_results import take

pytestmark = pytest.mark.db

T0 = datetime(2026, 12, 7, 12, 0)


@pytest.fixture
def eval_clock(monkeypatch, clock):     # noqa: F811 (quiz attempts run on the quiz fake clock too)
    class Clock:
        now = T0

        def __call__(self):
            return self.now

    c = Clock()
    monkeypatch.setattr(alerts, "clock", c)
    return c


async def course_alerts(course_id: int) -> list[Alert]:
    async with AsyncSessionLocal() as db:
        return list((await db.execute(select(Alert).where(Alert.course_id == course_id)
                                      .order_by(Alert.id))).scalars())


async def notes(user_id: int | None = None) -> list[Notification]:
    async with AsyncSessionLocal() as db:
        q = select(Notification).where(Notification.event == "at_risk.alert").order_by(Notification.id)
        if user_id is not None:
            q = q.where(Notification.user_id == user_id)
        return list((await db.execute(q)).scalars())


async def week_session(c, n: int, s1: str, others: str = "present") -> int:
    """A closed class in week `n`: student 1 has `s1`, everyone else `others`."""
    s1_id, *rest = c.student_ids
    return await make_session(c.occurrence_id, c.lecturer_id, week(n),
                              records={s1_id: s1, **{s: others for s in rest}})


async def run(c):
    """Run the job; the evaluations of SH101 (the fixture's other course SH202 may be due too)."""
    return [r for r in await alerts.run_due() if r.course_id == c.course_id]


def active(rows, student_id, rule):
    return [a for a in rows if a.student_id == student_id and a.rule == rule and a.state == "active"]


async def test_a_rule_alerts_the_lecturer_once_with_its_numbers(shino_class, eval_clock):
    c = shino_class
    s1, s2, *_ = c.student_ids
    await term(c)                                   # s1 66.7%, s2 25%: both under 80% (FR-708 a)
    [result] = await run(c)
    assert (result.course_id, len(result.raised), result.kept, result.cleared) == (c.course_id, 2, (), ())

    rows = await course_alerts(c.course_id)
    a1 = active(rows, s1, "attendance_rate")[0]
    assert (a1.value, a1.threshold, a1.raised_at, a1.last_seen_at) == (66.7, 80.0, T0, T0)
    assert "66.7%" in a1.detail and "80%" in a1.detail
    assert {(a.student_id, a.rule) for a in rows} == {(s1, "attendance_rate"), (s2, "attendance_rate")}

    # one important summary for the evaluation, to the teaching lecturer only, naming the students and rules
    sent = await notes()
    assert {n.user_id for n in sent} == {c.lecturer_user_id} and len(sent) == 1
    [n1] = sent
    assert n1.priority == "important" and n1.title == "Students at risk in SH101"
    assert n1.message.startswith("2 students newly at risk in SH101: Shino Student 1 (Low attendance), "
                                 "Shino Student 2 (Low attendance).")
    first = min(a.id for a in rows)
    assert n1.link == f"/analytics/courses/{c.course_id}" and n1.subject_key == f"alert:{first}"
    assert await notes(c.other_lecturer_user_id) == []
    for uid in c.student_user_ids:
        assert await notes(uid) == []

    # nothing new happened: nothing is evaluated, nothing is sent
    assert await alerts.run_due() == []
    # a new session while the rule still holds: evaluated, evidence refreshed, no second alert
    eval_clock.now = T0 + timedelta(hours=1)
    await week_session(c, 5, "present")             # s1 3/4 = 75%, still under 80%
    [again] = await run(c)
    assert again.raised == () and a1.id in again.kept
    [a1] = active(await course_alerts(c.course_id), s1, "attendance_rate")
    assert (a1.value, a1.raised_at, a1.last_seen_at) == (75.0, T0, T0 + timedelta(hours=1))
    assert len(await notes()) == 1                             # still only the first summary


async def test_an_alert_clears_and_alerts_again_when_the_rule_recurs(shino_class, eval_clock):
    c = shino_class
    s1 = c.student_ids[0]
    await term(c)
    await alerts.run_due()
    [first] = active(await course_alerts(c.course_id), s1, "attendance_rate")

    eval_clock.now = T0 + timedelta(days=1, hours=1)
    await week_session(c, 5, "present")
    await week_session(c, 6, "present")             # s1 4/5 = 80%: not below the minimum any more
    [r] = await run(c)
    assert first.id in r.cleared
    rows = await course_alerts(c.course_id)
    assert active(rows, s1, "attendance_rate") == []
    cleared = next(a for a in rows if a.id == first.id)
    assert (cleared.state, cleared.cleared_at) == ("cleared", T0 + timedelta(days=1, hours=1))
    before = len(await notes(c.lecturer_user_id))

    eval_clock.now = T0 + timedelta(days=2)
    await week_session(c, 7, "absent")              # 4/6 = 66.7% again
    [r] = await run(c)
    [again] = active(await course_alerts(c.course_id), s1, "attendance_rate")
    assert again.id != first.id and again.id in r.raised and again.raised_at == T0 + timedelta(days=2)
    sent = await notes(c.lecturer_user_id)
    assert len(sent) == before + 1 and sent[-1].subject_key == f"alert:{again.id}"


async def test_consecutive_absences_after_a_session_is_finalised_by_m3(shino_class, eval_clock):
    """The trigger is M3's own close: closing the open class (everyone absent) makes the course due."""
    c = shino_class
    s1 = c.student_ids[0]
    for n in (1, 2):
        await week_session(c, n, "absent")
    await alerts.run_due()                          # 2 sessions: not enough data yet (FR-706), no alert
    assert await course_alerts(c.course_id) == [] and await alerts.run_due() == []

    async with AsyncSessionLocal() as db:
        await session_service.close_session(c.session_id, db, now=T0 + timedelta(minutes=5))
        await db.commit()
    [r] = await run(c)
    assert r.raised
    rules_s1 = {a.rule for a in await course_alerts(c.course_id) if a.student_id == s1}
    assert rules_s1 == {"attendance_rate", "consecutive_absences"}
    cons = active(await course_alerts(c.course_id), s1, "consecutive_absences")[0]
    assert (cons.value, cons.threshold) == (3, 3) and "3 sessions in a row" in cons.detail


async def test_a_graded_quiz_makes_the_course_due_and_declining_scores_alert(shino_class, eval_clock):
    c = shino_class
    s1 = c.student_ids[0]
    await alerts.run_due()
    assert await alerts.run_due() == []
    seen = []
    for answers in ((2, 2, 2), (2, 2, 0), (2, 0, 0)):      # 100, 66.7, 33.3: three falling scores (FR-708 c)
        quiz = await quiz_with(c, mcq=3)
        await take(c, quiz, *answers)                        # auto-graded on submit
        await act(c, quiz["id"], "close")
        seen.append(await alerts.run_due())                  # each grading makes the course due
    assert all(len(r) == 1 and r[0].course_id == c.course_id for r in seen)
    assert seen[0][0].raised == seen[1][0].raised == ()     # not enough graded quizzes before the third
    [alert] = active(await course_alerts(c.course_id), s1, "declining_scores")
    assert (alert.value, alert.threshold) == (3, 3) and "100% → 66.7% → 33.3%" in alert.detail
    [n] = await notes(c.lecturer_user_id)
    assert n.message.startswith("1 student newly at risk in SH101: Shino Student 1 (Declining quiz scores).")


async def test_every_course_is_evaluated_at_least_daily(shino_class, eval_clock):
    assert [r.course_id for r in await alerts.run_due()] == await _course_ids()
    eval_clock.now = T0 + timedelta(hours=23, minutes=59)
    assert await alerts.run_due() == []
    eval_clock.now = T0 + timedelta(hours=24)
    courses = await _course_ids()
    assert len(courses) == 2 and sorted(r.course_id for r in await alerts.run_due()) == courses
    assert await alerts.run_due() == []


async def test_turning_a_rule_off_clears_its_alert_next_round(shino_class, eval_clock):
    from tests.test_analytics_rule_settings import put
    c = shino_class
    s1 = c.student_ids[0]
    await term(c)
    await alerts.run_due()
    assert active(await course_alerts(c.course_id), s1, "attendance_rate")

    await put(c, {"enabled": {"attendance_rate": False}})      # a settings change makes the course due
    [r] = await run(c)
    assert len(r.cleared) == 2 and r.raised == ()
    assert all(a.state == "cleared" for a in await course_alerts(c.course_id))
    assert len(await notes()) == 1                             # clearing sends nothing


async def test_a_course_without_lecturer_still_keeps_alerts_without_sending(shino_class, eval_clock):
    c = shino_class
    async with AsyncSessionLocal() as db:
        from app.models.class_ import ClassOccurrence
        occ = await db.get(ClassOccurrence, c.occurrence_id)
        occ.lecturer_id = None
        await db.commit()
    await term(c)
    [r] = await run(c)
    assert len(r.raised) == 2 and await notes() == []


async def test_one_course_failing_does_not_stop_the_others(shino_class, eval_clock, monkeypatch):
    c = shino_class
    await term(c)
    real = alerts.evaluate_course

    async def flaky(db, course_id, now=None):
        if course_id == c.course_id:
            raise RuntimeError("boom")
        return await real(db, course_id, now)

    monkeypatch.setattr(alerts, "evaluate_course", flaky)
    done = await alerts.run_due()
    assert [r.course_id for r in done] == [next(i for i in await _course_ids() if i != c.course_id)]
    monkeypatch.setattr(alerts, "evaluate_course", real)
    [r] = await run(c)                                # tried again next round
    assert r.course_id == c.course_id and len(r.raised) == 2


async def _course_ids() -> list[int]:
    async with AsyncSessionLocal() as db:
        return sorted((await alerts.trigger_keys(db)).keys())


def test_the_summary_names_three_students_and_counts_the_rest():
    from types import SimpleNamespace

    def hit(sid, rule):
        return (None, SimpleNamespace(student_id=sid, name=f"S{sid}"), SimpleNamespace(rule=rule))

    new = [hit(1, "consecutive_absences"), hit(1, "attendance_rate"), hit(2, "participation_drop"),
           hit(3, "attendance_rate"), hit(4, "declining_scores"), hit(5, "attendance_rate")]
    assert alerts._summary("WIF3001", new) == (
        "5 students newly at risk in WIF3001: S1 (Low attendance, Consecutive absences), S2 (Participation drop), "
        "S3 (Low attendance) and 2 more. Open the At risk list to follow up.")
