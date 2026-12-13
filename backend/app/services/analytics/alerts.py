"""At-risk rule evaluation and alerts (FR-710, FR-711) — S64. Documented in docs/interfaces.md.

When: the rules of a course are evaluated after one of its class sessions is finalised (closed), after one of its
graded quizzes gets a score (auto, AI or a lecturer's change), and at least every `ANALYTICS_EVAL_DAILY_HOURS`.
Nothing in M3 or M6 calls in here: the job (`run_due`, every `ANALYTICS_EVAL_SECONDS`) observes their state. Each
course has a *trigger key*: how many of its sessions are closed and the latest `closed_at`, and how many graded-quiz
answers have a score and the latest `graded_at`. A changed key means something was finalised or graded since the last
evaluation (a reopened and re-closed session moves `closed_at`; a re-grade moves `graded_at`). The key also holds
the course's rule settings' `updated_at` (S63), so a threshold change or a rule turned off is acted on next round.

What: `evaluate_course` runs the course's rules (`rules.evaluate` with `rule_settings.for_course`) on every enrolled
student's indicators (`indicators.course_indicators`, the three read interfaces only, FR-701) and keeps `m7_alerts`:

- a rule that holds and has no active alert → a new active alert. Once the transaction commits, the course's
  lecturers get one `at_risk.alert` (Module 2) for the whole evaluation: how many students are newly at risk,
  naming the first few, linked to the course's at-risk list (so a large class doesn't flood them);
- a rule that still holds → its evidence is refreshed, no new notification;
- a rule that no longer holds (or is "not enough data", or turned off, or the student left the course) → cleared.
  If it holds again later that is a new alert and a new notification (FR-711).

Evaluations of one course are serialised with a transaction-level advisory lock.
"""
from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal, after_commit, run_after_commit
from app.core.timezone import now_myt
from app.models.analytics import Alert, EvalState, RuleSetting
from app.models.class_ import ClassOccurrence, Course
from app.models.quiz import Quiz, QuizAnswer, QuizAttempt
from app.models.session import AttendanceSession
from app.models.user import Lecturer, User
from app.services import notify
from app.services.analytics import indicators, rule_settings, rules
from app.services.attendance_stats import REPORT_SESSION_STATUSES

__all__ = ["EVENT", "RULE_LABELS", "Evaluation", "clock", "trigger_keys", "evaluate_course", "run_due",
           "alert_loop"]

log = logging.getLogger(__name__)

EVENT = "at_risk.alert"
_LOCK_SPACE = 7064          # first key of the advisory lock; the second is the course id

RULE_LABELS: dict[str, str] = {
    "attendance_rate": "Low attendance",
    "consecutive_absences": "Consecutive absences",
    "declining_scores": "Declining quiz scores",
    "participation_drop": "Participation drop",
}


def clock() -> datetime:
    """Current naive MYT time. Tests monkeypatch this (controlled clock)."""
    return now_myt()


@dataclass(frozen=True)
class Evaluation:
    course_id: int
    raised: tuple[int, ...]       # ids of the alerts raised now (one notification each)
    kept: tuple[int, ...]         # still active, evidence refreshed
    cleared: tuple[int, ...]


# ── triggers ───────────────────────────────────────────────────────────────────

def _stamp(n: int, latest: datetime | None) -> str:
    return f"{n}@{latest.isoformat() if latest else '-'}"


async def trigger_keys(db: AsyncSession, course_ids: list[int] | None = None) -> dict[int, str]:
    """{course_id: trigger key} for every course with a class (or the given ones)."""
    courses = select(ClassOccurrence.course_id).distinct()
    if course_ids is not None:
        courses = courses.where(ClassOccurrence.course_id.in_(course_ids))
    ids = list((await db.execute(courses)).scalars())
    if not ids:
        return {}
    closed = dict((cid, _stamp(n, at)) for cid, n, at in (await db.execute(
        select(ClassOccurrence.course_id, func.count(AttendanceSession.id), func.max(AttendanceSession.closed_at))
        .join(AttendanceSession, AttendanceSession.occurrence_id == ClassOccurrence.id)
        .where(ClassOccurrence.course_id.in_(ids), AttendanceSession.status.in_(REPORT_SESSION_STATUSES))
        .group_by(ClassOccurrence.course_id))).all())
    graded = dict((cid, _stamp(n, at)) for cid, n, at in (await db.execute(
        select(Quiz.course_id, func.count(QuizAnswer.id), func.max(QuizAnswer.graded_at))
        .join(QuizAttempt, QuizAttempt.quiz_id == Quiz.id)
        .join(QuizAnswer, QuizAnswer.attempt_id == QuizAttempt.id)
        .where(Quiz.course_id.in_(ids), Quiz.type == "graded", QuizAnswer.graded_at.is_not(None))
        .group_by(Quiz.course_id))).all())
    changed = dict((await db.execute(
        select(RuleSetting.course_id, RuleSetting.updated_at).where(RuleSetting.course_id.in_(ids)))).all())
    empty = _stamp(0, None)
    return {cid: f"s:{closed.get(cid, empty)}|q:{graded.get(cid, empty)}"
                 f"|r:{changed[cid].isoformat() if changed.get(cid) else '-'}" for cid in ids}


# ── evaluation ─────────────────────────────────────────────────────────────────

async def _lecturer_user_ids(db: AsyncSession, course_id: int) -> list[int]:
    return sorted(set((await db.execute(
        select(Lecturer.user_id).join(ClassOccurrence, ClassOccurrence.lecturer_id == Lecturer.id)
        .join(User, User.id == Lecturer.user_id)
        .where(ClassOccurrence.course_id == course_id, User.status == "active"))).scalars()))


