"""S60: M7 indicators (FR-702, FR-706, FR-713) — the figures, from hand-built read results (no database)."""
from dataclasses import FrozenInstanceError, fields, is_dataclass
from datetime import date, datetime, timedelta

import pytest

from app.core.config import settings
from app.services.analytics import indicators as ind
from app.services.analytics.indicators import Minimums, build_student, declining_run, score_trend
from app.services.attendance_read import AttendanceRate, AttendanceRow
from app.services.interaction_read import StudentInteractionCounts
from app.services.quiz_read import GameParticipation, GradedScore, TopicResult

D0 = date(2026, 10, 5)
MINS = Minimums(sessions=3, graded_quizzes=3, games=2, topic_questions=3, trend_flat_points=2.0)
WHO = {"student_id": 7, "matric_no": "S7", "name": "Seven"}
COURSE = {"course_id": 1, "course_code": "C1"}


def rate(present=0, late=0, excused=0, absent=0) -> AttendanceRate:
    closed = present + late + excused + absent
    counted = closed - excused
    return AttendanceRate(**WHO, **COURSE, course_name="Course", present=present, late=late, excused=excused,
                          absent=absent, closed_sessions=closed, counted_sessions=counted,
                          rate=round((present + late) / counted * 100, 1) if counted else None)


def rows(*statuses) -> list[AttendanceRow]:
    """Closed-session rows oldest first; session ids 1, 2, ..."""
    return [AttendanceRow(session_id=i, occurrence_id=1, class_type="LECTURE", class_label=None, **COURSE, **WHO,
                          date=D0 + timedelta(days=7 * (i - 1)), starts_at=None, status=s, detected_at=None,
                          overridden=False)
            for i, s in enumerate(statuses, start=1)]


def counts(polls=0, questions=0, reactions=0, quick=0, upvotes=0, confusion=0) -> StudentInteractionCounts:
    return StudentInteractionCounts(**WHO, **COURSE, sessions_active=1, polls_answered=polls, questions=questions,
                                    upvotes=upvotes, quick_answers=quick, reactions=reactions, confusion=confusion)


def score(quiz_id, percent, pending=0, day=0) -> GradedScore:
    return GradedScore(**WHO, **COURSE, quiz_id=quiz_id, quiz_title=f"Q{quiz_id}", date=D0 + timedelta(days=day),
                       submitted_at=datetime(2026, 10, 5, 9) + timedelta(days=day), score=percent / 10,
                       max_score=10, percent=percent, pending_count=pending)


def game(quiz_id, played=True, answered=0, correct=0) -> GameParticipation:
    return GameParticipation(**WHO, **COURSE, quiz_id=quiz_id, quiz_title=f"G{quiz_id}", date=D0, played=played,
                             questions_asked=5, questions_answered=answered, correct_count=correct)


def topic(quiz_type, name, questions, correct, pending=0, answered=None) -> TopicResult:
    graded_ = questions - pending
    return TopicResult(**WHO, **COURSE, quiz_type=quiz_type, topic=name, question_count=questions,
                       answered_count=questions if answered is None else answered, correct_count=correct,
                       pending_count=pending, correct_rate=round(correct / graded_, 4) if graded_ else None)


def build(**kw):
    args = {"rate": None, "records": [], "session_counts": {}, "scores": [], "games": [], "topics": [], **kw}
    return build_student(**WHO, **COURSE, minimums=MINS, **args)


# ── attendance (FR-702: rate, absences, consecutive absences; FR-308) ─────────

def test_late_counts_as_attended_and_excused_is_not_an_absence():
    statuses = ("present", "late", "excused", "absent", "late")
    a = build(rate=rate(present=1, late=2, excused=1, absent=1), records=rows(*statuses)).attendance
    assert (a.present, a.late, a.excused, a.absent) == (1, 2, 1, 1)
    assert a.absences == 1
    assert a.counted_sessions == 4
    assert a.rate == 75.0
    assert a.consecutive_absences == 0
    assert a.last_attended == D0 + timedelta(days=28)


def test_consecutive_absences_run_through_excused_sessions():
    statuses = ("present", "absent", "absent", "excused", "absent")
    a = build(rate=rate(present=1, excused=1, absent=3), records=rows(*statuses)).attendance
    assert (a.consecutive_absences, a.longest_absences) == (3, 3)
    assert a.absences == 3
    assert a.last_attended == D0


def test_longest_run_is_kept_after_attending_again():
    a = build(rate=rate(present=1, late=1, absent=2), records=rows("absent", "absent", "late", "present")).attendance
    assert (a.consecutive_absences, a.longest_absences) == (0, 2)


