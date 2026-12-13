"""Moodle announcements and deadlines (FR-203) — S16.

On a successful Moodle login the route calls `refresh_on_login(user_id, profile)` once, after its
own commit. With the user's own transient token (never stored or logged, NFR-05) it reads:

- announcements: discussions of each course's news forum (`mod_forum_get_forums_by_courses`,
  `mod_forum_get_forum_discussions`);
- deadlines: course events from now to `MOODLE_SNAPSHOT_DEADLINE_DAYS` ahead, which include
  assignment due dates (`core_calendar_get_calendar_events`).

The result replaces the user's row in `m2_moodle_snapshot` all at once. Any Moodle failure,
warning, timeout or DB error keeps the previous snapshot and never fails the login. Manual and
scheduled course syncs never call this. Read side: `get_snapshot` (S18 dashboard).

Between logins, `snapshot_refresh_loop` refreshes every active student's snapshot every
`MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS` with the service token: one read for all their
SmartClass courses, then each student keeps only their own courses. Because the service account
sees more than a student, posts not yet (or no longer) on display and user events are left out,
and a group-only post or event is kept only if the student's own (login) snapshot already had it.
An activity's deadline follows the activity on the course page (`core_course_get_contents`):
hidden (or in a hidden section, or gone) drops it; an access restriction keeps it only if the
student's login snapshot had it. Items of a course whose Moodle id can't be found this run are
kept from the previous snapshot. A failed read keeps every snapshot as it was.

For a student, announcements and deadlines that were not in the previous snapshot become general
notifications (`moodle.announcement`, `moodle.deadline_added`), except forum posts made from SmartClass
(FR-217), whose class was already notified. The first snapshot only sets the
baseline, so a first sign-in doesn't flood the feed.
"""
from __future__ import annotations

import asyncio
import html
import logging
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.core.timezone import MYT
from app.models.announcement import Announcement
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.moodle_snapshot import MoodleSnapshot
from app.models.user import Student, User
from app.services import notify
from app.services.kb.moodle_client import MoodleClient

log = logging.getLogger(__name__)

_PER_FORUM = 10          # newest discussions read per news forum
_PER_FORUM_SERVICE = 30  # service-token reads also see group-only and hidden posts, so read more
_TITLE_MAX = 255
_TAG = re.compile(r"<[^>]*>")


class SnapshotIncomplete(Exception):
    """Moodle answered, but not with everything (warnings or an unexpected shape)."""


def clock() -> datetime:
    """Current aware UTC time. Tests monkeypatch this (controlled clock)."""
    return datetime.now(timezone.utc)


def _text(value, fallback: str) -> str:
    text = html.unescape(_TAG.sub("", str(value or ""))).strip()
    text = " ".join(text.split())
    return (text or fallback)[:_TITLE_MAX]


def _iso(epoch) -> str | None:
    try:
        seconds = int(epoch)
    except (TypeError, ValueError):
        return None
    if seconds <= 0:
        return None
    return datetime.fromtimestamp(seconds, MYT).isoformat()


def _link_base() -> str:
    return (settings.MOODLE_PUBLIC_URL or settings.MOODLE_URL).rstrip("/")


def _check(body, key: str) -> list:
    if not isinstance(body, dict) or not isinstance(body.get(key), list):
        raise SnapshotIncomplete(f"no {key} list")
    if body.get("warnings"):
        raise SnapshotIncomplete(f"{key}: {len(body['warnings'])} warning(s)")
    return body[key]


def _on_display(discussion: dict, now_ts: int) -> bool:
    start, end = int(discussion.get("timestart") or 0), int(discussion.get("timeend") or 0)
    return start <= now_ts and (end == 0 or end > now_ts)


def cap(data: dict) -> dict:
    limit = max(0, settings.MOODLE_SNAPSHOT_MAX_ITEMS)
    return {"announcements": data["announcements"][:limit], "deadlines": data["deadlines"][:limit]}


