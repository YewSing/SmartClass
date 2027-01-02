"""
Test data for the live game E2E flows.

    python scripts/e2e_game.py seed      --course WIA0000 [--students 3] --api http://127.0.0.1:8001
    python scripts/e2e_game.py teardown  --course WIA0000
    python scripts/e2e_game.py setup-student [--student student4@example.com] [--api http://127.0.0.1:8000]
    python scripts/e2e_game.py actor     [--api http://127.0.0.1:8000]
    python scripts/e2e_game.py teardown-student

Lecturer web (`mobile/lecturer/e2e-web/quiz-game.spec.js`): `seed` publishes the game quiz GAME_TITLE
(QUESTIONS, no shuffle, speed bonus on, QUESTION_SECONDS per question) in the course through the real
lecturer API, and prints one JSON line `{"quiz_id", "students": [{"name", "token"}]}` with short-lived
access tokens of active students enrolled in the course, so the spec can join and answer as them through
the real API while the lecturer hosts in the browser. Tokens are printed only to the caller and never
written to disk. `teardown` removes every GAME_TITLE quiz of the course (its game, attempts, answers and
players' points go with it) and the notifications that link to it (`quiz.published`, `game.started`).

Student phone (`mobile/student/e2e/quiz-game.yaml`): `setup-student` makes a local course STUDENT_COURSE
with one lecture, enrols the student and publishes the same game; `actor` (in the background while the
flow runs) then plays the lecturer: starts the game, waits for the student to join, releases each
question, waits for the student's answer, reveals it, and ends the game after the last one.
`teardown-student` (also run first by `setup-student`) removes the course with its quizzes, the
notifications that link to them, its class and the enrolment.

Audit-log rows are kept (append-only). Nothing reaches Moodle. Run from backend/ against the dev
database (DATABASE_URL in .env).
"""
import argparse
import asyncio
import json
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx
from sqlalchemy import delete, select

from app.core.database import AsyncSessionLocal, engine
from app.core.security import create_access_token
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.notification import Notification
from app.models.quiz import Quiz
from app.models.user import Lecturer, Student, User

GAME_TITLE = "E2E Live game"
STUDENT_COURSE = "E2E052"
STUDENT_COURSE_NAME = "E2E Game Course"
MARKER = os.path.join(tempfile.gettempdir(), "smartclass-e2e-game.json")
QUESTION_SECONDS = 60          # long enough that the hosts' own "Show answer" ends each question
QUESTIONS = [
    {"type": "mcq", "text": "E2E game: Which technique tests the edges of a range?",
     "options": ["Boundary value analysis", "Regression testing", "Smoke testing"], "answer": 0,
     "topic": "Test design", "explanation": "Boundary value analysis picks values at the edges."},
    {"type": "mcq", "text": "E2E game: Which technique splits inputs into classes that behave the same?",
     "options": ["Mutation testing", "Equivalence partitioning", "Pair testing"], "answer": 1,
     "topic": "Test design", "explanation": "Equivalence partitioning groups inputs into classes."},
    {"type": "mcq", "text": "E2E game: Which level tests one unit on its own?",
     "options": ["System testing", "Acceptance testing", "Unit testing"], "answer": 2,
     "topic": "Test levels", "explanation": "Unit testing checks one unit in isolation."},
]
ACTOR_TIMEOUT_SECONDS = 15 * 60
REVEAL_PAUSE_SECONDS = 15      # the reveal stays on the phone this long before the next question
ANSWER_PAUSE_SECONDS = 20      # the sent answer stays on the phone this long before the reveal (a slow
                               # emulator needs a few seconds to check it before it turns into right/wrong)


def _links(quiz_ids) -> list[str]:
    return [link for i in quiz_ids for link in (f"/quizzes/{i}", f"/quizzes/{i}/game", f"/quizzes/{i}/result")]


async def _remove_quizzes(db, quiz_ids) -> None:
    if quiz_ids:
        await db.execute(delete(Notification).where(Notification.link.in_(_links(quiz_ids))))
        await db.execute(delete(Quiz).where(Quiz.id.in_(quiz_ids)))


