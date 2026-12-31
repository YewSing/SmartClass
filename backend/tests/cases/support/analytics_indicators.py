
from datetime import date, datetime, timedelta




from app.services.analytics.indicators import Minimums, build_student

from app.services.attendance_read import AttendanceRate, AttendanceRow

from app.services.interaction_read import StudentInteractionCounts

from app.services.quiz_read import GradedScore, TopicResult

D0 = date(2026, 10, 5)

MINS = Minimums(sessions=3, graded_quizzes=3, games=2, topic_questions=3, trend_flat_points=2.0)

WHO = {"student_id": 7, "matric_no": "S7", "name": "Seven"}

COURSE = {"course_id": 1, "course_code": "C1"}


def rate(present=0, late=0, excused=0, absent=0) -> AttendanceRate:
    closed = present + late + excused + absent
    counted = closed - excused
    return AttendanceRate(
        **WHO,
        **COURSE,
        course_name="Course",
        present=present,
        late=late,
        excused=excused,
        absent=absent,
        closed_sessions=closed,
        counted_sessions=counted,
        rate=round((present + late) / counted * 100, 1) if counted else None,
    )


def rows(*statuses) -> list[AttendanceRow]:
    """Closed-session rows oldest first; session ids 1, 2, ..."""
    return [
        AttendanceRow(
            session_id=i,
            occurrence_id=1,
            class_type="LECTURE",
            class_label=None,
            **COURSE,
            **WHO,
            date=D0 + timedelta(days=7 * (i - 1)),
            starts_at=None,
            status=s,
            detected_at=None,
            overridden=False,
        )
        for i, s in enumerate(statuses, start=1)
    ]


def counts(polls=0, questions=0, reactions=0, quick=0, upvotes=0, confusion=0) -> StudentInteractionCounts:
    return StudentInteractionCounts(
        **WHO,
        **COURSE,
        sessions_active=1,
        polls_answered=polls,
        questions=questions,
        upvotes=upvotes,
        quick_answers=quick,
        reactions=reactions,
        confusion=confusion,
    )


def score(quiz_id, percent, pending=0, day=0) -> GradedScore:
    return GradedScore(
        **WHO,
        **COURSE,
        quiz_id=quiz_id,
        quiz_title=f"Q{quiz_id}",
        date=D0 + timedelta(days=day),
        submitted_at=datetime(2026, 10, 5, 9) + timedelta(days=day),
        score=percent / 10,
        max_score=10,
        percent=percent,
        pending_count=pending,
    )


def topic(quiz_type, name, questions, correct, pending=0, answered=None) -> TopicResult:
    graded_ = questions - pending
    return TopicResult(
        **WHO,
        **COURSE,
        quiz_type=quiz_type,
        topic=name,
        question_count=questions,
        answered_count=questions if answered is None else answered,
        correct_count=correct,
        pending_count=pending,
        correct_rate=round(correct / graded_, 4) if graded_ else None,
    )


def build(**kw):
    args = {"rate": None, "records": [], "session_counts": {}, "scores": [], "games": [], "topics": [], **kw}
    return build_student(**WHO, **COURSE, minimums=MINS, **args)