async def fetch(client: MoodleClient, courses: list, *, service_view: bool = False,
                limit: bool = True) -> dict:
    """Announcements (newest first) and upcoming deadlines (soonest first) for `courses`
    (moodle_sync.MoodleCourse items: id, shortname, fullname). Raises on any incomplete answer.
    `service_view` (service token reads) drops posts not on display and user events, marks
    group-only posts and events with `group_only` and gives activity events their `module`
    ([modname, instance]); `limit=False` returns the lists uncapped."""
    by_id = {int(c.id): c for c in courses}
    if not by_id:
        return {"announcements": [], "deadlines": []}
    ids = sorted(by_id)
    base = _link_base()

    def course_fields(course_id: int) -> dict:
        c = by_id[course_id]
        return {"course_id": course_id, "course_code": c.shortname, "course_name": c.fullname}

    announcements: list[dict] = []
    forums = await client.call("mod_forum_get_forums_by_courses",
                               **{f"courseids[{i}]": cid for i, cid in enumerate(ids)})
    if not isinstance(forums, list):
        raise SnapshotIncomplete("no forum list")
    for forum in forums:
        course_id = forum.get("course")
        if forum.get("type") != "news" or course_id not in by_id:
            continue
        body = await client.call("mod_forum_get_forum_discussions", forumid=int(forum["id"]),
                                 page=0, perpage=_PER_FORUM_SERVICE if service_view else _PER_FORUM)
        for item in _check(body, "discussions"):
            if service_view and not _on_display(item, int(clock().timestamp())):
                continue
            discussion = int(item["discussion"])
            announcements.append({
                **course_fields(course_id),
                "id": discussion,
                "title": _text(item.get("name") or item.get("subject"), "Announcement"),
                "date": _iso(item.get("created") or item.get("timemodified")),
                "link": f"{base}/mod/forum/discuss.php?d={discussion}",
                **({"group_only": item.get("groupid") not in (None, -1, 0)} if service_view else {}),
            })

    now = clock()
    start = int(now.timestamp())
    end = int((now + timedelta(days=settings.MOODLE_SNAPSHOT_DEADLINE_DAYS)).timestamp())
    body = await client.call("core_calendar_get_calendar_events", **{
        **{f"events[courseids][{i}]": cid for i, cid in enumerate(ids)},
        "options[userevents]": 0, "options[siteevents]": 0,
        "options[timestart]": start, "options[timeend]": end,
    })
    deadlines: list[dict] = []
    for item in _check(body, "events"):
        course_id = item.get("courseid")
        timestart = int(item.get("timestart") or 0)
        if course_id not in by_id or not item.get("visible", 1) or not start <= timestart <= end:
            continue
        if service_view and item.get("eventtype") == "user":
            continue
        deadlines.append({
            **course_fields(course_id),
            "id": int(item["id"]),
            "title": _text(item.get("name"), "Deadline"),
            "type": item.get("modulename") or item.get("eventtype") or None,
            "date": _iso(timestart),
            "link": f"{base}/calendar/view.php?view=day&course={course_id}&time={timestart}",
            **({"group_only": item.get("eventtype") == "group" or bool(item.get("groupid")),
                "module": [item["modulename"], int(item["instance"])]
                if item.get("modulename") and item.get("instance") else None}
               if service_view else {}),
        })

    announcements.sort(key=lambda a: (a["date"] or "", a["id"]), reverse=True)
    deadlines.sort(key=lambda d: (d["date"] or "", d["id"]))
    data = {"announcements": announcements, "deadlines": deadlines}
    return cap(data) if limit else data


async def _save(user_id: int, data) -> tuple[dict | None, dict]:
    """Replace the user's snapshot with `data`, or with `data(previous)` when it is a function.
    Returns (previous lists or None, saved lists)."""
    refreshed_at = clock().astimezone(MYT).replace(tzinfo=None)
    async with AsyncSessionLocal() as db:
        prev = (await db.execute(select(MoodleSnapshot).where(MoodleSnapshot.user_id == user_id)
                                 .with_for_update())).scalar_one_or_none()
        previous = None if prev is None else {
            "announcements": list(prev.announcements or []), "deadlines": list(prev.deadlines or [])}
        new = data(previous) if callable(data) else data
        stmt = insert(MoodleSnapshot).values(user_id=user_id, announcements=new["announcements"],
                                             deadlines=new["deadlines"], refreshed_at=refreshed_at)
        stmt = stmt.on_conflict_do_update(
            index_elements=[MoodleSnapshot.user_id],
            set_={"announcements": stmt.excluded.announcements, "deadlines": stmt.excluded.deadlines,
                  "refreshed_at": stmt.excluded.refreshed_at},
        )
        await db.execute(stmt)
        await db.commit()
    return previous, new


async def _refresh(user_id: int, token: str, courses: list) -> tuple[dict | None, dict]:
    async with MoodleClient(token=token, timeout=settings.MOODLE_SNAPSHOT_TIMEOUT_SECONDS) as client:
        data = await fetch(client, courses)
    previous, _ = await _save(user_id, data)
    return previous, data


def _due_text(iso: str | None) -> str:
    try:
        when = datetime.fromisoformat(iso).astimezone(MYT)
    except (TypeError, ValueError):
        return "soon"
    return f"on {when.day} {when.strftime('%b')}, {when.strftime('%H:%M')}"


