"""Material and section names as they are in Moodle now.

The course sync only rewrites a material when its file changes, so renaming a section (or a material, or moving it to
another section) in Moodle never reached the Create quiz page. This reads the course's outline once, without
downloading any file, and saves the names that differ.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.class_ import Course
from app.models.knowledge import KbMaterial
from app.services.kb.moodle_client import MoodleClient

TIMEOUT_SECONDS = 15.0


async def refresh_names(db: AsyncSession, course_id: int) -> int:
    """Bring the names of the course's Moodle materials up to date; how many changed. Raises MoodleError or an
    httpx error when Moodle can't be read."""
    moodle_id = await db.scalar(select(Course.moodle_course_id).where(Course.id == course_id))
    await db.commit()                            # no transaction stays open while Moodle answers
    if moodle_id is None:
        return 0
    async with MoodleClient(timeout=TIMEOUT_SECONDS) as client:
        files = {f.source_key: f for f in await client.list_files(moodle_id)}
    changed = 0
    for m in (await db.execute(select(KbMaterial).where(
            KbMaterial.course_id == course_id, KbMaterial.source == "moodle"))).scalars():
        f = files.get(m.source_key)
        if f is not None and (m.section_name or "", m.title) != (f.section_name, f.module_name):
            m.section_name, m.title = f.section_name, f.module_name
            changed += 1
    await db.flush()
    return changed
