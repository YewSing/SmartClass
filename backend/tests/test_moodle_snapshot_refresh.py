"""Scheduled refresh of the students' Moodle snapshots with the service token (FR-203).

Moodle is mocked with respx; the SmartClass side is the test class (SH101, 4 students) plus
the outsider enrolled in SH202.
"""
from datetime import datetime, timezone
from urllib.parse import parse_qs

import httpx
import pytest
import respx
from sqlalchemy import select

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.class_ import Enrollment
from app.models.moodle_snapshot import MoodleSnapshot
from app.models.notification import Notification
from app.services.dashboard import moodle_snapshot
from tests.class_helpers import build_test_class

pytestmark = pytest.mark.db

NOW = datetime(2026, 11, 22, 2, 0, tzinfo=timezone.utc)      # 10:00 MYT
NOW_TS = int(NOW.timestamp())
DAY = 86400
MOODLE = "http://moodle.test"
COURSE_IDS = {"SH101": 55, "SH202": 66}


def _post(did, name, created, **extra):
    return {"discussion": did, "id": did + 1000, "name": name, "created": created, **extra}


POSTS = {
    501: [_post(1, "SH101 welcome", NOW_TS - DAY),
          _post(2, "Group B only", NOW_TS - 10, groupid=7),
          _post(3, "Shown next week", NOW_TS - 20, timestart=NOW_TS + 7 * DAY),
          _post(4, "No longer shown", NOW_TS - 30, timeend=NOW_TS - 60),
          _post(6, "Shown from now", NOW_TS - 40, timestart=NOW_TS)],
    601: [_post(9, "SH202 news", NOW_TS - 2 * DAY)],
}
EVENTS = [
    {"id": 71, "name": "SH101 report", "courseid": 55, "timestart": NOW_TS + DAY, "eventtype": "due",
     "modulename": "assign", "visible": 1},
    {"id": 72, "name": "Group B lab", "courseid": 55, "timestart": NOW_TS + DAY, "eventtype": "group",
     "groupid": 7, "visible": 1},
    {"id": 73, "name": "Lecturer's own note", "courseid": 55, "timestart": NOW_TS + DAY, "eventtype": "user",
     "visible": 1},
    {"id": 74, "name": "Group A tutorial", "courseid": 55, "timestart": NOW_TS + DAY, "eventtype": "course",
     "groupid": 3, "visible": 1},
    {"id": 81, "name": "SH202 quiz", "courseid": 66, "timestart": NOW_TS + 2 * DAY, "eventtype": "course",
     "visible": 1},
]


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(moodle_snapshot, "clock", lambda: NOW)
    monkeypatch.setattr(settings, "MOODLE_URL", MOODLE)
    monkeypatch.setattr(settings, "MOODLE_PUBLIC_URL", "")
    monkeypatch.setattr(settings, "MOODLE_TOKEN", "service-token")


def mock_moodle(posts=None, events=None, fail=False, contents=None):
    posts = POSTS if posts is None else posts
    events = EVENTS if events is None else events
    contents = contents or {}

    def ws(request):
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        assert form["wstoken"] == "service-token"
        fn = form["wsfunction"]
        if fail and fn != "core_course_get_courses_by_field":
            return httpx.Response(500)
        if fn == "core_course_get_courses_by_field":
            cid = COURSE_IDS.get(form["value"])
            return httpx.Response(200, json={"courses": [{"id": cid}] if cid else []})
        if fn == "mod_forum_get_forums_by_courses":
            return httpx.Response(200, json=[{"id": 501, "course": 55, "type": "news"},
                                             {"id": 601, "course": 66, "type": "news"}])
        if fn == "mod_forum_get_forum_discussions":
            return httpx.Response(200, json={"discussions": posts.get(int(form["forumid"]), []), "warnings": []})
        if fn == "core_calendar_get_calendar_events":
            return httpx.Response(200, json={"events": events, "warnings": []})
        if fn == "core_course_get_contents":
            return httpx.Response(200, json=contents.get(int(form["courseid"]), []))
        raise AssertionError(fn)

    respx.post(f"{MOODLE}/webservice/rest/server.php").mock(side_effect=ws)


@pytest.fixture
async def classes():
    c = await build_test_class(open_session=False)
    async with AsyncSessionLocal() as db:
        db.add(Enrollment(student_id=c.outsider_student_id, occurrence_id=c.other_occurrence_id))
        await db.commit()
    return c