def test_never_attended_has_no_last_attended():
    a = build(rate=rate(absent=2), records=rows("absent", "absent")).attendance
    assert a.last_attended is None
    assert a.rate == 0.0


def test_no_sessions_yet():
    a = build(rate=rate()).attendance
    assert (a.counted_sessions, a.rate, a.absences, a.consecutive_absences, a.enough_data) == (0, None, 0, 0, False)
    assert build().attendance.rate is None        # no rate row at all


@pytest.mark.parametrize(("counted", "enough"), [(2, False), (3, True), (4, True)])
def test_attendance_needs_the_minimum_of_counted_sessions(counted, enough):
    statuses = ("present",) * counted + ("excused",) * 2      # excused sessions don't count towards it
    a = build(rate=rate(present=counted, excused=2), records=rows(*statuses)).attendance
    assert a.enough_data is enough


# ── participation (FR-702: polls, questions, reactions, confusion; FR-713) ────

def test_participation_is_polls_plus_named_questions_plus_reactions():
    recs = rows("present", "late", "absent")
    p = build(rate=rate(present=1, late=1, absent=1), records=recs,
              session_counts={1: counts(polls=2, questions=1, reactions=3, quick=1, upvotes=4, confusion=1),
                              2: counts(polls=1, confusion=2)}).participation
    assert (p.polls_answered, p.questions, p.reactions) == (3, 1, 3)
    assert (p.quick_answers, p.upvotes, p.confusion) == (1, 4, 3)
    assert p.participation == 7
    assert p.sessions == 3
    assert p.per_session == 2.33
    assert [(s.session_id, s.status, s.participation, s.confusion) for s in p.by_session] == [
        (1, "present", 6, 1), (2, "late", 1, 2), (3, "absent", 0, 0)]
    assert p.enough_data


def test_excused_sessions_are_left_out_of_participation():
    recs = rows("present", "excused", "present")
    p = build(rate=rate(present=2, excused=1), records=recs,
              session_counts={2: counts(polls=5, reactions=5), 3: counts(reactions=1)}).participation
    assert [s.session_id for s in p.by_session] == [1, 3]
    assert (p.sessions, p.participation, p.reactions, p.polls_answered) == (2, 1, 1, 0)
    assert not p.enough_data


def test_interaction_outside_the_counted_sessions_is_ignored():
    """A running class (not closed yet) has no attendance row, so its counts wait until it closes."""
    p = build(rate=rate(present=1), records=rows("present"), session_counts={99: counts(polls=3)}).participation
    assert p.participation == 0


def test_no_sessions_no_participation_rate():
    p = build().participation
    assert (p.sessions, p.participation, p.per_session, p.by_session, p.enough_data) == (0, 0, None, (), False)


def test_no_individual_figure_has_an_anonymous_field():
    """FR-713: anonymous questions are only in class totals; nothing per student can carry them."""
    for cls in (ind.StudentIndicators, ind.ParticipationIndicator, ind.SessionParticipation):
        assert not [f.name for f in fields(cls) if "anonym" in f.name]
    assert "anonymous_questions" in [f.name for f in fields(ind.ClassTotals)]


# ── graded quizzes (FR-702: scores with their trend) ──────────────────────────

def test_graded_scores_average_latest_and_order():
    g = build(scores=[score(2, 60.0, day=2), score(1, 80.0, day=0), score(3, 70.0, day=4)]).graded
    assert [(p.quiz_id, p.percent, p.complete) for p in g.scores] == [(1, 80.0, True), (2, 60.0, True),
                                                                       (3, 70.0, True)]
    assert (g.quizzes, g.average, g.latest) == (3, 70.0, 70.0)
    assert g.enough_data


def test_scores_still_being_graded_are_listed_but_not_counted():
    g = build(scores=[score(1, 90.0), score(2, 10.0, pending=1, day=1), score(3, 70.0, day=2)]).graded
    assert [p.complete for p in g.scores] == [True, False, True]
    assert (g.quizzes, g.average, g.latest, g.declining_run) == (2, 80.0, 70.0, 2)
    assert not g.enough_data


@pytest.mark.parametrize(("percents", "trend"), [
    ([50, 60, 70], "up"), ([90, 70, 50], "down"), ([70, 71, 70.5], "flat"), ([80], None), ([], None),
    ([40, 100, 40, 100], "up"),
])
def test_score_trend(percents, trend):
    assert score_trend(percents, 2.0) == trend


def test_trend_flat_band_is_configurable():
    assert score_trend([70, 73, 76], 2.0) == "up"
    assert score_trend([70, 73, 76], 5.0) == "flat"


