"""S61: at-risk rules (a)-(d) at, below and above their thresholds; "not enough data" is skipped (FR-706, FR-708)."""
from dataclasses import replace
from datetime import date

import pytest

from app.services.analytics import indicators, rules
from app.services.analytics.indicators import QuizScorePoint, SessionParticipation

RS = rules.RuleSettings(min_attendance=80.0, consecutive_absences=3, declining_quizzes=3,
                        participation_drop=0.5, recent_sessions=2)
MINS = indicators.Minimums(sessions=3, graded_quizzes=3, games=2, topic_questions=3, trend_flat_points=2.0)


def base():
    return indicators.build_student(student_id=1, matric_no="S1", name="One", course_id=1, course_code="C1",
                                    rate=None, records=[], session_counts={}, scores=[], games=[], topics=[],
                                    minimums=MINS)


def with_attendance(rate=None, consecutive=0, enough=True, counted=10):
    s = base()
    return replace(s, attendance=replace(s.attendance, rate=rate, consecutive_absences=consecutive,
                                         counted_sessions=counted, enough_data=enough))


def with_scores(percents, enough=True):
    s = base()
    points = tuple(QuizScorePoint(quiz_id=i, quiz_title=f"Q{i}", date=date(2026, 10, i + 1), percent=p,
                                  complete=True) for i, p in enumerate(percents))
    return replace(s, graded=replace(s.graded, scores=points, quizzes=len(percents),
                                     declining_run=indicators.declining_run(list(percents)), enough_data=enough))


def with_participation(series, enough=True):
    s = base()
    rows = tuple(SessionParticipation(session_id=i, date=None, status="present", polls_answered=n, questions=0,
                                      reactions=0, quick_answers=0, upvotes=0, confusion=0, participation=n)
                 for i, n in enumerate(series))
    return replace(s, participation=replace(s.participation, by_session=rows, sessions=len(rows), enough_data=enough))


def names(ind):
    return [h.rule for h in rules.evaluate(ind, RS)]


@pytest.mark.parametrize("rate, fires", [(79.9, True), (80.0, False), (80.1, False), (0.0, True)])
def test_a_attendance_rate(rate, fires):
    assert names(with_attendance(rate=rate)) == (["attendance_rate"] if fires else [])


def test_a_evidence_and_not_enough_data():
    [hit] = rules.evaluate(with_attendance(rate=50.0, counted=4), RS)
    assert (hit.value, hit.threshold) == (50.0, 80.0) and "4 sessions" in hit.detail
    assert names(with_attendance(rate=0.0, enough=False)) == []
    assert names(with_attendance(rate=None)) == []


@pytest.mark.parametrize("run, fires", [(2, False), (3, True), (4, True)])
def test_b_consecutive_absences(run, fires):
    assert names(with_attendance(rate=90.0, consecutive=run)) == (["consecutive_absences"] if fires else [])


def test_b_skips_not_enough_data():
    assert names(with_attendance(rate=None, consecutive=5, enough=False)) == []


@pytest.mark.parametrize("percents, fires", [
    ([90, 80], False),             # run of 2: below the threshold
    ([90, 80, 70], True),          # run of 3: at
    ([95, 90, 80, 70], True),      # run of 4: above
    ([90, 80, 80], False),         # equal scores break the run
    ([60, 80, 70, 75], False),
])
def test_c_declining_scores(percents, fires):
    assert names(with_scores(percents)) == (["declining_scores"] if fires else [])


def test_c_evidence_and_not_enough_data():
    [hit] = rules.evaluate(with_scores([95, 90, 80, 70]), RS)
    assert (hit.value, hit.threshold) == (4, 3) and "95% → 90% → 80% → 70%" in hit.detail
    assert names(with_scores([90, 80, 70], enough=False)) == []


@pytest.mark.parametrize("series, fires", [
    ([4, 4, 2, 2], False),        # exactly 50% drop: not "more than"
    ([4, 4, 1, 2], True),         # 62.5% drop
    ([4, 4, 3, 3], False),        # 25% drop
    ([0, 0, 0, 0], False),        # nothing earlier to drop from
    ([2, 0, 0], True),            # one earlier session is enough
])
def test_d_participation_drop(series, fires):
    assert names(with_participation(series)) == (["participation_drop"] if fires else [])


def test_d_evidence_and_not_enough_data():
    [hit] = rules.evaluate(with_participation([4, 4, 0, 1]), RS)
    assert (hit.value, hit.threshold) == (0.88, 0.5) and "0.50 per session" in hit.detail
    assert names(with_participation([4, 4, 0, 0], enough=False)) == []
    assert names(with_participation([4, 0])) == []        # no earlier sessions besides the recent ones


def test_several_rules_at_once_and_settings_defaults():
    s = with_attendance(rate=40.0, consecutive=3)
    assert names(s) == ["attendance_rate", "consecutive_absences"]
    d = rules.RuleSettings.from_settings()
    assert (d.min_attendance, d.consecutive_absences, d.declining_quizzes, d.participation_drop) == (80.0, 3, 3, 0.5)
    assert rules.evaluate(base()) == ()
