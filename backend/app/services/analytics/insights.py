"""A student's own learning insights (FR-705) — S62.
Documented in docs/interfaces.md ("Student's own insights").

Built only from `indicators` (S60) and `attendance_read`; never writes.
- Whose data: the caller's only. `my_insights` takes the signed-in `User` and finds their `students` row
  itself; nothing a request sends can name another student, so another student's data can't be read.
- Which course: one the student is enrolled in now (403 otherwise, also for an unknown course).
- Quiz figures use `audience="student"`: only released results count (FR-618). Graded and game quiz
  performance and topic mastery stay apart (FR-702).
- Anonymous questions are not counted per student (FR-713), as in every M7 figure.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.user import Student, User
from app.services import attendance_read
from app.services.analytics import indicators
from app.services.analytics.indicators import (
    AttendanceIndicator,
    GameIndicator,
    GradedQuizIndicator,
    Minimums,
    ParticipationIndicator,
    TopicMastery,
)

__all__ = ["AttendanceMark", "TopicMasteryByType", "StudentInsights", "my_insights"]


@dataclass(frozen=True)
class AttendanceMark:
    session_id: int
    date: date | None
    class_type: str
    status: str                  # present | late | excused | absent


@dataclass(frozen=True)
class TopicMasteryByType:
    graded: tuple[TopicMastery, ...]   # released graded quizzes only (FR-618)
    game: tuple[TopicMastery, ...]


@dataclass(frozen=True)
class StudentInsights:
    course_id: int
    course_code: str
    course_name: str
    from_date: date | None
    to_date: date | None
    attendance: AttendanceIndicator
    attendance_by_session: tuple[AttendanceMark, ...]   # closed sessions, oldest first, excused included
    engagement: ParticipationIndicator                  # the student's own counts (named questions only)
    graded: GradedQuizIndicator                         # released results only
    games: GameIndicator
    topic_mastery: TopicMasteryByType


async def _enrolled(db: AsyncSession, student_id: int, course_id: int) -> bool:
    return await db.scalar(
        select(Enrollment.student_id).join(ClassOccurrence, ClassOccurrence.id == Enrollment.occurrence_id)
        .where(ClassOccurrence.course_id == course_id, Enrollment.student_id == student_id).limit(1)) is not None


async def my_insights(db: AsyncSession, user: User, course_id: int, from_date: date | None = None,
                      to_date: date | None = None, *, minimums: Minimums | None = None) -> StudentInsights:
    """The signed-in student's own insights in one course they're enrolled in (FR-705). 403 when the user
    has no student record or isn't enrolled in the course."""
    student_id = await db.scalar(select(Student.id).where(Student.user_id == user.id))
    if student_id is None or not await _enrolled(db, student_id, course_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="You are not enrolled in this course")
    ind = await indicators.student_indicators(db, student_id, course_id, audience="student",
                                              from_date=from_date, to_date=to_date, minimums=minimums)
    if ind is None:          # enrolment changed between the two reads
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="You are not enrolled in this course")
    marks = await attendance_read.student_records(db, student_id, course_id, from_date, to_date)
    course_name = await db.scalar(select(Course.name).where(Course.id == course_id))
    return StudentInsights(
        course_id=ind.course_id, course_code=ind.course_code, course_name=course_name or "",
        from_date=from_date, to_date=to_date, attendance=ind.attendance,
        attendance_by_session=tuple(AttendanceMark(session_id=r.session_id, date=r.date, class_type=r.class_type,
                                                   status=r.status) for r in marks),
        engagement=ind.participation, graded=ind.graded, games=ind.games,
        topic_mastery=TopicMasteryByType(graded=ind.topics_graded, game=ind.topics_game))