async def _smartclass_courses(items: list[dict]) -> dict[int, int]:
    """Moodle course id -> SmartClass course id, by stored Moodle id or by code == shortname."""
    moodle_ids = {i["course_id"] for i in items}
    codes = {i["course_code"]: i["course_id"] for i in items if i.get("course_code")}
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(select(Course.id, Course.code, Course.moodle_course_id).where(
            or_(Course.moodle_course_id.in_(moodle_ids), Course.code.in_(codes))))).all()
    out: dict[int, int] = {}
    for course_id, code, moodle_id in rows:
        if moodle_id in moodle_ids:
            out[moodle_id] = course_id
        elif code in codes:
            out.setdefault(codes[code], course_id)
    return out


async def notify_new_items(user_id: int, previous: dict | None, data: dict) -> int:
    """Emit one notification per announcement/deadline not in `previous`; returns how many."""
    if previous is None:
        return 0
    seen_a = {a.get("id") for a in previous["announcements"]}
    seen_d = {d.get("id") for d in previous["deadlines"]}
    new_a = [a for a in data["announcements"] if a["id"] not in seen_a]
    new_d = [d for d in data["deadlines"] if d["id"] not in seen_d]
    if new_a:
        # a lecturer's SmartClass announcement already notified its class (announcement.posted)
        async with AsyncSessionLocal() as db:
            posted = set((await db.execute(select(Announcement.moodle_discussion_id).where(
                Announcement.moodle_discussion_id.in_([a["id"] for a in new_a])))).scalars())
        new_a = [a for a in new_a if a["id"] not in posted]
    if not new_a and not new_d:
        return 0
    course_of = await _smartclass_courses(new_a + new_d)
    for a in new_a:
        await notify.emit("moodle.announcement", [user_id], {
            "announcement_id": a["id"], "item_title": a["title"], "course_code": a["course_code"],
            "course_id": course_of.get(a["course_id"])})
    for d in new_d:
        await notify.emit("moodle.deadline_added", [user_id], {
            "moodle_event_id": d["id"], "item_title": d["title"], "course_code": d["course_code"],
            "due": _due_text(d.get("date")), "course_id": course_of.get(d["course_id"])})
    return len(new_a) + len(new_d)


async def refresh_on_login(user_id: int, profile) -> bool:
    """Refresh the user's snapshot with `profile.moodle_token`, then drop the token from the
    profile. Never raises; returns whether a new snapshot was saved."""
    token = getattr(profile, "moodle_token", None)
    try:
        profile.moodle_token = None
    except AttributeError:
        pass
    if not token:
        # MoodleClient would fall back to the service token, which can see every course
        return False
    courses = list(getattr(profile, "courses", None) or [])
    try:
        previous, data = await asyncio.wait_for(_refresh(user_id, token, courses),
                                                timeout=settings.MOODLE_SNAPSHOT_TIMEOUT_SECONDS)
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001 - login must never fail because of the snapshot
        # Only the class name: messages or URLs could echo request data
        log.warning("Moodle snapshot not refreshed for user %s (%s); previous snapshot kept",
                    user_id, exc.__class__.__name__)
        return False
    if not getattr(profile, "teaches", False):
        try:
            await notify_new_items(user_id, previous, data)
        except Exception as exc:  # noqa: BLE001 - notifications never fail the login
            log.warning("Moodle snapshot notifications failed for user %s (%s)",
                        user_id, exc.__class__.__name__)
    return True


# ── scheduled refresh (service token) ─────────────────────────────────────────

_REQUEST_TIMEOUT = 30.0   # one Moodle call; the whole run is bounded by MOODLE_SNAPSHOT_REFRESH_TIMEOUT_SECONDS


@dataclass(frozen=True)
class _MoodleCourse:
    id: int
    shortname: str
    fullname: str


async def _students_courses() -> dict[int, list[tuple[int, str, str, int | None]]]:
    """Active students (users.id) -> their SmartClass courses (id, code, name, moodle id)."""
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(
            select(User.id, Course.id, Course.code, Course.name, Course.moodle_course_id).distinct()
            .join(Student, Student.user_id == User.id)
            .join(Enrollment, Enrollment.student_id == Student.id)
            .join(ClassOccurrence, ClassOccurrence.id == Enrollment.occurrence_id)
            .join(Course, Course.id == ClassOccurrence.course_id)
            .where(User.status == "active", User.role == "student")
        )).all()
    out: dict[int, list] = {}
    for user_id, *course in rows:
        out.setdefault(user_id, []).append(tuple(course))
    return out


_SERVICE_KEYS = ("group_only", "module")


