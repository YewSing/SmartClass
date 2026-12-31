"""Unit tests of Module 7: the indicators, the at-risk rules and the export choices."""
from dataclasses import replace
from types import SimpleNamespace

import pytest

from app.services.analytics import alerts, indicators, rules, views
from tests.cases.support.analytics_indicators import build, counts, rate, rows, score, topic
from tests.cases.support.analytics_rules import RS as DEFAULT_RULES
from tests.cases.support.analytics_rules import with_attendance, with_participation, with_scores


def flags(student, settings=DEFAULT_RULES):
    """The at-risk rules a student meets."""
    return [hit.rule for hit in rules.evaluate(student, settings)]


def test_utc_07_01_late_and_excused_are_not_absences():
    student = build(rate=rate(present=1, late=1, excused=1, absent=1),
                    records=rows("present", "late", "excused", "absent"))
    assert student.attendance.counted_sessions == 3
    assert student.attendance.absences == 1


def test_utc_07_02_excused_class_does_not_break_a_run_of_absences():
    student = build(rate=rate(present=1, excused=1, absent=2), records=rows("present", "absent", "excused", "absent"))
    assert student.attendance.consecutive_absences == 2


def test_utc_07_03_participation_of_a_student():
    first_class = counts(polls=2, questions=1, reactions=1, confusion=3)
    student = build(rate=rate(present=3), records=rows("present", "present", "present"),
                    session_counts={1: first_class})
    assert student.participation.by_session[0].participation == 4


def test_utc_07_04_run_of_declining_scores():
    assert indicators.declining_run([80, 70, 60]) == 3
    assert indicators.declining_run([80, 70, 75, 60]) == 2


def test_utc_07_05_trend_of_quiz_scores():
    assert indicators.score_trend([50, 60, 70], flat_points=2.0) == "up"
    assert indicators.score_trend([70, 60, 50], flat_points=2.0) == "down"
    assert indicators.score_trend([70, 71, 70], flat_points=2.0) == "flat"


def test_utc_07_06_topic_mastery_starts_with_the_weakest():
    student = build(topics=[topic("graded", "Sorting", 4, 4), topic("graded", "Heaps", 4, 1)])
    assert [(t.topic, t.correct_rate) for t in student.topics_graded] == [("Heaps", 0.25), ("Sorting", 1.0)]


def test_utc_07_07_too_few_quizzes_are_not_enough_data():
    student = build(scores=[score(1, 70.0), score(2, 80.0, day=7)])
    assert student.graded.enough_data is False


def test_utc_07_08_low_attendance_rule():
    assert flags(with_attendance(rate=79.9)) == ["attendance_rate"]
    assert flags(with_attendance(rate=80.0)) == []


def test_utc_07_09_consecutive_absences_rule():
    assert flags(with_attendance(rate=90.0, consecutive=2)) == []
    assert flags(with_attendance(rate=90.0, consecutive=3)) == ["consecutive_absences"]


def test_utc_07_10_declining_scores_rule():
    assert flags(with_scores([90, 80])) == []
    assert flags(with_scores([80, 70, 60])) == ["declining_scores"]


def test_utc_07_11_participation_drop_rule():
    assert flags(with_participation([4, 4, 2, 2])) == []
    assert flags(with_participation([4, 4, 1, 2])) == ["participation_drop"]


def test_utc_07_12_no_student_is_flagged_without_enough_data():
    assert flags(with_attendance(rate=50.0, enough=False)) == []


def test_utc_07_13_changed_threshold_is_used():
    student = with_attendance(rate=75.0)
    assert flags(student) == ["attendance_rate"]
    assert flags(student, replace(DEFAULT_RULES, min_attendance=70.0)) == []


def test_utc_07_14_rule_that_is_off_is_not_used():
    without_attendance = replace(DEFAULT_RULES, enabled=DEFAULT_RULES.enabled - {"attendance_rate"})
    assert flags(with_attendance(rate=75.0), without_attendance) == []


def test_utc_07_15_alert_names_three_students_and_counts_the_rest():
    low_attendance = SimpleNamespace(rule="attendance_rate")
    students = [SimpleNamespace(student_id=n, name=name)
                for n, name in enumerate(["Aina", "Bala", "Chong", "Devi", "Ema"])]
    text = alerts._summary("WIA1001", [(None, student, low_attendance) for student in students])
    assert text.startswith("5 students newly at risk in WIA1001")
    assert all(name in text for name in ("Aina", "Bala", "Chong"))
    assert "Devi" not in text
    assert "2 more" in text


def test_utc_07_16_export_categories_are_checked():
    assert views.parse_sections("quizzes,attendance,quizzes") == ["attendance", "quizzes"]
    with pytest.raises(ValueError):
        views.parse_sections("grades")