@pytest.mark.parametrize(("percents", "run"), [
    ([], 0), ([50], 1), ([50, 60], 1), ([80, 70, 60], 3), ([90, 50, 80, 70, 60], 3), ([80, 70, 70], 1),
    ([100, 90, 80, 70], 4),
])
def test_declining_run(percents, run):
    assert declining_run(percents) == run


@pytest.mark.parametrize(("n", "enough"), [(2, False), (3, True)])
def test_graded_needs_the_minimum_of_complete_quizzes(n, enough):
    g = build(scores=[score(i, 50.0, day=i) for i in range(n)] + [score(9, 50.0, pending=2, day=9)]).graded
    assert g.enough_data is enough


def test_no_graded_quizzes():
    g = build().graded
    assert (g.scores, g.quizzes, g.average, g.latest, g.trend, g.declining_run, g.enough_data) == (
        (), 0, None, None, None, 0, False)


# ── game quizzes (FR-702: game participation) ─────────────────────────────────

def test_game_participation():
    g = build(games=[game(1, answered=4, correct=3), game(2, played=False), game(3, answered=2, correct=0)]).games
    assert (g.games_held, g.games_played, g.participation_rate) == (3, 2, 0.67)
    assert (g.questions_answered, g.correct_count, g.correct_rate) == (6, 3, 0.5)
    assert g.enough_data


def test_one_game_is_not_enough_and_no_answers_has_no_rate():
    g = build(games=[game(1, played=False)]).games
    assert (g.games_held, g.games_played, g.participation_rate, g.correct_rate, g.enough_data) == (
        1, 0, 0.0, None, False)
    assert build().games.participation_rate is None


# ── topic mastery (FR-702: graded and game shown separately) ──────────────────

def test_topic_mastery_keeps_graded_and_game_apart():
    s = build(topics=[topic("graded", "Testing", 4, 3), topic("game", "Testing", 2, 2),
                      topic("graded", "Agile", 3, 1)])
    assert [(t.topic, t.correct_rate) for t in s.topics_graded] == [("Agile", 0.3333), ("Testing", 0.75)]
    assert [(t.quiz_type, t.topic, t.correct_rate) for t in s.topics_game] == [("game", "Testing", 1.0)]
    assert {t.quiz_type for t in s.topics_graded} == {"graded"}


def test_topic_needs_enough_graded_answers():
    s = build(topics=[topic("graded", "A", 4, 1, pending=2), topic("graded", "B", 3, 0), topic("game", "C", 2, 1)])
    assert [(t.topic, t.enough_data) for t in s.topics_graded] == [("A", False), ("B", True)]
    assert s.topics_game[0].enough_data is False


def test_questions_without_a_topic_come_last():
    s = build(topics=[topic("graded", None, 3, 1), topic("graded", "zeta", 3, 1), topic("graded", "Alpha", 3, 1)])
    assert [t.topic for t in s.topics_graded] == ["Alpha", "zeta", None]


# ── the whole result ──────────────────────────────────────────────────────────

def test_the_result_says_whose_it_is():
    s = build()
    assert (s.student_id, s.matric_no, s.name, s.course_id, s.course_code) == (7, "S7", "Seven", 1, "C1")


def test_every_result_is_a_frozen_dataclass():
    s = build(rate=rate(present=1), records=rows("present"), session_counts={1: counts(polls=1)},
              scores=[score(1, 50.0)], games=[game(1)], topics=[topic("graded", "T", 1, 1)])
    for obj in (s, s.attendance, s.participation, s.participation.by_session[0], s.graded, s.graded.scores[0],
                s.games, s.topics_graded[0]):
        assert is_dataclass(obj)
        with pytest.raises(FrozenInstanceError):
            obj.enough_data = True      # type: ignore[misc]


def test_minimums_come_from_the_settings(monkeypatch):
    monkeypatch.setattr(settings, "ANALYTICS_MIN_SESSIONS", 1)
    monkeypatch.setattr(settings, "ANALYTICS_MIN_GRADED_QUIZZES", 1)
    monkeypatch.setattr(settings, "ANALYTICS_MIN_GAMES", 1)
    monkeypatch.setattr(settings, "ANALYTICS_MIN_TOPIC_QUESTIONS", 1)
    s = build_student(**WHO, **COURSE, rate=rate(present=1), records=rows("present"), session_counts={},
                      scores=[score(1, 50.0)], games=[game(1)], topics=[topic("graded", "T", 1, 1)])
    assert s.attendance.enough_data and s.participation.enough_data and s.graded.enough_data
    assert s.games.enough_data and s.topics_graded[0].enough_data
    assert Minimums.from_settings().sessions == 1


def test_default_minimums():
    m = Minimums.from_settings()
    assert (m.sessions, m.graded_quizzes, m.games, m.topic_questions) == (3, 3, 2, 3)
