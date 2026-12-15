"""Student and lecturer dashboard reads (FR-201, FR-202) — S18.

Read only; never commits. Callers pass the signed-in user (NFR-04): a student only ever sees
their own classes, status, rates, snapshot and notifications; a lecturer only the classes they
are assigned to (`ClassOccurrence.lecturer_id`, the same rule as `ensure_teaches_occurrence`).

Where the data comes from:
- attendance rates and closed-session counts: `app.services.attendance_read` (FR-313 interface);
- the student's status in a session that is still open: M3's `attendance_stats.student_course_history`
  (what `/student/me/attendance/courses` shows; `attendance_read` leaves open sessions out);
- the current open session's counts: M3's `session_service.get_session_counts` (the counts the
  lecturer's live roster shows);
- Moodle announcements/deadlines: the S16 snapshot (`moodle_view`); notifications: the S11 feed.
"today" is the MYT date of `clock()`.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.timezone import MYT, now_myt
from app.core.config import settings
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.interaction import InteractionSession, Poll, PollVote, QuickAnswer, QuickQuestion
from app.models.notification import Notification
from app.models.session import AttendanceSession
from app.models.user import Lecturer, Student, User
from app.services import attendance_read, session_service
from app.services.interaction import sessions as interaction_sessions
from app.services.notifications import announcements as announcement_store
from app.services.attendance_stats import StatusCounts, session_date, student_course_history
from app.services.dashboard import lecturer_extras
from app.services.dashboard.moodle_snapshot import get_snapshot
from app.services.notifications import feed
from app.services.session_schedule import scheduled_times

DAY_SESSION_STATUSES = ("open", "closed", "needs_confirmation")   # a class that ran (or runs) today


def clock() -> datetime:
    """Current naive MYT time. Tests monkeypatch this (controlled clock)."""
    return now_myt()


def _hhmm(value: datetime | None) -> str | None:
    return value.strftime("%H:%M") if value else None


def _started(sess: AttendanceSession) -> datetime:
    return sess.starts_at or sess.opened_at or datetime.min


async def _today_sessions(db: AsyncSession, occ_ids: list[int], today: date) -> dict[int, AttendanceSession]:
    """Per class, today's session: the open one if any, else the latest one that started."""
    if not occ_ids:
        return {}
    day_start = datetime.combine(today, time.min)
    rows = (await db.scalars(select(AttendanceSession).where(
        AttendanceSession.occurrence_id.in_(occ_ids),
        AttendanceSession.status.in_(DAY_SESSION_STATUSES),
        or_(AttendanceSession.class_date == today,
            and_(AttendanceSession.class_date.is_(None),
                 AttendanceSession.opened_at >= day_start,
                 AttendanceSession.opened_at < day_start + timedelta(days=1))),
    ))).all()
    best: dict[int, AttendanceSession] = {}
    for sess in rows:
        cur = best.get(sess.occurrence_id)
        key = (sess.status == "open", _started(sess), sess.id)
        if cur is None or key > (cur.status == "open", _started(cur), cur.id):
            best[sess.occurrence_id] = sess
    return best


def _today_classes(occurrences: list[ClassOccurrence], sessions: dict[int, AttendanceSession],
                   today: date) -> list[dict]:
    """Classes with a weekly slot today or a session today, earliest first."""
    out = []
    for occ in occurrences:
        sess = sessions.get(occ.id)
        slot = scheduled_times(occ, today)
        if sess is None and slot is None:
            continue
        start = sess.starts_at if sess and sess.starts_at else (slot[0] if slot else None)
        end = sess.ends_at if sess and sess.ends_at else (slot[1] if slot else None)
        out.append({
            "occurrence_id": occ.id, "course_id": occ.course_id, "course_code": occ.course.code,
            "course_name": occ.course.name, "class_type": occ.type, "class_label": occ.label,
            "room": occ.room, "start_time": _hhmm(start), "end_time": _hhmm(end),
            "session_id": sess.id if sess else None, "session_status": sess.status if sess else None,
        })
    out.sort(key=lambda c: (c["start_time"] is None, c["start_time"] or "", c["course_code"],
                            c["occurrence_id"]))
    return out