async def _course(db, code: str) -> Course:
    course = await db.scalar(select(Course).where(Course.code == code))
    if course is None:
        sys.exit(f"No course {code}. Run scripts/seed.py first.")
    return course


def _publish(c: httpx.Client, lecturer: dict, course_id: int) -> int:
    r = c.post("/lecturer/quizzes", json={
        "closes_at": "2099-12-31T23:59:00+08:00",
        "course_id": course_id, "title": GAME_TITLE, "type": "game", "timer_mode": "question",
        "timer_seconds": QUESTION_SECONDS, "shuffle": False, "speed_bonus": True}, headers=lecturer)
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


# ── lecturer web ─────────────────────────────────────────────────────────────

async def _seed_data(code: str, n_students: int) -> dict:
    async with AsyncSessionLocal() as db:
        course = await _course(db, code)
        await _remove_quizzes(db, (await db.execute(select(Quiz.id).where(
            Quiz.course_id == course.id, Quiz.title == GAME_TITLE))).scalars().all())
        await db.commit()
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
            .group_by(User.id, User.role, User.name, Student.id).order_by(Student.id).limit(n_students))).all()
        if len(rows) < 2:
            sys.exit(f"{code} needs at least 2 active enrolled students (has {len(rows)}).")
        return {"course_id": course.id, "lecturer_user_id": lecturer_user,
                "students": [{"name": name, "token": create_access_token(uid, role)} for uid, role, name in rows]}


def seed(code: str, n_students: int, api: str) -> None:
    m = asyncio.run(_run(_seed_data(code, n_students)))
    lecturer = {"Authorization": f"Bearer {create_access_token(m['lecturer_user_id'], 'lecturer')}"}
    with httpx.Client(base_url=api, timeout=15) as c:
        quiz_id = _publish(c, lecturer, m["course_id"])
    print(json.dumps({"quiz_id": quiz_id, "students": m["students"]}))


async def teardown(code: str) -> None:
    async with AsyncSessionLocal() as db:
        course = await _course(db, code)
        ids = (await db.execute(select(Quiz.id).where(
            Quiz.course_id == course.id, Quiz.title == GAME_TITLE))).scalars().all()
        await _remove_quizzes(db, ids)
        await db.commit()
    print(f"removed the E2E game quizzes {list(ids)} of {code}")


# ── student phone ────────────────────────────────────────────────────────────

async def _clean_student_course(db) -> list[int]:
    course = await db.scalar(select(Course).where(Course.code == STUDENT_COURSE))
    if course is None:
        return []
    quiz_ids = (await db.execute(select(Quiz.id).where(Quiz.course_id == course.id))).scalars().all()
    await _remove_quizzes(db, quiz_ids)
    occ_ids = (await db.execute(select(ClassOccurrence.id).where(ClassOccurrence.course_id == course.id))).scalars().all()
    if occ_ids:
        await db.execute(delete(Enrollment).where(Enrollment.occurrence_id.in_(occ_ids)))
        await db.execute(delete(ClassOccurrence).where(ClassOccurrence.id.in_(occ_ids)))
    await db.execute(delete(Course).where(Course.id == course.id))
    await db.commit()
    return list(quiz_ids)


async def _make_student_course(email: str) -> dict:
    async with AsyncSessionLocal() as db:
        await _clean_student_course(db)
        student = await db.scalar(select(Student).join(User, User.id == Student.user_id).where(User.email == email))
        if student is None:
            sys.exit(f"No SmartClass student with email {email}. Sign them in once first.")
        lec = await db.scalar(
            select(Lecturer).join(User, User.id == Lecturer.user_id)
            .where(User.status == "active", User.role == "lecturer").order_by(Lecturer.id).limit(1))
        if lec is None:
            sys.exit("No active lecturer to run the game. Run scripts/seed.py first.")
        course = Course(code=STUDENT_COURSE, name=STUDENT_COURSE_NAME)
        db.add(course)
        await db.flush()
        occ = ClassOccurrence(course_id=course.id, type="LECTURE", room="E2E Room", lecturer_id=lec.id)
        db.add(occ)
        await db.flush()
        db.add(Enrollment(student_id=student.id, occurrence_id=occ.id))
        await db.commit()
        return {"course_id": course.id, "lecturer_user_id": lec.user_id}


