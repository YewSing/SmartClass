"""
Test data for the lecturer analytics E2E flow (mobile/lecturer/e2e-web/analytics.spec.js).

    python scripts/e2e_analytics.py seed      --api http://127.0.0.1:8001
    python scripts/e2e_analytics.py teardown

`seed` builds its own course COURSE (an unscheduled lecture taught by devlecturer, so no session job ever
starts it) with four E2E students (STUDENTS; the accounts are kept between runs and reused). It adds four
closed class sessions in the last four weeks with the attendance in PLAN and M5 interaction events in
EVENTS, the same rows M3 and M5 write. A graded quiz QUIZ_TITLE is published, taken (SCORES) and closed
through the real lecturer and student API. Then the at-risk evaluation runs once for the course, so the at-risk
list holds: Aina low attendance (66.7%), Bala low attendance (25%) and 3 consecutive absences, Chong a
participation drop; Devi is fine. It prints one JSON line `{"course_id", "occurrence_id", "students":
[{"student_id", "name", "matric_no"}]}`.

`teardown` removes the course with everything in it (sessions, records, interaction rows, the quiz, alerts,
thresholds) and the notifications the run made. Audit-log rows are kept (append-only); the E2E student
accounts are kept for the next run. Nothing reaches Moodle. Run from backend/ against the dev database.
"""
import argparse
import asyncio
import json
import os
import sys
from datetime import date, datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx
from sqlalchemy import delete, select

from app.core.database import AsyncSessionLocal, engine, run_after_commit
from app.core.security import create_access_token, hash_password
from app.models.attendance import AttendanceRecord
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.interaction import InteractionEvent
from app.models.notification import Notification
from app.models.quiz import Quiz
from app.models.session import AttendanceSession
from app.models.user import Lecturer, Student, User
from app.services.analytics import alerts

COURSE = ("E2E701", "E2E Analytics Course")
LECTURER_EMAIL = "devlecturer@um.edu.my"
STUDENTS = [("E2E Analytics Aina", "E2EA0001"), ("E2E Analytics Bala", "E2EA0002"),
            ("E2E Analytics Chong", "E2EA0003"), ("E2E Analytics Devi", "E2EA0004")]
# Attendance per week (oldest first), one status per student in STUDENTS order
PLAN = [("present", "present", "present", "present"),
        ("late", "absent", "present", "present"),
        ("excused", "absent", "present", "present"),
        ("absent", "absent", "present", "present")]
# Interaction per week: (student index, event type, anonymous)
EVENTS = [
    [(2, "poll_voted", False), (2, "reaction", False), (2, "question_asked", False),
     (3, "poll_voted", False), (3, "reaction", False), (3, "question_asked", True)],
    [(2, "poll_voted", False), (2, "reaction", False), (3, "poll_voted", False), (0, "reaction", False)],
    [(3, "poll_voted", False), (3, "reaction", False)],
    [(3, "poll_voted", False), (3, "reaction", False)],
]
QUIZ_TITLE = "E2E Analytics quiz"
QUESTIONS = [
    {"type": "mcq", "text": f"E2E analytics: question {n}?", "options": ["Right", "Wrong A", "Wrong B"],
     "answer": 0, "topic": "Sorting", "explanation": "The first option is right."} for n in (1, 2, 3)]
SCORES = [3, 1, 2, 3]          # right answers per student (of 3)


async def _remove(db) -> None:
    course = await db.scalar(select(Course).where(Course.code == COURSE[0]))
    if course is None:
        return
    occ_ids = (await db.execute(select(ClassOccurrence.id).where(ClassOccurrence.course_id == course.id))).scalars().all()
    quiz_ids = (await db.execute(select(Quiz.id).where(Quiz.course_id == course.id))).scalars().all()
    links = [f"/analytics/courses/{course.id}"] + [link for q in quiz_ids for link in (f"/quizzes/{q}",
                                                                                       f"/quizzes/{q}/result")]
    await db.execute(delete(Notification).where(Notification.link.in_(links)))
    if quiz_ids:
        await db.execute(delete(Quiz).where(Quiz.id.in_(quiz_ids)))
    if occ_ids:
        sess_ids = select(AttendanceSession.id).where(AttendanceSession.occurrence_id.in_(occ_ids))
        await db.execute(delete(AttendanceRecord).where(AttendanceRecord.session_id.in_(sess_ids)))
        await db.execute(delete(AttendanceSession).where(AttendanceSession.occurrence_id.in_(occ_ids)))
        await db.execute(delete(Enrollment).where(Enrollment.occurrence_id.in_(occ_ids)))
        await db.execute(delete(ClassOccurrence).where(ClassOccurrence.id.in_(occ_ids)))
    await db.execute(delete(Course).where(Course.id == course.id))   # m7 rows go with it (ON DELETE CASCADE)
    await db.commit()


async def _student(db, name: str, matric: str) -> tuple[Student, User]:
    st = await db.scalar(select(Student).where(Student.matric_no == matric))
    if st is not None:
        return st, await db.get(User, st.user_id)
    u = User(email=f"{matric.lower()}@siswa.um.edu.my", password_hash=hash_password(os.urandom(16).hex()),
             role="student", name=name, status="active")
    db.add(u)
    await db.flush()
    st = Student(user_id=u.id, matric_no=matric, programme="Software Engineering")
    db.add(st)
    await db.flush()
    return st, u


