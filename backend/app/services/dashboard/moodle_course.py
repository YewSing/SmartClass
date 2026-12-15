"""A course's SPeCTRUM main page for the student app (FR-201, FR-203).

Reads `core_course_get_contents` with the service token after the caller has checked that the
student is enrolled in the course in SmartClass. Only what students can see on the course page is
returned: hidden sections and modules, modules hidden from the course page and modules with an
access restriction are left out (the service account's `uservisible` says nothing about the
student, so a restricted module is never shown).
Summaries and descriptions are plain text. Files of File resources are streamed through the
backend, so the service token never reaches the app.
"""
from __future__ import annotations

import html
import re

from app.core.config import settings
from app.models.class_ import Course
from app.services.kb.moodle_client import MoodleClient, MoodleError, MoodleFileStream

TEXT_MAX = 2000
_BREAK = re.compile(r"<\s*(br|/p|/div|/li|/h[1-6]|/tr)\b[^>]*>", re.I)
_ITEM = re.compile(r"<\s*li\b[^>]*>", re.I)
_TAG = re.compile(r"<[^>]*>")


class CourseNotInMoodle(Exception):
    """The course has no Moodle course (no stored id and no shortname match)."""


class ModuleNotFound(Exception):
    """No visible module with a file under that id in the course."""


def plain_text(value) -> str:
    """HTML to plain text: line breaks kept, tags dropped, entities decoded, blank lines folded."""
    text = _ITEM.sub("• ", _BREAK.sub("\n", str(value or "")))
    text = html.unescape(_TAG.sub("", text)).replace("\xa0", " ")
    lines = [" ".join(line.split()) for line in text.splitlines()]
    out: list[str] = []
    for line in lines:
        if line or (out and out[-1]):
            out.append(line)
    return "\n".join(out).strip()[:TEXT_MAX]


def public_url(url) -> str | None:
    if not isinstance(url, str) or not re.match(r"^https?://", url):
        return None
    internal = settings.MOODLE_URL.rstrip("/")
    public = (settings.MOODLE_PUBLIC_URL or settings.MOODLE_URL).rstrip("/")
    return public + url[len(internal):] if url.startswith(internal) else url


def _own_url(url: str) -> bool:
    """The service token is only ever sent to the configured Moodle."""
    return url.startswith(settings.MOODLE_URL.rstrip("/") + "/")


def _visible(item: dict) -> bool:
    return (bool(item.get("visible", 1)) and item.get("uservisible", True) is not False
            and bool(item.get("visibleoncoursepage", 1)) and not item.get("availability"))


def _first_file(module: dict) -> dict | None:
    if module.get("modname") != "resource":
        return None
    for c in module.get("contents") or []:
        if c.get("type") == "file" and c.get("fileurl"):
            return c
    return None


def _module(module: dict) -> dict:
    f = _first_file(module)
    return {
        "id": int(module["id"]),
        "name": plain_text(module.get("name")) or "Untitled",
        "type": module.get("modname") or "",
        "description": plain_text(module.get("description")),
        "url": public_url(module.get("url")),
        "file": None if f is None else {
            "name": f.get("filename") or "", "mimetype": f.get("mimetype"),
            "size": int(f.get("filesize") or 0),
        },
    }


def shape(sections) -> list[dict]:
    if not isinstance(sections, list):
        raise MoodleError("core_course_get_contents: unexpected shape")
    out = []
    for s in sections:
        if not isinstance(s, dict) or not _visible({**s, "visibleoncoursepage": 1}):
            continue
        modules = [_module(m) for m in s.get("modules") or [] if isinstance(m, dict) and _visible(m)]
        summary = plain_text(s.get("summary"))
        name = plain_text(s.get("name"))
        if not modules and not summary:
            continue
        out.append({"id": int(s.get("id") or 0), "number": int(s.get("section") or 0),
                    "name": name or ("General" if not s.get("section") else f"Topic {s.get('section')}"),
                    "summary": summary, "modules": modules})
    return out


async def _moodle_id(client: MoodleClient, course: Course) -> int:
    moodle_id = course.moodle_course_id or await client.get_course_id(course.code)
    if not moodle_id:
        raise CourseNotInMoodle(course.code)
    return int(moodle_id)


async def course_page(course: Course) -> dict:
    """The course's sections and modules as students see them. Raises MoodleError,
    CourseNotInMoodle."""
    async with MoodleClient(timeout=settings.MOODLE_SNAPSHOT_TIMEOUT_SECONDS * 2) as client:
        moodle_id = await _moodle_id(client, course)
        sections = await client.call("core_course_get_contents", courseid=moodle_id)
    base = (settings.MOODLE_PUBLIC_URL or settings.MOODLE_URL).rstrip("/")
    return {"course_id": course.id, "course_code": course.code, "course_name": course.name,
            "moodle_url": f"{base}/course/view.php?id={moodle_id}", "sections": shape(sections)}


async def open_module_file(course: Course, module_id: int) -> tuple[MoodleClient, dict, MoodleFileStream]:
    """The first file of a visible File resource in the course, opened for streaming. The caller
    closes the stream and the client. Raises MoodleError, CourseNotInMoodle, ModuleNotFound."""
    client = MoodleClient()
    try:
        moodle_id = await _moodle_id(client, course)
        sections = await client.call("core_course_get_contents", courseid=moodle_id)
        if not isinstance(sections, list):
            raise MoodleError("core_course_get_contents: unexpected shape")
        for s in sections:
            if not isinstance(s, dict) or not _visible({**s, "visibleoncoursepage": 1}):
                continue
            for m in s.get("modules") or []:
                if isinstance(m, dict) and m.get("id") == module_id and _visible(m):
                    f = _first_file(m)
                    if f is not None and _own_url(f["fileurl"]):
                        return client, f, await client.open_file(f["fileurl"])
        raise ModuleNotFound(module_id)
    except BaseException:
        await client.__aexit__(None, None, None)
        raise
