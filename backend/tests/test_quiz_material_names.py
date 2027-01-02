"""Section and material names on the Create quiz page follow Moodle (renamed or moved sections), without a file
download or a change to the file."""
import httpx
import pytest
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.class_ import ClassOccurrence, Course
from app.models.knowledge import KbMaterial
from app.services.kb.moodle_client import MoodleError, MoodleFile
from app.services.quiz import materials

pytestmark = pytest.mark.db


def moodle_file(module_id: int, section: str, title: str) -> MoodleFile:
    return MoodleFile(module_id, title, section, f"f{module_id}.pdf", "/", "http://m/f", 100, 10, "application/pdf")


@pytest.fixture
def moodle(monkeypatch):
    class Fake:
        files: list[MoodleFile] = []
        error: Exception | None = None
        asked: list[int] = []

        def __init__(self, **_):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return None

        async def list_files(self, course_id):
            Fake.asked.append(course_id)
            if Fake.error:
                raise Fake.error
            return Fake.files

    monkeypatch.setattr(materials, "MoodleClient", Fake)
    return Fake


async def course_with_materials(c, linked=True) -> int:
    async with AsyncSessionLocal() as db:
        course_id = (await db.get(ClassOccurrence, c.occurrence_id)).course_id
        (await db.get(Course, course_id)).moodle_course_id = 77 if linked else None
        for n in (1, 2):
            db.add(KbMaterial(course_id=course_id, source="moodle", source_key=moodle_file(n, "", "").source_key,
                              title=f"Slides {n}", section_name="Week 1", file_name=f"f{n}.pdf", status="indexed"))
        await db.commit()
    return course_id


async def names(course_id) -> list[tuple]:
    async with AsyncSessionLocal() as db:
        return [tuple(r) for r in await db.execute(select(KbMaterial.section_name, KbMaterial.title, KbMaterial.status)
                                                   .where(KbMaterial.course_id == course_id).order_by(KbMaterial.id))]


async def refresh(c, course_id, expect=200, uid=None, role="lecturer"):
    async with c.client(uid or c.lecturer_user_id, role) as http:
        r = await http.post(f"/lecturer/quizzes/courses/{course_id}/materials/refresh")
    assert r.status_code == expect, r.text
    return r.json()


async def test_renamed_and_moved_sections_are_taken_over(test_class, moodle):
    c = test_class
    course_id = await course_with_materials(c)
    moodle.files = [moodle_file(1, "Week 1: Introduction", "Slides 1"), moodle_file(2, "Week 2", "Trees"),
                    moodle_file(3, "Week 3", "Not synced yet")]
    assert await refresh(c, course_id) == {"changed": 2}
    assert await names(course_id) == [("Week 1: Introduction", "Slides 1", "indexed"), ("Week 2", "Trees", "indexed")]
    assert await refresh(c, course_id) == {"changed": 0}
    assert set(moodle.asked) == {77}


@pytest.mark.parametrize("error", [MoodleError("down"), httpx.ConnectError("down")])
async def test_names_stay_when_moodle_cannot_be_read(test_class, moodle, error):
    c = test_class
    course_id = await course_with_materials(c)
    moodle.error = error
    await refresh(c, course_id, 502)
    assert await names(course_id) == [("Week 1", "Slides 1", "indexed"), ("Week 1", "Slides 2", "indexed")]


async def test_a_file_gone_from_moodle_and_an_unlinked_course_change_nothing(test_class, moodle):
    c = test_class
    course_id = await course_with_materials(c)
    assert await refresh(c, course_id) == {"changed": 0}
    async with AsyncSessionLocal() as db:
        (await db.get(Course, course_id)).moodle_course_id = None
        await db.commit()
    moodle.asked.clear()
    assert await refresh(c, course_id) == {"changed": 0}
    assert moodle.asked == []


async def test_only_the_course_s_lecturer(test_class, moodle):
    c = test_class
    course_id = await course_with_materials(c)
    await refresh(c, course_id, 403, uid=c.other_lecturer_user_id)
    await refresh(c, course_id, 403, uid=c.student_user_ids[0], role="student")
    await refresh(c, 999999, 403)