async def _activity_access(client: MoodleClient, moodle_ids: list[int]) -> dict[int, dict[tuple, str]]:
    """Per Moodle course: (modname, instance) -> "open" or "restricted", for activities students
    can reach (visible, in a visible section). Activities missing here are hidden from students."""
    out: dict[int, dict[tuple, str]] = {}
    for moodle_id in moodle_ids:
        sections = await client.call("core_course_get_contents", courseid=moodle_id)
        if not isinstance(sections, list):
            raise SnapshotIncomplete("no course contents")
        access: dict[tuple, str] = {}
        for section in sections:
            if not isinstance(section, dict) or not section.get("visible", 1):
                continue
            restricted_section = bool(section.get("availability"))
            for m in section.get("modules") or []:
                if not isinstance(m, dict) or not m.get("visible", 1) or not m.get("instance"):
                    continue
                restricted = restricted_section or bool(m.get("availability"))
                access[(m.get("modname"), int(m["instance"]))] = "restricted" if restricted else "open"
        out[moodle_id] = access
    return out


def _apply_access(deadlines: list[dict], access: dict[int, dict[tuple, str]]) -> list[dict]:
    """Drop deadlines of hidden activities; mark restricted ones like group-only items."""
    out = []
    for d in deadlines:
        module = d.get("module")
        if module is None:
            out.append(d)
            continue
        state = access.get(d["course_id"], {}).get((module[0], module[1]))
        if state == "open":
            out.append(d)
        elif state == "restricted":
            out.append({**d, "group_only": True})
    return out


def _for_student(data: dict, moodle_ids: set[int], unresolved_codes: set[str], previous: dict | None) -> dict:
    """The student's lists: their courses' items (group-only ones only if they already had them),
    plus their previous items of courses not found in Moodle this run."""
    out = {}
    for key in ("announcements", "deadlines"):
        prev = (previous or {}).get(key, [])
        had = {i.get("id") for i in prev}
        items = [{k: v for k, v in i.items() if k not in _SERVICE_KEYS} for i in data[key]
                 if i["course_id"] in moodle_ids and (not i.get("group_only") or i["id"] in had)]
        items += [i for i in prev if i.get("course_code") in unresolved_codes]
        out[key] = items
    out["announcements"].sort(key=lambda a: (a.get("date") or "", a.get("id") or 0), reverse=True)
    out["deadlines"].sort(key=lambda d: (d.get("date") or "", d.get("id") or 0))
    return cap(out)


async def refresh_all() -> int:
    """Refresh every active student's snapshot with the service token and notify new items.
    Returns how many snapshots were saved. Raises when Moodle can't be read (nothing saved)."""
    students = await _students_courses()
    if not students:
        return 0
    courses = {c[0]: c for cs in students.values() for c in cs}
    async with MoodleClient(timeout=_REQUEST_TIMEOUT) as client:
        moodle_of: dict[int, int] = {}
        for course_id, code, _name, moodle_id in courses.values():
            moodle_id = moodle_id or await client.get_course_id(code)
            if moodle_id:
                moodle_of[course_id] = int(moodle_id)
        targets = [_MoodleCourse(moodle_of[cid], courses[cid][1], courses[cid][2]) for cid in moodle_of]
        data = await fetch(client, targets, service_view=True, limit=False)
        access = await _activity_access(client, sorted({d["course_id"] for d in data["deadlines"]
                                                       if d.get("module")}))
    data["deadlines"] = _apply_access(data["deadlines"], access)
    saved = 0
    for user_id, cs in students.items():
        mine = {moodle_of[c[0]] for c in cs if c[0] in moodle_of}
        if not mine:
            continue
        unresolved = {c[1] for c in cs if c[0] not in moodle_of}
        try:
            previous, own = await _save(
                user_id, lambda prev, mine=mine, unresolved=unresolved: _for_student(data, mine, unresolved, prev))
            saved += 1
            await notify_new_items(user_id, previous, own)
        except Exception as exc:  # noqa: BLE001 - one student's failure never stops the others
            log.warning("scheduled Moodle snapshot failed for user %s (%s)", user_id, exc.__class__.__name__)
    return saved


async def snapshot_refresh_loop() -> None:
    """Background task started in main.py: refresh every interval; the first run waits one interval."""
    if settings.MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS <= 0 or not settings.MOODLE_TOKEN:
        return
    while True:
        await _sleep(settings.MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS)
        try:
            saved = await asyncio.wait_for(refresh_all(), timeout=settings.MOODLE_SNAPSHOT_REFRESH_TIMEOUT_SECONDS)
            log.info("scheduled Moodle snapshot: %d students refreshed", saved)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - the job must keep running
            log.warning("scheduled Moodle snapshot failed (%s); snapshots kept", exc.__class__.__name__)


_sleep = asyncio.sleep   # the wait between runs, replaceable on its own


async def get_snapshot(db: AsyncSession, user_id: int) -> dict | None:
    """The user's saved snapshot, or None before their first successful refresh."""
    row = (await db.execute(select(MoodleSnapshot).where(MoodleSnapshot.user_id == user_id))).scalar_one_or_none()
    if row is None:
        return None
    return {"announcements": list(row.announcements or []), "deadlines": list(row.deadlines or []),
            "refreshed_at": row.refreshed_at}
