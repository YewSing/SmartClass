"""
Test data for the student graded quiz E2E flow (mobile/student/e2e/quiz-graded.yaml).

    python scripts/e2e_student_quiz.py setup    [--student student4@example.com] [--api http://127.0.0.1:8000]
    python scripts/e2e_student_quiz.py actor    [--api http://127.0.0.1:8000]
    python scripts/e2e_student_quiz.py teardown

`setup` makes a local course E2E051 with one lecture and enrols the student, then plays the lecturer
through the real API: a graded quiz TIMED_TITLE (QUIZ_SECONDS for the whole quiz, two multiple-choice
questions and one short answer, no shuffle, manual release) is written, approved and published, and
UPCOMING_TITLE is published to open tomorrow.

`actor` waits (in the background while the flow runs) until the student's attempt of the timed quiz
is submitted (the flow lets the time run out), scores the short answer by hand with FEEDBACK (whatever
the E2E backend's LLM_FAKE grader gave it), closes the quiz and releases marks and answers.
Access tokens are made in memory and never written to disk.

`teardown` (also run first by `setup`) removes the course with its quizzes (questions, attempts and
answers go with them), the `quiz.published`/`quiz.graded` notifications that link to them, its class and the enrolment.
Audit-log rows are kept (append-only). The course has no Moodle id, so nothing reaches Moodle.

Run from backend/ against the dev database (DATABASE_URL in .env).
"""
import argparse
import asyncio
import json
import os
import sys
import tempfile
import time
from datetime import timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx
from sqlalchemy import delete, select

from app.core.database import AsyncSessionLocal, engine
from app.core.security import create_access_token
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.notification import Notification
from app.models.quiz import Quiz
from app.models.user import Lecturer, Student, User
from app.services import quiz_store

COURSE_CODE = "E2E051"
COURSE_NAME = "E2E Quiz Course"
MARKER = os.path.join(tempfile.gettempdir(), "smartclass-e2e-student-quiz.json")

TIMED_TITLE = "E2E Timed quiz"
UPCOMING_TITLE = "E2E Upcoming quiz"
QUIZ_SECONDS = 120                # long enough to answer, leave and resume; short enough to wait out
QUESTIONS = [
    {"type": "mcq", "text": "E2E: Which technique tests the edges of a range?",
     "options": ["Boundary value analysis", "Regression testing", "Smoke testing"], "answer": 0,
     "topic": "Test design", "explanation": "Boundary value analysis picks values at the edges."},
    {"type": "mcq", "text": "E2E: Which technique splits inputs into classes that behave the same?",
     "options": ["Mutation testing", "Equivalence partitioning", "Pair testing"], "answer": 1,
     "topic": "Test design", "explanation": "Equivalence partitioning groups inputs into classes."},
    {"type": "short", "text": "E2E: Name one level of testing.", "suggested_answer": "Unit testing",
     "topic": "Test levels", "explanation": "Unit, integration, system and acceptance are test levels."},
]
FEEDBACK = "E2E: Good, unit testing is a test level."
ACTOR_TIMEOUT_SECONDS = 15 * 60


async def _clean(db) -> list[int]:
    course = await db.scalar(select(Course).where(Course.code == COURSE_CODE))
    if course is None:
        return []
    quiz_ids = (await db.execute(select(Quiz.id).where(Quiz.course_id == course.id))).scalars().all()
    if quiz_ids:
        links = [link for i in quiz_ids for link in (f"/quizzes/{i}", f"/quizzes/{i}/result")]
        await db.execute(delete(Notification).where(Notification.link.in_(links)))
        await db.execute(delete(Quiz).where(Quiz.id.in_(quiz_ids)))
    occ_ids = (await db.execute(select(ClassOccurrence.id).where(ClassOccurrence.course_id == course.id))).scalars().all()
    if occ_ids:
        await db.execute(delete(Enrollment).where(Enrollment.occurrence_id.in_(occ_ids)))
        await db.execute(delete(ClassOccurrence).where(ClassOccurrence.id.in_(occ_ids)))
    await db.execute(delete(Course).where(Course.id == course.id))
    await db.commit()
    return list(quiz_ids)


async def _make_course(email: str) -> dict:
    async with AsyncSessionLocal() as db:
        await _clean(db)
        student = await db.scalar(select(Student).join(User, User.id == Student.user_id).where(User.email == email))
        if student is None:
            sys.exit(f"No SmartClass student with email {email}. Sign them in once first.")
        lec = await db.scalar(
            select(Lecturer).join(User, User.id == Lecturer.user_id)
            .where(User.status == "active", User.role == "lecturer").order_by(Lecturer.id).limit(1))
        if lec is None:
            sys.exit("No active lecturer to own the quiz. Run scripts/seed.py first.")
        course = Course(code=COURSE_CODE, name=COURSE_NAME)
        db.add(course)
        await db.flush()
        occ = ClassOccurrence(course_id=course.id, type="LECTURE", room="E2E Room", lecturer_id=lec.id)
        db.add(occ)
        await db.flush()
        db.add(Enrollment(student_id=student.id, occurrence_id=occ.id))
        await db.commit()
        return {"course_id": course.id, "lecturer_user_id": lec.user_id,
                "tomorrow": (quiz_store.clock() + timedelta(days=1)).replace(hour=9, minute=0, second=0,
                                                                             microsecond=0).isoformat()}