def _parse(value) -> datetime | None:
    try:
        return datetime.fromisoformat(value).astimezone(MYT).replace(tzinfo=None)
    except (TypeError, ValueError):
        return None


SMARTCLASS_ANNOUNCEMENT_DAYS = 30   # lecturer announcements from SmartClass shown before the snapshot has them


async def _unread_moodle_notes(db: AsyncSession, user_id: int) -> dict[str, int]:
    """subject_key -> notification id of the user's unread SPeCTRUM and lecturer-announcement notifications."""
    rows = (await db.execute(select(Notification.subject_key, Notification.id).where(
        Notification.user_id == user_id, Notification.read_at.is_(None),
        Notification.event.in_(("moodle.announcement", "moodle.deadline_added", "announcement.posted"))))).all()
    return {key: nid for key, nid in rows}


async def _smartclass_announcements(db: AsyncSession, course_ids: list[int]) -> list[dict]:
    """Lecturer announcements posted to Moodle from SmartClass (FR-217), as snapshot-like items, so the
    dashboard shows them at once instead of after the next SPeCTRUM refresh."""
    since = clock() - timedelta(days=SMARTCLASS_ANNOUNCEMENT_DAYS)
    rows = await announcement_store.recent_for_student_courses(db, course_ids, since)
    courses = {c.id: c for c in (await db.scalars(select(Course).where(
        Course.id.in_({r.course_id for r in rows})))).all()} if rows else {}
    return [{
        "course_id": r.course_id, "course_code": courses[r.course_id].code, "course_name": courses[r.course_id].name,
        "id": r.moodle_discussion_id if r.moodle_discussion_id else f"sc{r.id}", "title": r.title,
        "date": r.created_at.replace(tzinfo=MYT).isoformat(), "link": announcement_store.moodle_link(r.moodle_discussion_id),
        "subject": f"announcement:{r.id}",
    } for r in rows]


async def moodle_view(db: AsyncSession, user_id: int, snap: dict | None, course_ids: list[int] = ()) -> dict:
    """The snapshot as the dashboard shows it: the newest `DASHBOARD_ANNOUNCEMENTS` announcements of any course
    (the snapshot's, plus lecturer announcements made in SmartClass that it doesn't have yet) and the soonest
    `DASHBOARD_DEADLINES` deadlines still ahead. An item is `new` (with the `notification_id` to mark read)
    while its notification is unread."""
    ours = await _smartclass_announcements(db, list(course_ids))
    if snap is None and not ours:
        return {"announcements": [], "deadlines": [], "refreshed_at": None}
    snap = snap or {"announcements": [], "deadlines": [], "refreshed_at": None}
    now = clock()
    unread = await _unread_moodle_notes(db, user_id)

    def mark(item: dict, subject: str) -> dict:
        nid = unread.get(item.pop("subject", None) or f"{subject}:{item.get('id')}")
        return {**item, "new": nid is not None, "notification_id": nid}

    in_snapshot = {a.get("id") for a in snap["announcements"]}
    ours_by_id = {a["id"]: a for a in ours}
    # a SmartClass post the snapshot already has keeps its own notification for the New badge
    merged = [{**a, "subject": ours_by_id[a.get("id")]["subject"]} if a.get("id") in ours_by_id else {**a}
              for a in snap["announcements"]] + [a for a in ours if a["id"] not in in_snapshot]
    merged.sort(key=lambda a: _parse(a.get("date")) or datetime.min, reverse=True)
    announcements = [mark(a, "moodle_announcement") for a in merged[:max(0, settings.DASHBOARD_ANNOUNCEMENTS)]]
    upcoming = [d for d in snap["deadlines"] if (_parse(d.get("date")) or now) >= now]
    deadlines = [mark({**d}, "moodle_deadline") for d in upcoming[:max(0, settings.DASHBOARD_DEADLINES)]]
    return {"announcements": announcements, "deadlines": deadlines, "refreshed_at": snap["refreshed_at"]}


