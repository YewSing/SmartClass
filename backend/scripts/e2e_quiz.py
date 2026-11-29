"""Test data for the lecturer quiz E2E flows (plan-shino.md S50): one indexed, synthetic material.

    python scripts/e2e_quiz.py seed     --course WIA0000
    python scripts/e2e_quiz.py teardown --course WIA0000

`seed` indexes one small, synthetic (copyright-free) PDF into the course, so an AI draft
(`LLM_FAKE=1` in the E2E backend, `app/services/quiz/fake.py`) has passages to cite. `teardown`
removes it again, with every quiz of the course whose title starts with "E2E" (the spec's prompts
name an "E2E ..." topic) and the `quiz.published` notifications those quizzes sent. The lecturer's
and students' other quizzes and notifications are never touched.

Run from backend/ against the dev database (DATABASE_URL in .env).
"""
import argparse
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import delete, select  # noqa: E402

from app.core.database import AsyncSessionLocal, engine  # noqa: E402
from app.models.class_ import Course  # noqa: E402
from app.models.knowledge import KbMaterial  # noqa: E402
from app.models.notification import Notification  # noqa: E402
from app.models.quiz import Quiz  # noqa: E402
from app.services.kb.ingest import MaterialMeta, ingest_file  # noqa: E402

MATERIAL_SOURCE_KEY = "e2e:quiz-notes"
MATERIAL_TITLE = "Quiz notes (E2E)"
QUIZ_TITLE_PREFIX = "e2e"          # compared without case


def _make_pdf(pages: list[str]) -> bytes:
    import pymupdf

    doc = pymupdf.open()
    for text in pages:
        page = doc.new_page()
        page.insert_textbox(pymupdf.Rect(50, 50, 550, 800), text, fontsize=11)
    data = doc.tobytes()
    doc.close()
    return data


async def _course(db, code: str) -> Course:
    course = (await db.execute(select(Course).where(Course.code == code))).scalar_one_or_none()
    if course is None:
        sys.exit(f"No course {code}. Run scripts/seed.py first.")
    return course


async def seed(db, code: str) -> None:
    course = await _course(db, code)
    await _remove(db, course)           # a run that was stopped half-way left its data behind
    meta = MaterialMeta(source_key=MATERIAL_SOURCE_KEY, source="local", file_name="quiz-notes-e2e.pdf",
                        title=MATERIAL_TITLE, section_name="Week 1")
    await ingest_file(db, course.id, meta, _make_pdf([
        "E2E boundary values: boundary value analysis tests the values at the edges of a range.",
        "E2E partitions: equivalence partitioning splits input values into classes that behave the same.",
    ]))
    await db.commit()
    print(f"seeded quiz material for {code}")


async def _remove(db, course: Course) -> None:
    quiz_ids = (await db.execute(select(Quiz.id).where(
        Quiz.course_id == course.id, Quiz.title.ilike(f"{QUIZ_TITLE_PREFIX}%")))).scalars().all()
    if quiz_ids:
        await db.execute(delete(Notification).where(
            Notification.event == "quiz.published", Notification.link.in_([f"/quizzes/{i}" for i in quiz_ids])))
        await db.execute(delete(Quiz).where(Quiz.id.in_(quiz_ids)))
    await db.execute(delete(KbMaterial).where(
        KbMaterial.course_id == course.id, KbMaterial.source_key == MATERIAL_SOURCE_KEY))


async def teardown(db, code: str) -> None:
    await _remove(db, await _course(db, code))
    await db.commit()
    print(f"removed E2E quiz material and quizzes for {code}")


async def _main(action: str, code: str) -> None:
    async with AsyncSessionLocal() as db:
        await (seed if action == "seed" else teardown)(db, code)
    await engine.dispose()  # before the loop closes, or Windows prints "Event loop is closed"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("action", choices=["seed", "teardown"])
    parser.add_argument("--course", default="WIA0000")
    args = parser.parse_args()
    asyncio.run(_main(args.action, args.course))
