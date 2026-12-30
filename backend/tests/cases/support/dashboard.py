from datetime import timedelta

import pytest


from app.core.database import AsyncSessionLocal

from app.models.attendance import AttendanceRecord



from app.models.notification import Notification


from app.services import session_schedule

from app.services.dashboard import reads



async def record(session_id: int, student_id: int, status: str) -> None:
    async with AsyncSessionLocal() as db:
        db.add(
            AttendanceRecord(
                session_id=session_id, student_id=student_id, status=status, detected_at=session_schedule.clock()
            )
        )
        await db.commit()


async def notify(user_id: int, priority: str, title: str, read: bool = False, hours_ago: float = 1) -> int:
    created = reads.clock() - timedelta(hours=hours_ago)
    async with AsyncSessionLocal() as db:
        n = Notification(
            user_id=user_id,
            event="announcement.posted",
            priority=priority,
            title=title,
            message=f"msg {title}",
            link="/notifications",
            subject_key=f"t:{title}:{user_id}",
            created_at=created,
            read_at=created + timedelta(minutes=5) if read else None,
        )
        db.add(n)
        await db.commit()
        return n.id


MOODLE_CONTENTS = [
    {
        "id": 1,
        "section": 0,
        "name": "",
        "visible": 1,
        "summary": "",
        "modules": [
            {
                "id": 10,
                "name": "Announcements",
                "modname": "forum",
                "visible": 1,
                "url": "http://moodle.test/mod/forum/view.php?id=10",
            }
        ],
    },
    {
        "id": 2,
        "section": 1,
        "name": "Week 1",
        "visible": 1,
        "summary": "<p>Read <b>chapter 1</b>&nbsp;first.</p><ul><li>Slides</li><li>Lab</li></ul>",
        "modules": [
            {
                "id": 20,
                "name": "Week 1 slides",
                "modname": "resource",
                "visible": 1,
                "url": "http://moodle.test/mod/resource/view.php?id=20",
                "contents": [
                    {
                        "type": "file",
                        "filename": "w1.pdf",
                        "mimetype": "application/pdf",
                        "filesize": 4,
                        "fileurl": "http://moodle.test/webservice/pluginfile.php/1/w1.pdf",
                    }
                ],
            },
            {
                "id": 21,
                "name": "Hidden draft",
                "modname": "resource",
                "visible": 0,
                "contents": [
                    {
                        "type": "file",
                        "filename": "d.pdf",
                        "fileurl": "http://moodle.test/webservice/pluginfile.php/1/d.pdf",
                    }
                ],
            },
            {"id": 22, "name": "Stealth", "modname": "page", "visible": 1, "visibleoncoursepage": 0},
            {
                "id": 24,
                "name": "Restricted quiz",
                "modname": "resource",
                "visible": 1,
                "uservisible": True,
                "availability": '{"op":"&","c":[{"type":"date","d":">=","t":1999999999}]}',
                "contents": [
                    {
                        "type": "file",
                        "filename": "r.pdf",
                        "fileurl": "http://moodle.test/webservice/pluginfile.php/1/r.pdf",
                    }
                ],
            },
            {
                "id": 25,
                "name": "Elsewhere",
                "modname": "resource",
                "visible": 1,
                "contents": [
                    {
                        "type": "file",
                        "filename": "e.html",
                        "mimetype": "text/html",
                        "fileurl": "http://evil.test/pluginfile.php/1/e.html",
                    }
                ],
            },
            {
                "id": 26,
                "name": "Web page",
                "modname": "resource",
                "visible": 1,
                "contents": [
                    {
                        "type": "file",
                        "filename": "p.html",
                        "mimetype": "text/html",
                        "fileurl": "http://moodle.test/webservice/pluginfile.php/1/p.html",
                    }
                ],
            },
            {
                "id": 23,
                "name": "Assignment 1",
                "modname": "assign",
                "visible": 1,
                "description": "<p>Due Friday</p>",
                "url": "http://moodle.test/mod/assign/view.php?id=23",
            },
        ],
    },
    {
        "id": 3,
        "section": 2,
        "name": "Week 2",
        "visible": 0,
        "summary": "hidden",
        "modules": [{"id": 30, "name": "Secret", "modname": "page", "visible": 1}],
    },
    {"id": 4, "section": 3, "name": "Empty", "visible": 1, "summary": "", "modules": []},
]


@pytest.fixture
def moodle_service(monkeypatch):
    import respx
    from httpx import Response
    from urllib.parse import parse_qs

    from app.core.config import settings

    monkeypatch.setattr(settings, "MOODLE_URL", "http://moodle.test")
    monkeypatch.setattr(settings, "MOODLE_PUBLIC_URL", "https://spectrum.example")
    monkeypatch.setattr(settings, "MOODLE_TOKEN", "service-token")
    calls = []

    def ws(request):
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        calls.append(form)
        if form["wsfunction"] == "core_course_get_courses_by_field":
            return Response(200, json={"courses": [{"id": 55}]} if form["value"] == "SH101" else {"courses": []})
        if form["wsfunction"] == "core_course_get_contents":
            assert form["courseid"] == "55"
            return Response(200, json=MOODLE_CONTENTS)
        raise AssertionError(form["wsfunction"])

    with respx.mock(assert_all_called=False) as mock:
        mock.post("http://moodle.test/webservice/rest/server.php").mock(side_effect=ws)
        mock.get("http://moodle.test/webservice/pluginfile.php/1/p.html").mock(
            return_value=Response(200, content=b"<script>", headers={"content-type": "text/html"})
        )
        mock.get("http://moodle.test/webservice/pluginfile.php/1/w1.pdf").mock(
            return_value=Response(200, content=b"%PDF", headers={"content-type": "application/pdf"})
        )
        yield mock, calls