async def _notifications(db: AsyncSession, user_id: int) -> dict:
    """Unread urgent/important notifications of the last `DASHBOARD_ATTENTION_DAYS`, newest first
    (urgent first at the same time); older ones stay in the feed. `unread_count` counts every
    unread notification, general included."""
    cutoff = clock() - timedelta(days=settings.DASHBOARD_ATTENTION_DAYS)
    recent = [n for n in await feed.pinned(db, user_id) if n.created_at >= cutoff]
    recent.sort(key=lambda n: (n.created_at, n.priority == "urgent", n.id), reverse=True)
    return {
        "priority_notifications": [feed.out(n) for n in recent],
        "unread_count": await feed.unread_count(db, user_id),
    }


async def _live_activity(db: AsyncSession, student_id: int, classes: list[dict]) -> list[dict] | None:
    """For today's classes whose interaction is open: the open poll and the open quick question,
    and whether this student has already voted / answered. None when there is nothing."""
    session_ids = [c["session_id"] for c in classes if c["session_status"] == "open" and c["session_id"]]
    if not session_ids:
        return None
    out = []
    for c in classes:
        sid = c["session_id"]
        if sid not in session_ids:
            continue
        sess = await db.get(AttendanceSession, sid)
        row = await db.scalar(select(InteractionSession).where(InteractionSession.attendance_session_id == sid))
        if sess is None or interaction_sessions.effective(sess, row)[0] != "open":
            continue
        poll = await db.scalar(select(Poll).where(Poll.attendance_session_id == sid, Poll.status == "open")
                               .order_by(Poll.started_at.desc().nulls_last(), Poll.id.desc()).limit(1))
        quick = await db.scalar(select(QuickQuestion).where(QuickQuestion.attendance_session_id == sid,
                                                            QuickQuestion.status == "open")
                                .order_by(QuickQuestion.created_at.desc(), QuickQuestion.id.desc()).limit(1))
        if poll is None and quick is None:
            continue
        voted = poll is not None and await db.scalar(select(exists().where(
            PollVote.poll_id == poll.id, PollVote.student_id == student_id)))
        answered = quick is not None and await db.scalar(select(exists().where(
            QuickAnswer.quick_question_id == quick.id, QuickAnswer.student_id == student_id)))
        out.append({
            "session_id": sid, "course_code": c["course_code"],
            "poll": None if poll is None else {"id": poll.id, "question": poll.question, "voted": bool(voted)},
            "quick_question": None if quick is None else {
                "id": quick.id, "prompt": quick.prompt, "answered": bool(answered)},
        })
    return out or None


# ── student (FR-201) ───────────────────────────────────────────────────────────

async def student_dashboard(db: AsyncSession, user: User) -> dict:
    today = clock().date()
    student = await db.scalar(select(Student).where(Student.user_id == user.id))
    classes: list[dict] = []
    rates: list[dict] = []
    live = None
    if student is not None:
        occurrences = list((await db.scalars(
            select(ClassOccurrence).options(selectinload(ClassOccurrence.course))
            .join(Enrollment, Enrollment.occurrence_id == ClassOccurrence.id)
            .where(Enrollment.student_id == student.id)
        )).all())
        sessions = await _today_sessions(db, [o.id for o in occurrences], today)
        classes = _today_classes(occurrences, sessions, today)
        if any(c["session_id"] for c in classes):
            history = await student_course_history(db, student.id)
            status_of = {s["session_id"]: s["status"] for course in history for s in course["sessions"]}
        else:
            status_of = {}
        for c in classes:
            # needs_confirmation sessions aren't in the history: no status until the lecturer confirms
            c["attendance_status"] = status_of.get(c["session_id"]) if c["session_id"] else None
        live = await _live_activity(db, student.id, classes)
        rates = [{
            "course_id": r.course_id, "course_code": r.course_code, "course_name": r.course_name,
            "present": r.present, "late": r.late, "excused": r.excused, "absent": r.absent,
            "closed_sessions": r.closed_sessions, "rate": r.rate,
        } for r in await attendance_read.student_rates(db, student.id)]

    course_ids = sorted({o.course_id for o in occurrences}) if student is not None else []
    moodle = await moodle_view(db, user.id, await get_snapshot(db, user.id), course_ids)
    return {
        "date": today, "today_classes": classes, "attendance_rates": rates, "moodle": moodle,
        **await _notifications(db, user.id), "live_activity": live,
    }


