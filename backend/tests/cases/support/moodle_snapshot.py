

from datetime import datetime, timezone

from urllib.parse import parse_qs

import httpx

import pytest

import respx


from app.core.config import settings




from app.services.dashboard import moodle_snapshot

PASSWORD = "S3cret-Moodle-Pass!"

TOKEN = "user-token-abc123"

SERVICE_TOKEN = "service-token-must-not-be-used"

NOW = datetime(2026, 11, 22, 2, 0, tzinfo=timezone.utc)  # 10:00 MYT

NOW_TS = int(NOW.timestamp())

DAY = 86400


def _url(path: str) -> str:
    return f"{settings.MOODLE_URL.rstrip('/')}{path}"


@pytest.fixture(autouse=True)
def _clock(monkeypatch):
    monkeypatch.setattr(moodle_snapshot, "clock", lambda: NOW)
    monkeypatch.setattr(settings, "MOODLE_TOKEN", SERVICE_TOKEN)  # must never be used here
    monkeypatch.setattr(settings, "MOODLE_PUBLIC_URL", "")


def _discussion(did, name, created):
    return {
        "discussion": did,
        "id": did + 1000,
        "name": name,
        "subject": name,
        "created": created,
        "timemodified": created + 5,
    }


DEFAULT_FORUMS = [
    {"id": 11, "course": 7, "type": "news", "name": "Announcements"},
    {"id": 12, "course": 7, "type": "general", "name": "Q&A"},
    {"id": 21, "course": 8, "type": "news", "name": "Announcements"},
]

DEFAULT_DISCUSSIONS = {
    11: [_discussion(501, "Test 1 moved to <b>Week 9</b> &amp; room DK1", NOW_TS - DAY)],
    12: [_discussion(601, "General chat", NOW_TS - 10)],
    21: [_discussion(701, "Lab 3 released", NOW_TS - 2 * DAY)],
}

DEFAULT_EVENTS = [
    {
        "id": 901,
        "name": "Assignment 2 is due",
        "courseid": 8,
        "timestart": NOW_TS + 3 * DAY,
        "modulename": "assign",
        "eventtype": "due",
        "visible": 1,
    },
    {
        "id": 902,
        "name": "Project proposal is due",
        "courseid": 7,
        "timestart": NOW_TS + DAY,
        "modulename": "assign",
        "eventtype": "due",
        "visible": 1,
    },
    {"id": 903, "name": "Hidden quiz", "courseid": 7, "timestart": NOW_TS + DAY, "visible": 0},
    {"id": 904, "name": "Another course", "courseid": 99, "timestart": NOW_TS + DAY, "visible": 1},
    {"id": 905, "name": "Already past", "courseid": 7, "timestart": NOW_TS - DAY, "visible": 1},
]


def mock_moodle(*, forums=None, discussions=None, events=None, fail=None, warnings=None, calls=None, intercept=None):
    """token.php + the login profile calls (student in WIF3001 id 7 and WIA2002 id 8) + the
    snapshot calls. `fail` = wsfunction name that errors; `warnings` = wsfunction answering with
    warnings. `calls` collects (wsfunction, form) for inspection. `intercept(fn)` (async) may
    return a response or raise before the normal answer."""
    forums = DEFAULT_FORUMS if forums is None else forums
    discussions = DEFAULT_DISCUSSIONS if discussions is None else discussions
    events = DEFAULT_EVENTS if events is None else events
    respx.post(_url("/login/token.php")).mock(
        return_value=httpx.Response(200, json={"token": TOKEN, "privatetoken": None})
    )

    async def ws(request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        assert form["wstoken"] == TOKEN, "only the user's own token may be used"
        fn = form["wsfunction"]
        if calls is not None:
            calls.append((fn, form))
        if intercept is not None:
            answer = await intercept(fn)
            if answer is not None:
                return answer
        if fn == fail:
            return httpx.Response(
                200, json={"exception": "moodle_exception", "errorcode": "nopermission", "message": "no"}
            )
        if fn == "core_webservice_get_site_info":
            return httpx.Response(200, json={"userid": 42, "username": "23004001", "fullname": "Ali Hassan"})
        if fn == "core_user_get_users_by_field":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 42,
                        "username": "23004001",
                        "fullname": "Ali Hassan",
                        "email": "ali@siswa.um.edu.my",
                        "idnumber": "23004001",
                    }
                ],
            )
        if fn == "core_enrol_get_users_courses":
            return httpx.Response(
                200,
                json=[
                    {"id": 7, "shortname": "WIF3001", "fullname": "Software Testing"},
                    {"id": 8, "shortname": "WIA2002", "fullname": "Databases"},
                ],
            )
        if fn == "core_enrol_get_enrolled_users":
            return httpx.Response(200, json=[{"id": 42, "roles": [{"shortname": "student"}]}])
        if fn == "mod_forum_get_forums_by_courses":
            return httpx.Response(200, json=forums)
        if fn == "mod_forum_get_forum_discussions":
            body = {"discussions": discussions.get(int(form["forumid"]), []), "warnings": []}
            if fn == warnings:
                body["warnings"] = [{"item": "forum", "warningcode": "x", "message": "partial"}]
            return httpx.Response(200, json=body)
        if fn == "core_calendar_get_calendar_events":
            body = {"events": events, "warnings": []}
            if fn == warnings:
                body["warnings"] = [
                    {"item": "course", "itemid": 8, "warningcode": "nopermissions", "message": "partial"}
                ]
            return httpx.Response(200, json=body)
        raise AssertionError(f"unexpected wsfunction {fn}")

    respx.post(_url("/webservice/rest/server.php")).mock(side_effect=ws)


async def _login(client):
    return await client.post("/auth/moodle-login", json={"username": "23004001", "password": PASSWORD})