def setup_student(email: str, api: str) -> None:
    m = asyncio.run(_run(_make_student_course(email)))
    lecturer = {"Authorization": f"Bearer {create_access_token(m['lecturer_user_id'], 'lecturer')}"}
    with httpx.Client(base_url=api, timeout=15) as c:
        quiz_id = _publish(c, lecturer, m["course_id"])
    with open(MARKER, "w") as f:
        json.dump({"quiz_id": quiz_id, "lecturer_user_id": m["lecturer_user_id"]}, f)
    print(f"{STUDENT_COURSE}: published game {quiz_id} for {email}")


def _wait(what: str, check, deadline: float, every: float = 1.0):
    while time.monotonic() < deadline:
        got = check()
        if got:
            return got
        time.sleep(every)
    sys.exit(f"actor: timed out waiting for {what}")


def actor(api: str) -> None:
    with open(MARKER) as f:
        m = json.load(f)
    qid = m["quiz_id"]
    lecturer = {"Authorization": f"Bearer {create_access_token(m['lecturer_user_id'], 'lecturer')}"}
    deadline = time.monotonic() + ACTOR_TIMEOUT_SECONDS
    base = f"/lecturer/quizzes/{qid}/game"
    with httpx.Client(base_url=api, timeout=15) as c:
        def state():
            r = c.get(base, headers=lecturer)
            if r.is_error:      # e.g. 403 once the flow failed and teardown removed the course
                sys.exit(f"actor: reading the game failed ({r.status_code}: {r.text[:200]})")
            return r.json()

        c.post(base, headers=lecturer).raise_for_status()
        print("actor: game started", flush=True)
        _wait("the student to join", lambda: state()["player_count"] >= 1, deadline)
        print("actor: student joined", flush=True)
        for number in range(1, len(QUESTIONS) + 1):
            time.sleep(2)
            c.post(f"{base}/release", json={"number": number}, headers=lecturer).raise_for_status()
            _wait(f"an answer to question {number}", lambda: state()["answered_count"] >= 1, deadline)
            time.sleep(ANSWER_PAUSE_SECONDS)
            c.post(f"{base}/reveal", json={"number": number}, headers=lecturer).raise_for_status()
            print(f"actor: question {number} answered and revealed", flush=True)
            time.sleep(REVEAL_PAUSE_SECONDS)
        c.post(f"{base}/end", headers=lecturer).raise_for_status()
        print("actor: game ended", flush=True)


async def teardown_student() -> None:
    async with AsyncSessionLocal() as db:
        ids = await _clean_student_course(db)
    if os.path.exists(MARKER):
        os.remove(MARKER)
    print(f"removed {STUDENT_COURSE} and its quizzes {ids}")


async def _run(coro):
    try:
        return await coro
    finally:
        await engine.dispose()  # before the loop closes, or Windows prints "Event loop is closed"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Test data for the live game E2E flows.")
    parser.add_argument("action", choices=["seed", "teardown", "setup-student", "actor", "teardown-student"])
    parser.add_argument("--course", default="WIA0000")
    parser.add_argument("--students", type=int, default=3)
    parser.add_argument("--student", default="student4@example.com", help="the student's SmartClass email")
    parser.add_argument("--api", default=os.environ.get("E2E_API_URL", "http://127.0.0.1:8000"))
    args = parser.parse_args()
    if args.action == "seed":
        seed(args.course, args.students, args.api)
    elif args.action == "teardown":
        asyncio.run(_run(teardown(args.course)))
    elif args.action == "setup-student":
        setup_student(args.student, args.api)
    elif args.action == "actor":
        actor(args.api)
    else:
        asyncio.run(_run(teardown_student()))
