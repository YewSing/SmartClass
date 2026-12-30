
from datetime import datetime

from urllib.parse import parse_qs

import httpx

import pytest

import respx


from app.core.config import settings







from app.services.notifications import announcements

SERVICE_TOKEN = "svc-token-announcements-xyz"

NOW = datetime(2026, 11, 22, 10, 0)  # naive MYT

MOODLE_COURSE_ID = 77

NEWS_FORUM_ID = 31


def _url(path: str) -> str:
    return f"{settings.MOODLE_URL.rstrip('/')}{path}"


class Clock:
    def __init__(self, now: datetime):
        self.now = now

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def clock(monkeypatch):
    c = Clock(NOW)
    monkeypatch.setattr(announcements, "clock", c)
    monkeypatch.setattr(settings, "MOODLE_TOKEN", SERVICE_TOKEN)
    monkeypatch.setattr(settings, "MOODLE_PUBLIC_URL", "")
    monkeypatch.setattr(settings, "ANNOUNCEMENT_MOODLE_RETRY_BASE_SECONDS", 30)
    monkeypatch.setattr(settings, "ANNOUNCEMENT_MOODLE_RETRY_MAX_SECONDS", 1800)
    monkeypatch.setattr(settings, "ANNOUNCEMENT_MOODLE_MAX_ATTEMPTS", 5)
    monkeypatch.setattr(settings, "ANNOUNCEMENT_MOODLE_INTERVAL_SECONDS", 30)
    return c


class FakeMoodle:
    """The Moodle web services an announcement post uses, answering for the service token only."""

    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.forums = [
            {"id": 30, "course": MOODLE_COURSE_ID, "type": "general", "name": "Q&A"},
            {"id": NEWS_FORUM_ID, "course": MOODLE_COURSE_ID, "type": "news", "name": "Announcements"},
        ]
        self.discussions: list[dict] = []  # newest last
        self.fail_next = 0  # add_discussion answers a Moodle exception
        self.lose_reply_next = 0  # add_discussion creates the post, then the reply is lost
        self.network_down = False
        self.course_exists = True
        self._next_id = 900

    def added(self) -> list[dict]:
        return [form for fn, form in self.calls if fn == "mod_forum_add_discussion"]

    def handle(self, request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        assert form["wstoken"] == SERVICE_TOKEN
        fn = form["wsfunction"]
        self.calls.append((fn, form))
        if self.network_down:
            raise httpx.ConnectError(f"cannot reach {request.url}", request=request)
        if fn == "core_course_get_courses_by_field":
            courses = [{"id": MOODLE_COURSE_ID, "shortname": form["value"]}] if self.course_exists else []
            return httpx.Response(200, json={"courses": courses, "warnings": []})
        if fn == "mod_forum_get_forums_by_courses":
            return httpx.Response(200, json=[f for f in self.forums if f["course"] == int(form["courseids[0]"])])
        if fn == "mod_forum_get_forum_discussions":
            return httpx.Response(200, json={"discussions": list(reversed(self.discussions)), "warnings": []})
        if fn == "mod_forum_add_discussion":
            if self.fail_next:
                self.fail_next -= 1
                return httpx.Response(
                    200,
                    json={
                        "exception": "moodle_exception",
                        "errorcode": "cannotcreatediscussion",
                        "message": "Could not create new discussion",
                    },
                )
            self._next_id += 1
            self.discussions.append(
                {
                    "discussion": self._next_id,
                    "id": self._next_id + 5000,
                    "name": form["subject"],
                    "subject": form["subject"],
                    "message": form["message"],
                    "forum": int(form["forumid"]),
                }
            )
            if self.lose_reply_next:
                self.lose_reply_next -= 1
                raise httpx.ReadTimeout("reply lost", request=request)
            return httpx.Response(200, json={"discussionid": self._next_id, "warnings": []})
        raise AssertionError(f"unexpected wsfunction {fn}")


@pytest.fixture
def moodle(clock):
    fake = FakeMoodle()
    with respx.mock(assert_all_called=False) as router:
        router.post(_url("/webservice/rest/server.php")).mock(side_effect=fake.handle)
        yield fake
