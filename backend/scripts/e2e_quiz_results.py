"""
Test data for the lecturer quiz results E2E flow (mobile/lecturer/e2e-web/quiz-results.spec.js).

    python scripts/e2e_quiz_results.py seed      --course WIA0000 --api http://127.0.0.1:8001
    python scripts/e2e_quiz_results.py teardown  --course WIA0000

`seed` publishes the graded quiz RESULTS_TITLE (QUESTIONS: two multiple choice and one short answer, no
shuffle, manual release) in the course through the real lecturer API. Three active enrolled students then
take it through the real student API with ANSWERS (all right; one wrong and a half-right short answer;
all wrong), and the quiz is closed. The E2E backend's `LLM_FAKE` grader (`app/services/quiz/fake.py`)
marks the short answers a few seconds later: the half-right one is flagged. It prints one JSON line
`{"quiz_id", "students": [{"name", "token"}]}` with short-lived access tokens (never written to disk) so
the spec can read what each student sees of their result. `teardown` removes every RESULTS_TITLE quiz
of the course (questions, attempts and answers go with it) and the notifications that link to it.

Audit-log rows are kept (append-only). Nothing reaches Moodle. Run from backend/ against the dev
database (DATABASE_URL in .env).
"""
import argparse
import asyncio
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx
from sqlalchemy import delete, select

from app.core.database import AsyncSessionLocal, engine
from app.core.security import create_access_token
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.notification import Notification
from app.models.quiz import Quiz
from app.models.user import Lecturer, Student, User

RESULTS_TITLE = "E2E Results quiz"
QUESTIONS = [
    {"type": "mcq", "text": "E2E results: Which technique tests the edges of a range?",
     "options": ["Boundary value analysis", "Regression testing", "Smoke testing"], "answer": 0,
     "topic": "Test design", "explanation": "Boundary value analysis picks values at the edges."},
    {"type": "mcq", "text": "E2E results: Which technique splits inputs into classes that behave the same?",
     "options": ["Mutation testing", "Equivalence partitioning", "Pair testing"], "answer": 1,
     "topic": "Test design", "explanation": "Equivalence partitioning groups inputs into classes."},
    {"type": "short", "text": "E2E results: Name the test level that checks one unit on its own.",
     "suggested_answer": "Unit testing", "topic": "Test levels",
     "explanation": "Unit testing checks one unit in isolation."},
]
# Per student: the option text of each multiple-choice question, then the short answer. With the fake
# grader: 3/3, 1.5/3 (the short answer half right and flagged), 0/3.
ANSWERS = [
    ["Boundary value analysis", "Equivalence partitioning", "It is unit testing"],
    ["Boundary value analysis", "Pair testing", "Testing of the whole system"],
    ["Smoke testing", "Mutation testing", "No idea"],
]


def _links(quiz_ids) -> list[str]:
    return [link for i in quiz_ids for link in (f"/quizzes/{i}", f"/quizzes/{i}/result")]


async def _remove(db, course_id: int) -> list[int]:
    ids = (await db.execute(select(Quiz.id).where(
        Quiz.course_id == course_id, Quiz.title == RESULTS_TITLE))).scalars().all()
    if ids:
        await db.execute(delete(Notification).where(Notification.link.in_(_links(ids))))
        await db.execute(delete(Quiz).where(Quiz.id.in_(ids)))
    await db.commit()
    return list(ids)


async def _course(db, code: str) -> Course:
    course = await db.scalar(select(Course).where(Course.code == code))
    if course is None:
        sys.exit(f"No course {code}. Run scripts/seed.py first.")
    return course


