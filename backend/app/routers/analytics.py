"""Module 7 analytics: lecturer views (FR-703, FR-704, FR-707, FR-714, FR-716) — S61; a student's own
insights (FR-705) — S62.

A student reaches only their own insights in a course they're enrolled in. A lecturer reaches a class's analytics only if they teach it (`ensure_teaches_occurrence`, 403 also for an
unknown class); an administrator may open any class (404 if it doesn't exist). Read only.
"""
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import ensure_teaches_occurrence, require_role
from app.models.class_ import ClassOccurrence
from app.models.user import User
from app.services.analytics import insights, rule_settings, views

router = APIRouter(tags=["analytics"])

_staff = require_role("lecturer", "admin")
_lecturer = require_role("lecturer")
_student = require_role("student")


async def _class(db: AsyncSession, actor: User, occurrence_id: int) -> ClassOccurrence:
    if actor.role != "admin":
        await ensure_teaches_occurrence(db, actor, occurrence_id)      # NFR-04, FR-714
    occ = (await db.execute(select(ClassOccurrence).options(selectinload(ClassOccurrence.course))
                            .where(ClassOccurrence.id == occurrence_id))).scalar_one_or_none()
    if occ is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found")
    return occ


def _range(from_: date | None, to: date | None) -> None:
    if from_ and to and from_ > to:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="from must not be after to")


async def _dashboard(db: AsyncSession, actor: User, occurrence_id: int, from_: date | None,
                     to: date | None) -> views.ClassDashboard:
    occ = await _class(db, actor, occurrence_id)
    _range(from_, to)
    return await views.class_dashboard(db, occurrence_id=occ.id, course_id=occ.course_id,
                                       course_code=occ.course.code, course_name=occ.course.name,
                                       from_date=from_, to_date=to)


@router.get("/lecturer/classes/{occurrence_id}/analytics", response_model=views.ClassDashboard)
async def class_analytics(occurrence_id: int, from_: date | None = Query(None, alias="from"),
                          to: date | None = Query(None), db: AsyncSession = Depends(get_db),
                          actor: User = Depends(_staff)):
    """Class-level dashboard of the class's course (FR-703, FR-716)."""
    return await _dashboard(db, actor, occurrence_id, from_, to)


@router.get("/lecturer/classes/{occurrence_id}/analytics/export.csv")
async def class_analytics_csv(occurrence_id: int, from_: date | None = Query(None, alias="from"),
                              to: date | None = Query(None), db: AsyncSession = Depends(get_db),
                              actor: User = Depends(_staff)):
    """The course analytics report as CSV, one row per student (FR-707)."""
    d = await _dashboard(db, actor, occurrence_id, from_, to)
    return Response(content=views.dashboard_csv(d), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{views.csv_filename(d)}"'})


@router.get("/lecturer/classes/{occurrence_id}/analytics/students/{student_id}",
            response_model=views.StudentView)
async def student_analytics(occurrence_id: int, student_id: int, from_: date | None = Query(None, alias="from"),
                            to: date | None = Query(None), db: AsyncSession = Depends(get_db),
                            actor: User = Depends(_staff)):
    """One student's indicators, trends and at-risk rules (FR-704). 404 if not enrolled in the course."""
    occ = await _class(db, actor, occurrence_id)
    _range(from_, to)
    view = await views.student_view(db, occurrence_id=occ.id, course_id=occ.course_id,
                                    course_name=occ.course.name, student_id=student_id, from_date=from_, to_date=to)
    if view is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not in this course")
    return view


@router.get("/lecturer/classes/{occurrence_id}/analytics/rules", response_model=rule_settings.RuleSettingsOut)
async def get_rules(occurrence_id: int, db: AsyncSession = Depends(get_db), actor: User = Depends(_staff)):
    """The course's at-risk thresholds and which rules are on (FR-709): defaults with the course's own values."""
    occ = await _class(db, actor, occurrence_id)
    return await rule_settings.read(db, occ.course_id)


@router.put("/lecturer/classes/{occurrence_id}/analytics/rules", response_model=rule_settings.RuleSettingsOut)
async def put_rules(occurrence_id: int, body: rule_settings.RuleSettingsIn, db: AsyncSession = Depends(get_db),
                    actor: User = Depends(_lecturer)):
    """Change the course's thresholds or turn rules on/off; teaching lecturer only, audited (FR-709, FR-715).
    Only the fields sent change; a threshold sent as null goes back to the default."""
    occ = await _class(db, actor, occurrence_id)
    return await rule_settings.update(db, actor, occ.course_id, body)


@router.get("/student/me/insights", response_model=insights.StudentInsights)
async def my_insights(course_id: int = Query(...), from_: date | None = Query(None, alias="from"),
                      to: date | None = Query(None), db: AsyncSession = Depends(get_db),
                      actor: User = Depends(_student)):
    """The caller's own attendance, engagement, quiz performance and topic mastery in one enrolled course
    (FR-705). There is no student parameter: the data is always the signed-in student's own."""
    _range(from_, to)
    return await insights.my_insights(db, actor, course_id, from_, to)
