"""The page that hands an email link over to the app (FR-211)."""
import httpx
import pytest

from app.core.config import settings
from app.main import app


async def get(path, **params):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as c:
        return await c.get(path, params=params)


async def test_the_page_opens_the_link_in_the_right_app():
    student = await get("/open/student", to="/quizzes/7/result")
    assert student.status_code == 200 and 'href="smartclass-student://quizzes/7/result"' in student.text
    assert 'id="web"' not in student.text
    lecturer = await get("/open/lecturer", to="/analytics/courses/3")
    assert 'href="smartclass-lecturer://analytics/courses/3"' in lecturer.text


async def test_a_lecturers_link_also_opens_in_the_browser(monkeypatch):
    monkeypatch.setattr(settings, "LECTURER_WEB_URL", "http://localhost:8081/")
    page = (await get("/open/lecturer", to="/interaction/5")).text
    assert 'id="web" href="http://localhost:8081/?link=/interaction/5"' in page
    assert 'id="web"' not in (await get("/open/student", to="/interaction/5")).text


@pytest.mark.parametrize("to", ["https://example.com", "quizzes/7"])
async def test_only_links_of_the_app(to):
    assert (await get("/open/student", to=to)).status_code == 404