async def snapshot(user_id):
    async with AsyncSessionLocal() as db:
        return await db.get(MoodleSnapshot, user_id)


async def notifications(user_id):
    async with AsyncSessionLocal() as db:
        return (await db.execute(select(Notification).where(Notification.user_id == user_id)
                                 .order_by(Notification.id))).scalars().all()


@respx.mock
async def test_each_student_gets_only_their_courses_and_what_everyone_sees(classes):
    c = classes
    mock_moodle()
    assert await moodle_snapshot.refresh_all() == 5

    mine = await snapshot(c.student_user_ids[0])
    assert [a["title"] for a in mine.announcements] == ["Shown from now", "SH101 welcome"]
    assert all("group_only" not in a for a in mine.announcements + mine.deadlines)
    assert [d["title"] for d in mine.deadlines] == ["SH101 report"]
    assert mine.announcements[0]["course_code"] == "SH101"
    assert mine.refreshed_at == datetime(2026, 11, 22, 10, 0)
    other = await snapshot(c.outsider_user_id)
    assert [a["title"] for a in other.announcements] == ["SH202 news"]
    assert [d["title"] for d in other.deadlines] == ["SH202 quiz"]
    # lecturers have no snapshot from the job
    assert await snapshot(c.lecturer_user_id) is None
    # the first snapshot is the baseline
    assert await notifications(c.student_user_ids[0]) == []


@respx.mock
async def test_new_items_on_a_later_run_notify_the_students_of_that_course(classes):
    c = classes
    mock_moodle()
    await moodle_snapshot.refresh_all()
    respx.reset()
    posts = {**POSTS, 501: [_post(5, "Test 2 moved", NOW_TS), *POSTS[501]]}
    mock_moodle(posts=posts)
    await moodle_snapshot.refresh_all()

    for uid in c.student_user_ids:
        [n] = await notifications(uid)
        assert (n.event, n.title, n.message, n.link) == (
            "moodle.announcement", "New announcement: SH101", "Test 2 moved", f"/courses/{c.course_id}")
    assert await notifications(c.outsider_user_id) == []

    respx.reset()
    mock_moodle(posts=posts)
    await moodle_snapshot.refresh_all()
    assert len(await notifications(c.student_user_ids[0])) == 1


@respx.mock
async def test_moodle_failure_keeps_every_snapshot(classes):
    c = classes
    mock_moodle()
    await moodle_snapshot.refresh_all()
    before = (await snapshot(c.student_user_ids[0])).announcements
    respx.reset()
    mock_moodle(fail=True)
    with pytest.raises(httpx.HTTPError):
        await moodle_snapshot.refresh_all()
    assert (await snapshot(c.student_user_ids[0])).announcements == before


@respx.mock
async def test_lists_are_capped_per_student(classes, monkeypatch):
    c = classes
    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_MAX_ITEMS", 2)
    many = {501: [_post(100 + i, f"Post {i}", NOW_TS - i * 60) for i in range(5)],
            601: [_post(200, "SH202 news", NOW_TS - 10)]}
    mock_moodle(posts=many)
    await moodle_snapshot.refresh_all()
    assert [a["id"] for a in (await snapshot(c.student_user_ids[0])).announcements] == [100, 101]
    assert [a["id"] for a in (await snapshot(c.outsider_user_id)).announcements] == [200]


@respx.mock
async def test_courses_not_in_moodle_leave_the_snapshot_alone(classes, monkeypatch):
    c = classes
    async with AsyncSessionLocal() as db:
        db.add(MoodleSnapshot(user_id=c.student_user_ids[0], announcements=[{"id": 1}], deadlines=[],
                              refreshed_at=datetime(2026, 11, 20, 9, 0)))
        await db.commit()
    monkeypatch.setitem(COURSE_IDS, "SH101", None)
    mock_moodle()
    await moodle_snapshot.refresh_all()
    assert (await snapshot(c.student_user_ids[0])).announcements == [{"id": 1}]


async def test_loop_is_off_without_interval_or_token(monkeypatch):
    slept = []

    async def sleep(seconds):
        slept.append(seconds)

    monkeypatch.setattr(moodle_snapshot, "_sleep", sleep)
    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS", 0)
    await moodle_snapshot.snapshot_refresh_loop()
    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS", 60)
    monkeypatch.setattr(settings, "MOODLE_TOKEN", "")
    await moodle_snapshot.snapshot_refresh_loop()
    assert slept == []


