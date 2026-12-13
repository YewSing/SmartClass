"""Student and lecturer dashboards (FR-201, FR-202) — S18; a course's SPeCTRUM page (S20).

Each endpoint reads only the signed-in user's own data (NFR-04); see `services/dashboard/reads.py`.
"""
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import require_role
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.user import Student, User
from app.schemas.dashboard import LecturerDashboardOut, MoodleCourseOut, StudentDashboardOut
from app.services.dashboard import moodle_course, reads
from app.services.kb.moodle_client import MoodleError

router = APIRouter(tags=["dashboard"])


@router.get("/student/me/dashboard", response_model=StudentDashboardOut)
async def student_dashboard(
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(require_role("student")),
):
    """Today's classes with my attendance status, my rate per course, Moodle deadlines and
    announcements (with refreshed_at) and my unread urgent/important notifications."""
    return await reads.student_dashboard(db, actor)


@router.get("/lecturer/dashboard", response_model=LecturerDashboardOut)
async def lecturer_dashboard(
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(require_role("lecturer")),
):
    """Today's classes, the current (open) or latest closed session's attendance counts and my
    unread urgent/important notifications."""
    return await reads.lecturer_dashboard(db, actor)


async def _enrolled_course(db: AsyncSession, user: User, course_id: int) -> Course:
    course = await db.scalar(
        select(Course).join(ClassOccurrence, ClassOccurrence.course_id == Course.id)
        .join(Enrollment, Enrollment.occurrence_id == ClassOccurrence.id)
        .join(Student, Student.id == Enrollment.student_id)
        .where(Course.id == course_id, Student.user_id == user.id).limit(1))
    if course is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You are not enrolled in this course")
    return course


_ACTIVE_TYPES = {"text/html", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/xml"}
_NOT_IN_MOODLE = "This course has no SPeCTRUM page"
_MOODLE_DOWN = "Couldn't reach SPeCTRUM. Try again later."


@router.get("/student/me/courses/{course_id}/moodle", response_model=MoodleCourseOut)
async def student_moodle_course(
    course_id: int,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(require_role("student")),
):
    """The SPeCTRUM main page of a course I'm enrolled in: its visible sections and modules."""
    course = await _enrolled_course(db, actor, course_id)
    try:
        return await moodle_course.course_page(course)
    except moodle_course.CourseNotInMoodle:
        raise HTTPException(status.HTTP_404_NOT_FOUND, _NOT_IN_MOODLE)
    except (MoodleError, httpx.HTTPError):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, _MOODLE_DOWN)


@router.get("/student/me/courses/{course_id}/moodle/files/{module_id}")
async def student_moodle_file(
    course_id: int,
    module_id: int,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(require_role("student")),
):
    """Stream the file of a File resource on that course page (the service token stays here)."""
    course = await _enrolled_course(db, actor, course_id)
    try:
        client, info, stream = await moodle_course.open_module_file(course, module_id)
    except moodle_course.CourseNotInMoodle:
        raise HTTPException(status.HTTP_404_NOT_FOUND, _NOT_IN_MOODLE)
    except moodle_course.ModuleNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This item has no file to open")
    except (MoodleError, httpx.HTTPError):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, _MOODLE_DOWN)

    async def body():
        try:
            async for chunk in stream.aiter_bytes():
                yield chunk
        finally:
            await stream.aclose()
            await client.__aexit__(None, None, None)

    media_type = info.get("mimetype") or stream.content_type or "application/octet-stream"
    # Pages and SVGs from Moodle must not run as API-origin content
    active = media_type.split(";")[0].strip().lower() in _ACTIVE_TYPES
    if active:
        media_type = "application/octet-stream"
    disposition = "attachment" if active else "inline"
    return StreamingResponse(body(), media_type=media_type, headers={
        "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(info.get('filename') or 'file')}",
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
    })