SUMMARY_NAMES = 3          # students named in the summary; the rest are counted


def _summary(code: str | None, new: list[tuple[Alert, indicators.StudentIndicators, rules.RuleHit]]) -> str:
    """"3 students newly at risk in WIF3001: Aina (Low attendance), Bala (Low attendance, Consecutive absences)
    and 1 more." One entry per student, their new rules in rule order."""
    by_student: dict[int, tuple[indicators.StudentIndicators, list[str]]] = {}
    for _alert, ind, hit in new:
        by_student.setdefault(ind.student_id, (ind, []))[1].append(hit.rule)
    entries = [f"{ind.name} ({', '.join(RULE_LABELS[r] for r in sorted(rs, key=list(RULE_LABELS).index))})"
               for ind, rs in sorted(by_student.values(), key=lambda v: (v[0].name, v[0].student_id))]
    n = len(entries)
    shown = ", ".join(entries[:SUMMARY_NAMES])
    more = f" and {n - SUMMARY_NAMES} more" if n > SUMMARY_NAMES else ""
    return f"{n} student{'' if n == 1 else 's'} newly at risk in {code}: {shown}{more}. Open the At risk list to follow up."


async def evaluate_course(db: AsyncSession, course_id: int, now: datetime | None = None) -> Evaluation:
    """Evaluate the course's rules and keep its alerts (see the module docstring). Doesn't commit: the caller
    commits and then runs the after-commit callbacks (`run_after_commit`), which send the notifications."""
    now = now or clock()
    await db.execute(text("SELECT pg_advisory_xact_lock(:a, :b)"), {"a": _LOCK_SPACE, "b": course_id})
    rs = await rule_settings.for_course(db, course_id)
    students = await indicators.course_indicators(db, course_id)
    hits = {(ind.student_id, h.rule): (ind, h) for ind in students for h in rules.evaluate(ind, rs)}
    active = {(a.student_id, a.rule): a for a in (await db.execute(
        select(Alert).where(Alert.course_id == course_id, Alert.state == "active").with_for_update())).scalars()}

    kept, cleared, new = [], [], []
    for key, alert in active.items():
        if key in hits:
            _, h = hits[key]
            alert.value, alert.threshold, alert.detail, alert.last_seen_at = h.value, h.threshold, h.detail, now
            kept.append(alert.id)
        else:
            alert.state, alert.cleared_at = "cleared", now
            cleared.append(alert.id)
    for key, (ind, h) in hits.items():
        if key in active:
            continue
        alert = Alert(course_id=course_id, student_id=ind.student_id, rule=h.rule, state="active", value=h.value,
                      threshold=h.threshold, detail=h.detail, raised_at=now, last_seen_at=now)
        db.add(alert)
        new.append((alert, ind, h))
    await db.flush()

    if new:
        lecturers = await _lecturer_user_ids(db, course_id)
        code = await db.scalar(select(Course.code).where(Course.id == course_id))
        payload = {"course_id": course_id, "course_code": code, "alert_id": min(a.id for a, _, _ in new),
                   "message": _summary(code, new)}

        async def _after() -> None:
            await notify.emit(EVENT, lecturers, payload)

        if lecturers:
            after_commit(db, _after)
    return Evaluation(course_id, tuple(a.id for a, _, _ in new), tuple(kept), tuple(cleared))


# ── the job ────────────────────────────────────────────────────────────────────

async def _due(db: AsyncSession, now: datetime) -> list[int]:
    keys = await trigger_keys(db)
    seen = {s.course_id: s for s in (await db.execute(select(EvalState))).scalars()}
    stale = now - timedelta(hours=settings.ANALYTICS_EVAL_DAILY_HOURS)
    return sorted(cid for cid, key in keys.items()
                  if cid not in seen or seen[cid].trigger_key != key or seen[cid].evaluated_at <= stale)


async def run_due() -> list[Evaluation]:
    """Evaluate every course that is due (a session finalised, a quiz graded, or a day since the last run), each
    in its own transaction; a course that fails is logged and tried again next round."""
    async with AsyncSessionLocal() as db:
        due = await _due(db, clock())
    out: list[Evaluation] = []
    for course_id in due:
        try:
            async with AsyncSessionLocal() as db:
                now = clock()
                await db.execute(text("SELECT pg_advisory_xact_lock(:a, :b)"), {"a": _LOCK_SPACE, "b": course_id})
                # the key before evaluating: anything finalised while this runs gives a new key next round
                key = (await trigger_keys(db, [course_id]))[course_id]
                result = await evaluate_course(db, course_id, now)
                await db.execute(insert(EvalState).values(course_id=course_id, trigger_key=key, evaluated_at=now)
                                 .on_conflict_do_update(index_elements=[EvalState.course_id],
                                                        set_={"trigger_key": key, "evaluated_at": now}))
                await db.commit()
                await run_after_commit(db)
                out.append(result)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("at-risk evaluation failed for course %s", course_id)
    return out


async def alert_loop() -> None:
    """Background task started in main.py. `ANALYTICS_EVAL_SECONDS` <= 0 turns it off."""
    if settings.ANALYTICS_EVAL_SECONDS <= 0:
        return
    while True:
        try:
            done = await run_due()
            raised = sum(len(e.raised) for e in done)
            if raised:
                log.info("at-risk evaluation: %d courses, %d new alerts", len(done), raised)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("at-risk evaluation round failed")
        await _sleep(settings.ANALYTICS_EVAL_SECONDS)


_sleep = asyncio.sleep   # tests replace this (not asyncio.sleep itself)