async def test_loop_keeps_running_after_a_failure(monkeypatch):
    import asyncio

    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS", 60)
    runs = []

    async def sleep(seconds):
        if len(runs) >= 2:
            raise asyncio.CancelledError

    async def refresh():
        runs.append(1)
        raise RuntimeError("moodle down")

    monkeypatch.setattr(moodle_snapshot, "_sleep", sleep)
    monkeypatch.setattr(moodle_snapshot, "refresh_all", refresh)
    with pytest.raises(asyncio.CancelledError):
        await moodle_snapshot.snapshot_refresh_loop()
    assert len(runs) == 2


async def _seed_snapshot(user_id, announcements, deadlines=()):
    async with AsyncSessionLocal() as db:
        db.add(MoodleSnapshot(user_id=user_id, announcements=list(announcements), deadlines=list(deadlines),
                              refreshed_at=datetime(2026, 11, 21, 9, 0)))
        await db.commit()


@respx.mock
async def test_group_items_stay_for_students_whose_login_snapshot_had_them(classes):
    c = classes
    me, other = c.student_user_ids[0], c.student_user_ids[1]
    group_post = {"course_id": 55, "course_code": "SH101", "course_name": "Test Course", "id": 2,
                  "title": "Group B only", "date": "2026-11-22T09:59:50+08:00", "link": "x"}
    group_event = {"course_id": 55, "course_code": "SH101", "course_name": "Test Course", "id": 72,
                   "title": "Group B lab", "type": "group", "date": "2026-11-23T10:00:00+08:00", "link": "y"}
    await _seed_snapshot(me, [group_post], [group_event])
    await _seed_snapshot(other, [])
    mock_moodle()
    await moodle_snapshot.refresh_all()

    mine = await snapshot(me)
    assert [a["id"] for a in mine.announcements] == [2, 6, 1]
    assert [d["id"] for d in mine.deadlines] == [71, 72]
    theirs = await snapshot(other)
    assert [a["id"] for a in theirs.announcements] == [6, 1]
    assert [d["id"] for d in theirs.deadlines] == [71]
    # only the public items were new to each of them
    assert {n.message for n in await notifications(me)} == {"SH101 welcome", "Shown from now",
                                                            "SH101 report (SH101) is due on 23 Nov, 10:00."}
    assert "Group B only" not in {n.message for n in await notifications(other)}


@respx.mock
async def test_a_course_not_found_this_run_keeps_its_previous_items(classes, monkeypatch):
    c = classes
    me = c.student_user_ids[0]
    async with AsyncSessionLocal() as db:
        db.add(Enrollment(student_id=c.student_ids[0], occurrence_id=c.other_occurrence_id))
        await db.commit()
    old = {"course_id": 66, "course_code": "SH202", "course_name": "Other Course", "id": 9,
           "title": "SH202 news", "date": "2026-11-20T10:00:00+08:00", "link": "z"}
    await _seed_snapshot(me, [old])
    monkeypatch.setitem(COURSE_IDS, "SH202", None)
    mock_moodle()
    await moodle_snapshot.refresh_all()
    assert [a["id"] for a in (await snapshot(me)).announcements] == [6, 1, 9]
    assert "SH202 news" not in {n.message for n in await notifications(me)}


@respx.mock
async def test_one_students_failure_does_not_stop_the_others(classes, monkeypatch):
    c = classes
    mock_moodle()
    real = moodle_snapshot.notify_new_items

    async def flaky(user_id, previous, data):
        if user_id == c.student_user_ids[0]:
            raise RuntimeError("boom")
        return await real(user_id, previous, data)

    monkeypatch.setattr(moodle_snapshot, "notify_new_items", flaky)
    assert await moodle_snapshot.refresh_all() == 5
    assert await snapshot(c.student_user_ids[1]) is not None


async def test_loop_runs_the_refresh_every_interval(monkeypatch):
    import asyncio

    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS", 60)
    slept, runs = [], []

    async def sleep(seconds):
        slept.append(seconds)
        if len(slept) > 2:
            raise asyncio.CancelledError

    async def refresh():
        runs.append(1)
        return 3

    monkeypatch.setattr(moodle_snapshot, "_sleep", sleep)
    monkeypatch.setattr(moodle_snapshot, "refresh_all", refresh)
    with pytest.raises(asyncio.CancelledError):
        await moodle_snapshot.snapshot_refresh_loop()
    assert slept == [60, 60, 60] and len(runs) == 2


