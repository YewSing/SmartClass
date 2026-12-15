"""Notification hooks called from Module 3 and 4 code (FR-206): one call each, after which the event is
raised through `notify.emit` once the caller's transaction commits (`after_commit`).

- `attendance_flagged`: a student says "I'm here but wasn't recognised" -> the class's lecturer.
- `face_enrolment_pending`: a face enrolment needs a person's review -> the lecturers who teach the student.
- `face_enrolment_decided`: a reviewer approved or rejected it -> the student.

A hook never fails the request that calls it: a problem finding the recipients is logged and nothing is sent.
"""
from __future__ import annotations

import logging

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import after_commit
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.session import AttendanceSession
from app.models.user import Lecturer, User
from app.services import notify

log = logging.getLogger(__name__)


def _emit_after_commit(db: AsyncSession, event: str, user_ids: list[int], payload: dict) -> None:
    if not user_ids:
        return

    async def _send() -> None:
        await notify.emit(event, user_ids, payload)

    after_commit(db, _send)


def _active_lecturers():
    return select(Lecturer.user_id).join(User, User.id == Lecturer.user_id).where(User.status == "active")


async def attendance_flagged(db: AsyncSession, session_id: int, flag_id: int) -> None:
    try:
        await _attendance_flagged(db, session_id, flag_id)
    except Exception as exc:  # noqa: BLE001 - a notification never fails the request
        log.warning("attendance.flagged not sent (%s)", exc.__class__.__name__)


async def face_enrolment_pending(db: AsyncSession, student_id: int, enrolment_id: int) -> None:
    try:
        await _face_enrolment_pending(db, student_id, enrolment_id)
    except Exception as exc:  # noqa: BLE001 - a notification never fails the request
        log.warning("face_enrolment.pending_review not sent (%s)", exc.__class__.__name__)


async def _attendance_flagged(db: AsyncSession, session_id: int, flag_id: int) -> None:
    session = await db.get(AttendanceSession, session_id)
    if session is None:
        return
    occ = await db.get(ClassOccurrence, session.occurrence_id) if session.occurrence_id else None
    lecturer_id = (occ.lecturer_id if occ is not None and occ.lecturer_id else None) or session.lecturer_id
    user_id = await db.scalar(_active_lecturers().where(Lecturer.id == lecturer_id))
    code = await db.scalar(select(Course.code).where(Course.id == occ.course_id)) if occ is not None else None
    _emit_after_commit(db, "attendance.flagged", [user_id] if user_id else [],
                       {"session_id": session_id, "flag_id": flag_id, "course_code": code})


async def _face_enrolment_pending(db: AsyncSession, student_id: int, enrolment_id: int) -> None:
    lecturers = (await db.execute(
        _active_lecturers().distinct()
        .join(ClassOccurrence, ClassOccurrence.lecturer_id == Lecturer.id)
        .join(Enrollment, Enrollment.occurrence_id == ClassOccurrence.id)
        .where(Enrollment.student_id == student_id))).scalars().all()
    _emit_after_commit(db, "face_enrolment.pending_review", list(lecturers), {"enrolment_id": enrolment_id})


def face_enrolment_decided(db: AsyncSession, student_user_id: int, enrolment_id: int, approved: bool) -> None:
    _emit_after_commit(db, "face_enrolment.result", [student_user_id],
                       {"enrolment_id": enrolment_id, "status": "approved" if approved else "rejected"})
