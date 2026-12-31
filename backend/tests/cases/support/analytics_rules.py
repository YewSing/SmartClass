from dataclasses import replace

from datetime import date


from app.services.analytics import indicators, rules

from app.services.analytics.indicators import QuizScorePoint, SessionParticipation

RS = rules.RuleSettings(
    min_attendance=80.0, consecutive_absences=3, declining_quizzes=3, participation_drop=0.5, recent_sessions=2
)

MINS = indicators.Minimums(sessions=3, graded_quizzes=3, games=2, topic_questions=3, trend_flat_points=2.0)


def base():
    return indicators.build_student(
        student_id=1,
        matric_no="S1",
        name="One",
        course_id=1,
        course_code="C1",
        rate=None,
        records=[],
        session_counts={},
        scores=[],
        games=[],
        topics=[],
        minimums=MINS,
    )


def with_attendance(rate=None, consecutive=0, enough=True, counted=10):
    s = base()
    return replace(
        s,
        attendance=replace(
            s.attendance, rate=rate, consecutive_absences=consecutive, counted_sessions=counted, enough_data=enough
        ),
    )


def with_scores(percents, enough=True):
    s = base()
    points = tuple(
        QuizScorePoint(quiz_id=i, quiz_title=f"Q{i}", date=date(2026, 10, i + 1), percent=p, complete=True)
        for i, p in enumerate(percents)
    )
    return replace(
        s,
        graded=replace(
            s.graded,
            scores=points,
            quizzes=len(percents),
            declining_run=indicators.declining_run(list(percents)),
            enough_data=enough,
        ),
    )


def with_participation(series, enough=True):
    s = base()
    rows = tuple(
        SessionParticipation(
            session_id=i,
            date=None,
            status="present",
            polls_answered=n,
            questions=0,
            reactions=0,
            quick_answers=0,
            upvotes=0,
            confusion=0,
            participation=n,
        )
        for i, n in enumerate(series)
    )
    return replace(s, participation=replace(s.participation, by_session=rows, sessions=len(rows), enough_data=enough))