async def test_a_run_past_the_timeout_is_cut_off_and_the_loop_goes_on(monkeypatch):
    import asyncio

    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS", 60)
    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_REFRESH_TIMEOUT_SECONDS", 0.05)
    slept = []

    async def sleep(seconds):
        slept.append(seconds)
        if len(slept) > 2:
            raise asyncio.CancelledError

    async def slow():
        await asyncio.sleep(5)

    monkeypatch.setattr(moodle_snapshot, "_sleep", sleep)
    monkeypatch.setattr(moodle_snapshot, "refresh_all", slow)
    with pytest.raises(asyncio.CancelledError):
        await moodle_snapshot.snapshot_refresh_loop()
    assert len(slept) == 3


def _due(eid, name, instance, modulename="assign"):
    return {"id": eid, "name": name, "courseid": 55, "timestart": NOW_TS + DAY, "eventtype": "due",
            "modulename": modulename, "instance": instance, "visible": 1}


ACTIVITY_EVENTS = [_due(91, "Open assignment", 1), _due(92, "Hidden assignment", 2),
                   _due(93, "In a hidden week", 3), _due(94, "Restricted assignment", 4),
                   _due(95, "In a restricted week", 5), _due(96, "Deleted assignment", 6),
                   {"id": 97, "name": "Course talk", "courseid": 55, "timestart": NOW_TS + DAY,
                    "eventtype": "course", "visible": 1}]
ACTIVITY_CONTENTS = {55: [
    {"id": 1, "section": 1, "visible": 1, "modules": [
        {"id": 11, "modname": "assign", "instance": 1, "visible": 1},
        {"id": 12, "modname": "assign", "instance": 2, "visible": 0},
        {"id": 14, "modname": "assign", "instance": 4, "visible": 1,
         "availability": '{"op":"&","c":[{"type":"group","id":3}]}'},
    ]},
    {"id": 2, "section": 2, "visible": 0, "modules": [
        {"id": 13, "modname": "assign", "instance": 3, "visible": 1}]},
    {"id": 3, "section": 3, "visible": 1, "availability": '{"op":"&","c":[]}', "modules": [
        {"id": 15, "modname": "assign", "instance": 5, "visible": 1}]},
]}


@respx.mock
async def test_deadlines_of_activities_students_cannot_see_are_hidden(classes):
    c = classes
    me, other = c.student_user_ids[0], c.student_user_ids[1]
    restricted = {"course_id": 55, "course_code": "SH101", "course_name": "Test Course", "id": 94,
                  "title": "Restricted assignment", "type": "assign", "date": "2026-11-23T10:00:00+08:00",
                  "link": "x"}
    await _seed_snapshot(me, [], [restricted])
    await _seed_snapshot(other, [])
    mock_moodle(events=ACTIVITY_EVENTS, contents=ACTIVITY_CONTENTS)
    await moodle_snapshot.refresh_all()

    # hidden, in a hidden section or gone: nobody sees it; restricted: only who saw it at login
    assert [d["id"] for d in (await snapshot(other)).deadlines] == [91, 97]
    mine = await snapshot(me)
    assert [d["id"] for d in mine.deadlines] == [91, 94, 97]
    assert all("module" not in d and "group_only" not in d for d in mine.deadlines)
    titles = {n.message.split(" (")[0] for n in await notifications(other) if n.event == "moodle.deadline_added"}
    assert titles == {"Open assignment", "Course talk"}


# ── links to the activity, and live changes ──────────────────────────────────

@respx.mock
async def test_deadlines_open_the_activity_page(classes):
    c = classes
    quiz = _due(98, "Quiz 1 opens", 7, modulename="quiz")
    contents = {55: [{"id": 1, "visible": 1, "modules": [
        {"id": 11, "modname": "assign", "instance": 1, "visible": 1},
        {"id": 17, "modname": "quiz", "instance": 7, "visible": 1}]}]}
    mock_moodle(events=[_due(91, "Open assignment", 1), quiz, ACTIVITY_EVENTS[-1]], contents=contents)
    await moodle_snapshot.refresh_all()
    links = {d["id"]: d["link"] for d in (await snapshot(c.student_user_ids[0])).deadlines}
    assert links[91] == f"{MOODLE}/mod/assign/view.php?id=11"
    assert links[98] == f"{MOODLE}/mod/quiz/view.php?id=17"
    assert links[97].startswith(f"{MOODLE}/calendar/view.php?")         # not an activity


