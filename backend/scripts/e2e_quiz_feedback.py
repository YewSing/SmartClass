"""
Test data for the "From your quizzes" E2E flow (mobile/student/e2e/quiz-feedback.yaml).

    python scripts/e2e_quiz_feedback.py setup    [--student student4@example.com] [--api http://127.0.0.1:8000]
    python scripts/e2e_quiz_feedback.py teardown

`setup` makes the local course E2E051 of `e2e_student_quiz.py`, indexes the synthetic testing notes of
`e2e_assistant.py` into it, publishes a graded quiz, takes it as the student through the real API with both
"Test design" questions wrong, closes it and releases marks and answers. `teardown` removes the course with
its quiz and notes. Nothing reaches Moodle, and tokens are never written to disk.

Run from backend/ against the dev database (DATABASE_URL in .env).
"""
import argparse
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.core.security import create_access_token
from app.models.user import User
from app.services.kb.ingest import MaterialMeta, ingest_file
from scripts.e2e_assistant import MATERIAL_SOURCE_KEY, MATERIAL_TITLE, _make_pdf
from scripts.e2e_quiz_results import _take
from scripts.e2e_student_quiz import QUESTIONS, _make_course, _publish, _run
from scripts.e2e_student_quiz import teardown as remove_course

QUIZ_TITLE = "E2E Feedback quiz"
ANSWERS = ["Smoke testing", "Mutation testing"]      # both wrong


async def _seed_data(email: str) -> dict:
    m = await _make_course(email)
    async with AsyncSessionLocal() as db:
        await ingest_file(
            db, m["course_id"],
            MaterialMeta(source_key=MATERIAL_SOURCE_KEY, source="local", file_name="testing-notes-e2e.pdf",
                         title=MATERIAL_TITLE, section_name="Week 1"),
            _make_pdf(["Test design: boundary value analysis tests the values at the edges of a range.",
                       "Test design: equivalence partitioning splits inputs into classes that behave the same."]))
        await db.commit()
        m["student_user_id"] = await db.scalar(select(User.id).where(User.email == email))
    return m


def setup(email: str, api: str) -> None:
    m = asyncio.run(_run(_seed_data(email)))
    lecturer = {"Authorization": f"Bearer {create_access_token(m['lecturer_user_id'], 'lecturer')}"}
    with httpx.Client(base_url=api, timeout=15) as c:
        quiz_id = _publish(c, lecturer, {
            "course_id": m["course_id"], "title": QUIZ_TITLE, "type": "graded", "timer_mode": "quiz",
            "timer_seconds": 600, "shuffle": False, "release": "manual",
        }, QUESTIONS[:2])
        _take(c, quiz_id, create_access_token(m["student_user_id"], "student"), ANSWERS)
        c.post(f"/lecturer/quizzes/{quiz_id}/close", headers=lecturer).raise_for_status()
        c.put(f"/lecturer/quizzes/{quiz_id}/release", json={"marks": True, "answers": True},
              headers=lecturer).raise_for_status()
    print(f"quiz {quiz_id} taken by {email} and released")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Test data for the quiz feedback E2E flow.")
    parser.add_argument("action", choices=["setup", "teardown"])
    parser.add_argument("--student", default="student4@example.com", help="the student's SmartClass email")
    parser.add_argument("--api", default=os.environ.get("E2E_API_URL", "http://127.0.0.1:8000"))
    args = parser.parse_args()
    if args.action == "setup":
        setup(args.student, args.api)
    else:
        asyncio.run(_run(remove_course()))
