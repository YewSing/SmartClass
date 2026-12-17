"""Notifications to a class's students about something the lecturer started in the interaction."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import after_commit
from app.models.class_ import ClassOccurrence, Course
from app.models.session import AttendanceSession
from app.services import notify
from app.services.notifications import announcements


async def to_students(db: AsyncSession, attendance_session_id: int, event: str, payload: dict) -> None:
    """Queue `event` to the class's active enrolled students for after the commit."""
    session = await db.get(AttendanceSession, attendance_session_id)
    if session is None or session.occurrence_id is None:
        return
    student_user_ids = await announcements.recipients(db, session.occurrence_id)
    if not student_user_ids:
        return
    course_code = await db.scalar(
        select(Course.code).join(ClassOccurrence, ClassOccurrence.course_id == Course.id)
        .where(ClassOccurrence.id == session.occurrence_id))
    payload = {**payload, "attendance_session_id": attendance_session_id, "course_code": course_code}

    async def _after() -> None:
        await notify.emit(event, student_user_ids, payload)

    after_commit(db, _after)