class Socket:
    def __init__(self):
        self.sent = []

    async def send_json(self, message):
        self.sent.append(message)


@pytest.fixture
def connect():
    """Opens a notification socket for a user; closed again after the test."""
    opened = []

    def _connect(user_id):
        ws = Socket()
        moodle_snapshot.live.hub.add(user_id, ws)
        opened.append((user_id, ws))
        return ws

    yield _connect
    for user_id, ws in opened:
        moodle_snapshot.live.hub.remove(user_id, ws)


@respx.mock
async def test_open_apps_are_told_about_new_changed_and_removed_items(classes, connect):
    c = classes
    mine, other = connect(c.student_user_ids[0]), connect(c.outsider_user_id)

    def told(ws):
        types = [m["type"] for m in ws.sent]
        ws.sent.clear()
        return types

    contents = {55: [{"id": 1, "visible": 1, "modules": [
        {"id": 11, "modname": "assign", "instance": 1, "visible": 1},
        {"id": 12, "modname": "assign", "instance": 2, "visible": 1}]}]}
    first = _due(91, "Report", 1)
    mock_moodle(events=[first], contents=contents)
    await moodle_snapshot.refresh_all()
    assert told(mine) == ["moodle"]
    told(other)
    await moodle_snapshot.refresh_all()
    assert told(mine) == [] and told(other) == []                       # nothing changed

    mock_moodle(events=[{**first, "timestart": NOW_TS + 2 * DAY}], contents=contents)
    await moodle_snapshot.refresh_all()
    assert told(mine) == ["moodle"] and told(other) == []               # a new due date: no new notification
    assert (await snapshot(c.student_user_ids[0])).deadlines[0]["date"].startswith("2026-11-24")

    mock_moodle(events=[first, _due(92, "New report", 2)], contents=contents)
    await moodle_snapshot.refresh_all()
    assert told(mine) == ["notification", "moodle"]
    mock_moodle(events=[], contents=contents)
    await moodle_snapshot.refresh_all()
    assert told(mine) == ["moodle"] and told(other) == []


@respx.mock
async def test_a_live_refresh_only_touches_the_students_asked_for(classes):
    c = classes
    mock_moodle()
    assert await moodle_snapshot.refresh_all({c.student_user_ids[0], c.lecturer_user_id}) == 1
    assert await snapshot(c.student_user_ids[0]) is not None
    assert await snapshot(c.student_user_ids[1]) is None


async def test_live_loop_refreshes_only_while_someone_is_online(monkeypatch, connect):
    import asyncio

    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS", 60)
    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_LIVE_INTERVAL_SECONDS", 10)
    slept, runs = [], []

    async def sleep(seconds):
        slept.append(seconds)
        if len(slept) == 2:
            connect(7)
        if len(slept) > 3:
            raise asyncio.CancelledError

    async def refresh(only):
        runs.append(only)
        raise RuntimeError("moodle down")           # the loop goes on

    monkeypatch.setattr(moodle_snapshot, "_sleep", sleep)
    monkeypatch.setattr(moodle_snapshot, "refresh_all", refresh)
    with pytest.raises(asyncio.CancelledError):
        await moodle_snapshot.snapshot_live_loop()
    assert slept == [10] * 4 and runs == [{7}, {7}]


@pytest.mark.parametrize("name, value", [("MOODLE_SNAPSHOT_LIVE_INTERVAL_SECONDS", 0),
                                         ("MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS", 0), ("MOODLE_TOKEN", "")])
async def test_live_loop_is_off(monkeypatch, name, value):
    async def sleep(seconds):
        raise AssertionError("must not run")

    monkeypatch.setattr(moodle_snapshot, "_sleep", sleep)
    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS", 60)
    monkeypatch.setattr(settings, "MOODLE_SNAPSHOT_LIVE_INTERVAL_SECONDS", 10)
    monkeypatch.setattr(settings, name, value)
    await moodle_snapshot.snapshot_live_loop()