async def _seed_data(code: str) -> dict:
    async with AsyncSessionLocal() as db:
        course = await _course(db, code)
        await _remove(db, course.id)
        lecturer_user = await db.scalar(
            select(User.id).join(Lecturer, Lecturer.user_id == User.id)
            .join(ClassOccurrence, ClassOccurrence.lecturer_id == Lecturer.id)
            .where(ClassOccurrence.course_id == course.id, User.status == "active").order_by(Lecturer.id).limit(1))
        if lecturer_user is None:
            sys.exit(f"{code} has no active lecturer.")
        rows = (await db.execute(
            select(User.id, User.role, User.name).join(Student, Student.user_id == User.id)
            .join(Enrollment, Enrollment.student_id == Student.id)
            .join(ClassOccurrence, ClassOccurrence.id == Enrollment.occurrence_id)
            .where(ClassOccurrence.course_id == course.id, User.status == "active")
            .group_by(User.id, User.role, User.name, Student.id).order_by(Student.id).limit(len(ANSWERS)))).all()
        if len(rows) < len(ANSWERS):
            sys.exit(f"{code} needs {len(ANSWERS)} active enrolled students (has {len(rows)}).")
        return {"course_id": course.id, "lecturer_user_id": lecturer_user,
                "students": [{"name": name, "token": create_access_token(uid, role)} for uid, role, name in rows]}


def _publish(c: httpx.Client, lecturer: dict, course_id: int) -> int:
    r = c.post("/lecturer/quizzes", json={
        "closes_at": "2099-12-31T23:59:00+08:00",
        "course_id": course_id, "title": RESULTS_TITLE, "type": "graded", "timer_mode": "quiz",
        "timer_seconds": 600, "shuffle": False, "release": "manual"}, headers=lecturer)
    r.raise_for_status()
    qid = r.json()["id"]
    ids = []
    for q in QUESTIONS:
        r = c.post(f"/lecturer/quizzes/{qid}/questions", json=q, headers=lecturer)
        r.raise_for_status()
        ids.append(r.json()["questions"][-1]["id"])
    c.put(f"/lecturer/quizzes/{qid}/questions/approval", json={"question_ids": ids, "approved": True},
          headers=lecturer).raise_for_status()
    c.post(f"/lecturer/quizzes/{qid}/publish", headers=lecturer).raise_for_status()
    return qid


def _take(c: httpx.Client, quiz_id: int, token: str, answers: list[str]) -> None:
    me = {"Authorization": f"Bearer {token}"}
    base = f"/student/me/quizzes/{quiz_id}/attempt"
    r = c.post(base, headers=me)
    r.raise_for_status()
    for q, said in zip(r.json()["questions"], answers, strict=True):
        if q["type"] == "mcq":
            body = {"option_index": next(o["index"] for o in q["options"] if o["text"] == said)}
        else:
            body = {"text": said}
        c.put(f"{base}/answers/{q['id']}", json=body, headers=me).raise_for_status()
    c.post(f"{base}/submit", headers=me).raise_for_status()


def seed(code: str, api: str, all_miss_q2: bool = False) -> None:
    m = asyncio.run(_run(_seed_data(code)))
    lecturer = {"Authorization": f"Bearer {create_access_token(m['lecturer_user_id'], 'lecturer')}"}
    with httpx.Client(base_url=api, timeout=15) as c:
        quiz_id = _publish(c, lecturer, m["course_id"])
        for student, answers in zip(m["students"], ANSWERS, strict=True):
            if all_miss_q2:
                answers = [answers[0], "Pair testing", answers[2]]
            _take(c, quiz_id, student["token"], answers)
        c.post(f"/lecturer/quizzes/{quiz_id}/close", headers=lecturer).raise_for_status()
    print(json.dumps({"quiz_id": quiz_id, "students": m["students"]}))


async def teardown(code: str) -> None:
    async with AsyncSessionLocal() as db:
        ids = await _remove(db, (await _course(db, code)).id)
    print(f"removed the E2E results quizzes {ids} of {code}")


async def _run(coro):
    try:
        return await coro
    finally:
        await engine.dispose()  # before the loop closes, or Windows prints "Event loop is closed"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Test data for the lecturer quiz results E2E flow.")
    parser.add_argument("action", choices=["seed", "teardown"])
    parser.add_argument("--course", default="WIA0000")
    parser.add_argument("--api", default=os.environ.get("E2E_API_URL", "http://127.0.0.1:8000"))
    parser.add_argument("--all-miss-q2", action="store_true",
                        help="every student gets question 2 wrong, so it reaches the lecturer's most-missed list")
    args = parser.parse_args()
    if args.action == "seed":
        seed(args.course, args.api, args.all_miss_q2)
    else:
        asyncio.run(_run(teardown(args.course)))