async def _build() -> dict:
    async with AsyncSessionLocal() as db:
        await _remove(db)
        lec = await db.scalar(select(Lecturer).join(User, User.id == Lecturer.user_id)
                              .where(User.email == LECTURER_EMAIL))
        if lec is None:
            sys.exit(f"No lecturer {LECTURER_EMAIL}. Run scripts/seed.py first.")
        course = Course(code=COURSE[0], name=COURSE[1])
        db.add(course)
        await db.flush()
        occ = ClassOccurrence(course_id=course.id, type="LECTURE", lecturer_id=lec.id, room="E2E-ROOM")
        db.add(occ)
        await db.flush()
        people = [await _student(db, name, matric) for name, matric in STUDENTS]
        db.add_all([Enrollment(student_id=st.id, occurrence_id=occ.id) for st, _ in people])

        today = date.today()
        for week, (statuses, events) in enumerate(zip(PLAN, EVENTS, strict=True)):
            day = today - timedelta(days=7 * (len(PLAN) - week))
            start = datetime(day.year, day.month, day.day, 9, 0)
            sess = AttendanceSession(occurrence_id=occ.id, lecturer_id=lec.id, status="closed", source="manual",
                                     class_date=day, opened_at=start, starts_at=start,
                                     ends_at=start + timedelta(hours=2), closed_at=start + timedelta(hours=2))
            db.add(sess)
            await db.flush()
            for (st, _), status in zip(people, statuses, strict=True):
                db.add(AttendanceRecord(session_id=sess.id, student_id=st.id, status=status,
                                        detected_at=start if status in ("present", "late") else None))
            db.add_all([InteractionEvent(attendance_session_id=sess.id, student_id=people[i][0].id, type=kind,
                                         anonymous=anon, ref_id=n + 1, created_at=start + timedelta(minutes=10 + n))
                        for n, (i, kind, anon) in enumerate(events)])
        await db.commit()
        return {"course_id": course.id, "occurrence_id": occ.id, "lecturer_user_id": lec.user_id,
                "students": [{"student_id": st.id, "name": u.name, "matric_no": st.matric_no,
                              "token": create_access_token(u.id, "student")} for st, u in people]}


def _quiz(api: str, m: dict) -> None:
    lecturer = {"Authorization": f"Bearer {create_access_token(m['lecturer_user_id'], 'lecturer')}"}
    with httpx.Client(base_url=api, timeout=15) as c:
        r = c.post("/lecturer/quizzes", json={
            "closes_at": "2099-12-31T23:59:00+08:00",
            "course_id": m["course_id"], "title": QUIZ_TITLE, "type": "graded", "timer_mode": "quiz",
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
        for student, right in zip(m["students"], SCORES, strict=True):
            me = {"Authorization": f"Bearer {student['token']}"}
            base = f"/student/me/quizzes/{qid}/attempt"
            r = c.post(base, headers=me)
            r.raise_for_status()
            for n, q in enumerate(r.json()["questions"]):
                said = "Right" if n < right else "Wrong A"
                c.put(f"{base}/answers/{q['id']}", headers=me, json={
                    "option_index": next(o["index"] for o in q["options"] if o["text"] == said)}).raise_for_status()
            c.post(f"{base}/submit", headers=me).raise_for_status()
        c.post(f"/lecturer/quizzes/{qid}/close", headers=lecturer).raise_for_status()


async def _evaluate(course_id: int) -> None:
    async with AsyncSessionLocal() as db:
        await alerts.evaluate_course(db, course_id)
        await db.commit()
        await run_after_commit(db)


async def _student_notes(m: dict) -> None:
    """The quiz's notifications to the E2E students (their accounts are kept, their feeds emptied)."""
    async with AsyncSessionLocal() as db:
        ids = (await db.execute(select(Student.user_id).where(
            Student.id.in_([s["student_id"] for s in m["students"]])))).scalars().all()
        await db.execute(delete(Notification).where(Notification.user_id.in_(ids)))
        await db.commit()


async def _run(coro):
    try:
        return await coro
    finally:
        await engine.dispose()  # before the loop closes, or Windows prints "Event loop is closed"


def seed(api: str) -> None:
    m = asyncio.run(_run(_build()))
    _quiz(api, m)

    async def after():
        await _evaluate(m["course_id"])
        await _student_notes(m)

    asyncio.run(_run(after()))
    print(json.dumps({"course_id": m["course_id"], "occurrence_id": m["occurrence_id"],
                      "students": [{k: s[k] for k in ("student_id", "name", "matric_no")} for s in m["students"]]}))


async def teardown() -> None:
    async with AsyncSessionLocal() as db:
        await _remove(db)
    print(f"removed the E2E analytics course {COURSE[0]}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Test data for the lecturer analytics E2E flow.")
    parser.add_argument("action", choices=["seed", "teardown"])
    parser.add_argument("--api", default=os.environ.get("E2E_API_URL", "http://127.0.0.1:8000"))
    args = parser.parse_args()
    if args.action == "seed":
        seed(args.api)
    else:
        asyncio.run(_run(teardown()))
