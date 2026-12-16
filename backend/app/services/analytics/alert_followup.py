"""At-risk alert list and the lecturer's follow-up (FR-712, FR-715). Documented in docs/interfaces.md.

`list_for_course` gives a course's at-risk students with their alerts (rule, the numbers behind it, plain-language
evidence) from `m7_alerts` (kept by the evaluation in `alerts`). `follow_up` lets a teaching lecturer mark one alert
acknowledged, followed up or dismissed, with an optional note; each real change is audited. The router checks who
may call these.

The follow-up is a mark on the alert row only: it never changes whether the rule holds (the evaluation keeps doing that), and
a dismissed alert that clears and recurs is a new alert with no follow-up.
"""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timezone import now_myt
from app.models.analytics import Alert
from app.models.user import Student, User
from app.services.analytics.alerts import RULE_LABELS
from app.services.audit_service import write_log

__all__ = ["AUDIT_ACTION", "FollowUpIn", "AlertOut", "AtRiskStudent", "AlertList", "list_for_course", "follow_up"]

AUDIT_ACTION = "ANALYTICS_ALERT_FOLLOW_UP"
FollowUp = Literal["acknowledged", "followed_up", "dismissed"]
StateFilter = Literal["active", "cleared", "all"]


class FollowUpIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: FollowUp
    note: str | None = Field(None, max_length=1000)

    @field_validator("note")
    @classmethod
    def _blank_is_none(cls, v: str | None) -> str | None:
        v = v.strip() if v is not None else None
        return v or None


class AlertOut(BaseModel):
    id: int
    student_id: int
    rule: str
    rule_label: str
    state: str                    # active | cleared
    value: float
    threshold: float
    detail: str
    raised_at: datetime
    last_seen_at: datetime
    cleared_at: datetime | None
    follow_up: str | None         # acknowledged | followed_up | dismissed | null (not yet)
    follow_up_note: str | None
    follow_up_by: int | None      # users.id
    follow_up_by_name: str | None
    follow_up_at: datetime | None


class AtRiskStudent(BaseModel):
    student_id: int
    name: str
    matric_no: str
    alerts: list[AlertOut]


class AlertList(BaseModel):
    course_id: int
    state: str
    include_dismissed: bool
    student_count: int
    alert_count: int
    students: list[AtRiskStudent]


def _out(a: Alert, by_name: str | None) -> AlertOut:
    return AlertOut(id=a.id, student_id=a.student_id, rule=a.rule, rule_label=RULE_LABELS.get(a.rule, a.rule),
                    state=a.state, value=a.value, threshold=a.threshold, detail=a.detail, raised_at=a.raised_at,
                    last_seen_at=a.last_seen_at, cleared_at=a.cleared_at, follow_up=a.follow_up,
                    follow_up_note=a.follow_up_note, follow_up_by=a.follow_up_by, follow_up_by_name=by_name,
                    follow_up_at=a.follow_up_at)


async def _names(db: AsyncSession, user_ids: set[int]) -> dict[int, str]:
    if not user_ids:
        return {}
    return dict((await db.execute(select(User.id, User.name).where(User.id.in_(user_ids)))).all())


async def list_for_course(db: AsyncSession, course_id: int, state: StateFilter = "active",
                          include_dismissed: bool = False) -> AlertList:
    """The course's at-risk students and their alerts, students by name, alerts newest first. By default only active
    alerts that weren't dismissed (the lecturer's working list)."""
    q = (select(Alert, User.name, Student.matric_no).join(Student, Student.id == Alert.student_id)
         .join(User, User.id == Student.user_id).where(Alert.course_id == course_id))
    if state != "all":
        q = q.where(Alert.state == state)
    if not include_dismissed:
        q = q.where((Alert.follow_up.is_(None)) | (Alert.follow_up != "dismissed"))
    rows = (await db.execute(q.order_by(User.name, Student.matric_no, Alert.raised_at.desc(), Alert.id.desc()))).all()
    by = await _names(db, {a.follow_up_by for a, _, _ in rows if a.follow_up_by})
    students: dict[int, AtRiskStudent] = {}
    for a, name, matric in rows:
        s = students.setdefault(a.student_id, AtRiskStudent(student_id=a.student_id, name=name, matric_no=matric,
                                                            alerts=[]))
        s.alerts.append(_out(a, by.get(a.follow_up_by)))
    return AlertList(course_id=course_id, state=state, include_dismissed=include_dismissed,
                     student_count=len(students), alert_count=len(rows), students=list(students.values()))


async def follow_up(db: AsyncSession, actor: User, course_id: int, alert_id: int, body: FollowUpIn) -> AlertOut:
    """Mark one alert of the course; audited when the status or note changes (FR-715). Commits. 404 if the alert
    isn't one of this course's."""
    alert = (await db.execute(select(Alert).where(Alert.id == alert_id, Alert.course_id == course_id)
                              .with_for_update())).scalar_one_or_none()
    if alert is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert not found")
    before = {"follow_up": alert.follow_up, "note": alert.follow_up_note}
    after = {"follow_up": body.status, "note": body.note}
    if after != before:
        alert.follow_up, alert.follow_up_note = body.status, body.note
        alert.follow_up_by, alert.follow_up_at = actor.id, now_myt()
        await write_log(db, actor.id, AUDIT_ACTION, "m7_alert", alert.id,
                        old_val={**before, "course_id": course_id, "student_id": alert.student_id,
                                 "rule": alert.rule},
                        new_val=after)
    await db.commit()
    await db.refresh(alert)
    by = await _names(db, {alert.follow_up_by} if alert.follow_up_by else set())
    return _out(alert, by.get(alert.follow_up_by))