# ── lecturer (FR-202) ──────────────────────────────────────────────────────────

async def _overview_session(db: AsyncSession, occ_ids: list[int]) -> AttendanceSession | None:
    """The current open session of the lecturer's classes (latest opened), else the latest closed one."""
    if not occ_ids:
        return None
    started = func.coalesce(AttendanceSession.starts_at, AttendanceSession.opened_at)
    for st in ("open", "closed"):
        sess = await db.scalar(
            select(AttendanceSession)
            .where(AttendanceSession.occurrence_id.in_(occ_ids), AttendanceSession.status == st)
            .order_by(started.desc().nulls_last(), AttendanceSession.id.desc())
            .limit(1)
        )
        if sess is not None:
            return sess
    return None


async def _overview(db: AsyncSession, sess: AttendanceSession, occ: ClassOccurrence) -> dict:
    d = session_date(sess)
    if sess.status == "open":
        c = await session_service.get_session_counts(sess.id, db)
        present, late, excused, not_recorded = c["present"], c["late"], c["excused"], c["not_recorded"]
        absent = max(0, c["absent"] - not_recorded)        # marked absent; the rest are "not yet"
        enrolled = present + late + excused + c["absent"]
        rate = None
    else:
        records = await attendance_read.course_records(db, occ.course_id, d, d)
        rows = [r for r in records if r.session_id == sess.id]
        counts = StatusCounts()
        for r in rows:
            counts.add(r.status)
        present, late, excused, absent = counts.present, counts.late, counts.excused, counts.absent
        not_recorded = 0
        enrolled = len(rows)
        rate = counts.rate
    return {
        "session_id": sess.id, "occurrence_id": occ.id, "course_id": occ.course_id,
        "course_code": occ.course.code, "course_name": occ.course.name, "class_type": occ.type,
        "class_label": occ.label, "session_status": sess.status, "date": d,
        "starts_at": sess.starts_at or sess.opened_at, "enrolled": enrolled, "present": present,
        "late": late, "excused": excused, "absent": absent, "not_recorded": not_recorded, "rate": rate,
    }


async def lecturer_dashboard(db: AsyncSession, user: User) -> dict:
    today = clock().date()
    lecturer = await db.scalar(select(Lecturer).where(Lecturer.user_id == user.id))
    classes: list[dict] = []
    overview = None
    if lecturer is not None:
        occurrences = list((await db.scalars(
            select(ClassOccurrence).options(selectinload(ClassOccurrence.course))
            .where(ClassOccurrence.lecturer_id == lecturer.id)
        )).all())
        by_id = {o.id: o for o in occurrences}
        sessions = await _today_sessions(db, list(by_id), today)
        classes = _today_classes(occurrences, sessions, today)
        sess = await _overview_session(db, list(by_id))
        if sess is not None:
            overview = await _overview(db, sess, by_id[sess.occurrence_id])
    return {
        "date": today, "today_classes": classes, "attendance_overview": overview,
        **await _notifications(db, user.id),
        "participation": await lecturer_extras.participation(db, overview),
        "quizzes": await lecturer_extras.quizzes(db, lecturer.id, clock()) if lecturer else None,
        "at_risk_alerts": await lecturer_extras.at_risk(db, lecturer.id) if lecturer else None,
    }