def _publish(c: httpx.Client, lecturer: dict, body: dict, questions: list[dict]) -> int:
    r = c.post("/lecturer/quizzes", json={"closes_at": "2099-12-31T23:59:00+08:00", **body}, headers=lecturer)
    r.raise_for_status()
    qid = r.json()["id"]
    ids = []
    for q in questions:
        r = c.post(f"/lecturer/quizzes/{qid}/questions", json=q, headers=lecturer)
        r.raise_for_status()
        ids.append(r.json()["questions"][-1]["id"])
    c.put(f"/lecturer/quizzes/{qid}/questions/approval", json={"question_ids": ids, "approved": True},
          headers=lecturer).raise_for_status()
    c.post(f"/lecturer/quizzes/{qid}/publish", headers=lecturer).raise_for_status()
    return qid


def setup(email: str, api: str) -> None:
    m = asyncio.run(_run(_make_course(email)))
    lecturer = {"Authorization": f"Bearer {create_access_token(m['lecturer_user_id'], 'lecturer')}"}
    with httpx.Client(base_url=api, timeout=15) as c:
        timed = _publish(c, lecturer, {
            "course_id": m["course_id"], "title": TIMED_TITLE, "type": "graded", "timer_mode": "quiz",
            "timer_seconds": QUIZ_SECONDS, "shuffle": False, "release": "manual",
        }, QUESTIONS)
        upcoming = _publish(c, lecturer, {
            "course_id": m["course_id"], "title": UPCOMING_TITLE, "type": "graded", "timer_mode": "quiz",
            "timer_seconds": 600, "opens_at": m["tomorrow"], "shuffle": False, "release": "manual",
        }, QUESTIONS[:1])
    with open(MARKER, "w") as f:
        json.dump({"timed_quiz_id": timed, "upcoming_quiz_id": upcoming,
                   "lecturer_user_id": m["lecturer_user_id"]}, f)
    print(f"{COURSE_CODE}: published quiz {timed} ({QUIZ_SECONDS} s) and upcoming quiz {upcoming} for {email}")


def _wait(what: str, check, deadline: float, every: float = 1.5):
    while time.monotonic() < deadline:
        got = check()
        if got:
            return got
        time.sleep(every)
    sys.exit(f"actor: timed out waiting for {what}")


def actor(api: str) -> None:
    with open(MARKER) as f:
        m = json.load(f)
    qid = m["timed_quiz_id"]
    lecturer = {"Authorization": f"Bearer {create_access_token(m['lecturer_user_id'], 'lecturer')}"}
    deadline = time.monotonic() + ACTOR_TIMEOUT_SECONDS
    with httpx.Client(base_url=api, timeout=15) as c:
        def submitted():
            r = c.get(f"/lecturer/quizzes/{qid}/results", headers=lecturer).json()
            return any(s["status"] == "submitted" for s in r["submissions"])
        _wait("the student's submitted attempt", submitted, deadline)
        print("actor: attempt submitted", flush=True)

        answers = c.get(f"/lecturer/quizzes/{qid}/short-answers", headers=lecturer).json()["answers"]
        for a in answers:
            c.put(f"/lecturer/quizzes/{qid}/short-answers/{a['id']}/score",
                  json={"score": 1, "feedback": FEEDBACK}, headers=lecturer).raise_for_status()
        print(f"actor: scored {len(answers)} short answer(s)", flush=True)
        c.post(f"/lecturer/quizzes/{qid}/close", headers=lecturer).raise_for_status()
        c.put(f"/lecturer/quizzes/{qid}/release", json={"marks": True, "answers": True},
              headers=lecturer).raise_for_status()
        print("actor: quiz closed, marks and answers released", flush=True)


async def teardown() -> None:
    async with AsyncSessionLocal() as db:
        ids = await _clean(db)
    if os.path.exists(MARKER):
        os.remove(MARKER)
    print(f"removed {COURSE_CODE} and its quizzes {ids}")


async def _run(coro):
    try:
        return await coro
    finally:
        await engine.dispose()  # before the loop closes, or Windows prints "Event loop is closed"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[1])
    parser.add_argument("action", choices=["setup", "actor", "teardown"])
    parser.add_argument("--student", default="student4@example.com", help="the student's SmartClass email")
    parser.add_argument("--api", default=os.environ.get("E2E_API_URL", "http://127.0.0.1:8000"))
    args = parser.parse_args()
    if args.action == "setup":
        setup(args.student, args.api)
    elif args.action == "actor":
        actor(args.api)
    else:
        asyncio.run(_run(teardown()))
