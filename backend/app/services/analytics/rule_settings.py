"""Per-course at-risk thresholds and rule on/off (FR-709, FR-715) — S63.

`for_course` gives the rules' settings for one course: the config defaults (`ANALYTICS_RISK_*`) with the course's
own values from `m7_rule_settings` on top. `update` changes them for a lecturer who teaches the course (the router
checks that) and writes one audit entry per real change. A threshold set to null goes back to the default.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timezone import now_myt
from app.models.analytics import RuleSetting
from app.models.user import User
from app.services.analytics.rules import RULES, Rule, RuleSettings
from app.services.audit_service import write_log

__all__ = ["THRESHOLDS", "RuleSettingsIn", "RuleSettingsOut", "for_course", "read", "update"]

THRESHOLDS = ("min_attendance", "consecutive_absences", "declining_quizzes", "participation_drop", "recent_sessions")
AUDIT_ACTION = "ANALYTICS_RULES_UPDATE"


class RuleSettingsIn(BaseModel):
    """Only the fields sent are changed. A threshold sent as null goes back to the default; on/off can't be null."""
    model_config = ConfigDict(extra="forbid")

    min_attendance: float | None = Field(None, ge=0, le=100)          # (a) percent
    consecutive_absences: int | None = Field(None, ge=1, le=50)       # (b)
    declining_quizzes: int | None = Field(None, ge=2, le=20)          # (c) a run needs at least two scores
    participation_drop: float | None = Field(None, ge=0, lt=1)        # (d) a share
    recent_sessions: int | None = Field(None, ge=1, le=20)            # (d)
    enabled: dict[Rule, bool] | None = None                           # {rule: on}; rules left out keep their state


class RuleSettingsOut(BaseModel):
    course_id: int
    min_attendance: float
    consecutive_absences: int
    declining_quizzes: int
    participation_drop: float
    recent_sessions: int
    enabled: dict[str, bool]              # every rule (a)-(d)
    defaults: dict[str, float | int]      # the config defaults for the five thresholds
    overridden: list[str]                 # thresholds the course has set itself
    updated_at: datetime | None
    updated_by: int | None


def _merge(row: RuleSetting | None) -> RuleSettings:
    d = RuleSettings.from_settings()
    if row is None:
        return d
    vals = {k: (getattr(row, k) if getattr(row, k) is not None else getattr(d, k)) for k in THRESHOLDS}
    on = frozenset(r for r in RULES if getattr(row, f"{r}_on"))
    return RuleSettings(**vals, enabled=on)


async def _row(db: AsyncSession, course_id: int, lock: bool = False) -> RuleSetting | None:
    q = select(RuleSetting).where(RuleSetting.course_id == course_id)
    if lock:
        q = q.with_for_update()
    return (await db.execute(q)).scalar_one_or_none()


async def for_course(db: AsyncSession, course_id: int) -> RuleSettings:
    """The settings the rules use for this course (defaults + the course's own values)."""
    return _merge(await _row(db, course_id))


def _out(course_id: int, row: RuleSetting | None) -> RuleSettingsOut:
    rs, d = _merge(row), RuleSettings.from_settings()
    return RuleSettingsOut(
        course_id=course_id, **{k: getattr(rs, k) for k in THRESHOLDS},
        enabled={r: r in rs.enabled for r in RULES},
        defaults={k: getattr(d, k) for k in THRESHOLDS},
        overridden=[k for k in THRESHOLDS if row is not None and getattr(row, k) is not None],
        updated_at=row.updated_at if row else None, updated_by=row.updated_by if row else None)


async def read(db: AsyncSession, course_id: int) -> RuleSettingsOut:
    return _out(course_id, await _row(db, course_id))


def _stored(row: RuleSetting) -> dict[str, Any]:
    return {**{k: getattr(row, k) for k in THRESHOLDS}, **{f"{r}_on": getattr(row, f"{r}_on") for r in RULES}}


async def update(db: AsyncSession, actor: User, course_id: int, body: RuleSettingsIn) -> RuleSettingsOut:
    """Apply the sent fields; audit the old and new stored values when anything changed (FR-715). Commits."""
    await db.execute(insert(RuleSetting).values(course_id=course_id).on_conflict_do_nothing())
    row = await _row(db, course_id, lock=True)
    before = _stored(row)
    sent = body.model_fields_set
    for k in THRESHOLDS:
        if k in sent:
            setattr(row, k, getattr(body, k))
    if "enabled" in sent and body.enabled is not None:
        for r, on in body.enabled.items():
            setattr(row, f"{r}_on", on)
    after = _stored(row)
    if after != before:
        row.updated_by = actor.id
        row.updated_at = now_myt()
        changed = [k for k in after if after[k] != before[k]]
        await write_log(db, actor.id, AUDIT_ACTION, "course", course_id,
                        old_val={k: before[k] for k in changed}, new_val={k: after[k] for k in changed})
    await db.commit()
    await db.refresh(row)
    return _out(course_id, row)
