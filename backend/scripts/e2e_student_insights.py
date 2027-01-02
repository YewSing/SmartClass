"""
Test data for the student insights E2E flow (mobile/student/e2e/insights.yaml).

    python scripts/e2e_student_insights.py setup    [--student student4@example.com] [--api http://127.0.0.1:8000]
    python scripts/e2e_student_insights.py teardown

`setup` (which runs teardown first) makes two local courses and enrols the student in one lecture of each:
- COURSE (E2E067): four closed class sessions in the last four weeks with the student's attendance in PLAN
  (present, late, absent, present: 75%, enough data) and the M5 interaction events in EVENTS (the same rows M5
  writes; one anonymous question that must not count). A graded quiz QUIZ_TITLE (three questions on topic
  "Sorting") is published, taken (two right), closed and its marks released through the real lecturer and
  student API, so it is one released result: average "not enough data", topic Sorting 67%.
- NEW_COURSE (E2E068): no sessions and no quizzes, so every indicator reads "not enough data".

`teardown` removes both courses with everything in them (sessions, records, interaction rows, the quiz,
alerts) and the notifications that link to them. Audit-log rows are kept (append-only). The courses have no
Moodle id, so nothing reaches Moodle. Access tokens are made in memory, never written to disk.
Run from backend/ against the dev database (DATABASE_URL in .env).
"""
import argparse
import asyncio
import os
import sys
from datetime import date, datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx
from sqlalchemy import delete, select

from app.core.database import AsyncSessionLocal, engine
from app.core.security import create_access_token
from app.models.attendance import AttendanceRecord
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.interaction import InteractionEvent
from app.models.notification import Notification
from app.models.quiz import Quiz
from app.models.session import AttendanceSession
from app.models.user import Lecturer, Student, User

COURSE = ("E2E067", "E2E Insights Course")
NEW_COURSE = ("E2E068", "E2E Insights New Course")
PLAN = ["present", "late", "absent", "present"]             # the student's attendance, oldest week first
# The student's interaction per week: (event type, anonymous)
EVENTS = [[("poll_voted", False), ("question_asked", False)],
          [("reaction", False), ("question_asked", True)],   # anonymous: never counted per student (FR-713)
          [],
          [("poll_voted", False)]]
QUIZ_TITLE = "E2E Insights quiz"
QUESTIONS = [
    {"type": "mcq", "text": f"E2E insights: question {n}?", "options": ["Right", "Wrong A", "Wrong B"],
     "answer": 0, "topic": "Sorting", "explanation": "The first option is right."} for n in (1, 2, 3)]
RIGHT = 2                                                   # right answers of 3


async def _remove(db) -> None:
    for code, _ in (COURSE, NEW_COURSE):
        course = await db.scalar(select(Course).where(Course.code == code))
        if course is None:
            continue
        occ_ids = (await db.execute(select(ClassOccurrence.id).where(ClassOccurrence.course_id == course.id))).scalars().all()
        quiz_ids = (await db.execute(select(Quiz.id).where(Quiz.course_id == course.id))).scalars().all()
        links = [f"/analytics/courses/{course.id}"] + [link for q in quiz_ids
                                                       for link in (f"/quizzes/{q}", f"/quizzes/{q}/result")]
        await db.execute(delete(Notification).where(Notification.link.in_(links)))
        if quiz_ids:
            await db.execute(delete(Quiz).where(Quiz.id.in_(quiz_ids)))
        if occ_ids:
            sess_ids = select(AttendanceSession.id).where(AttendanceSession.occurrence_id.in_(occ_ids))
            await db.execute(delete(InteractionEvent).where(InteractionEvent.attendance_session_id.in_(sess_ids)))
            await db.execute(delete(AttendanceRecord).where(AttendanceRecord.session_id.in_(sess_ids)))
            await db.execute(delete(AttendanceSession).where(AttendanceSession.occurrence_id.in_(occ_ids)))
            await db.execute(delete(Enrollment).where(Enrollment.occurrence_id.in_(occ_ids)))
            await db.execute(delete(ClassOccurrence).where(ClassOccurrence.id.in_(occ_ids)))
        await db.execute(delete(Course).where(Course.id == course.id))   # m7 rows go with it (ON DELETE CASCADE)
    await db.commit()


async def _build(email: str) -> dict:
    async with AsyncSessionLocal() as db:
        await _remove(db)
        student = await db.scalar(select(Student).join(User, User.id == Student.user_id).where(User.email == email))
        if student is None:
            sys.exit(f"No SmartClass student with email {email}. Sign them in once first.")
        lec = await db.scalar(
            select(Lecturer).join(User, User.id == Lecturer.user_id)
            .where(User.status == "active", User.role == "lecturer").order_by(Lecturer.id).limit(1))
        if lec is None:
            sys.exit("No active lecturer to own the courses. Run scripts/seed.py first.")
        occs = {}
        for code, name in (COURSE, NEW_COURSE):
            course = Course(code=code, name=name)
            db.add(course)
            await db.flush()
            occ = ClassOccurrence(course_id=course.id, type="LECTURE", lecturer_id=lec.id, room="E2E Room")
            db.add(occ)
            await db.flush()
            db.add(Enrollment(student_id=student.id, occurrence_id=occ.id))
            occs[code] = occ

        today = date.today()
        for week, (status, events) in enumerate(zip(PLAN, EVENTS, strict=True)):
            day = today - timedelta(days=7 * (len(PLAN) - week))
            start = datetime(day.year, day.month, day.day, 9, 0)
            sess = AttendanceSession(occurrence_id=occs[COURSE[0]].id, lecturer_id=lec.id, status="closed",
                                     source="manual", class_date=day, opened_at=start, starts_at=start,
                                     ends_at=start + timedelta(hours=2), closed_at=start + timedelta(hours=2))
            db.add(sess)
            await db.flush()
            db.add(AttendanceRecord(session_id=sess.id, student_id=student.id, status=status,
                                    detected_at=start if status in ("present", "late") else None))
            db.add_all([InteractionEvent(attendance_session_id=sess.id, student_id=student.id, type=kind,
                                         anonymous=anon, ref_id=n + 1, created_at=start + timedelta(minutes=10 + n))
                        for n, (kind, anon) in enumerate(events)])
        await db.commit()
        course_id = occs[COURSE[0]].course_id
        return {"course_id": course_id, "lecturer": create_access_token(lec.user_id, "lecturer"),
                "student": create_access_token(student.user_id, "student")}


def _quiz(api: str, m: dict) -> None:
    lecturer = {"Authorization": f"Bearer {m['lecturer']}"}
    me = {"Authorization": f"Bearer {m['student']}"}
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
        base = f"/student/me/quizzes/{qid}/attempt"
        r = c.post(base, headers=me)
        r.raise_for_status()
        for n, q in enumerate(r.json()["questions"]):
            said = "Right" if n < RIGHT else "Wrong A"
            c.put(f"{base}/answers/{q['id']}", headers=me, json={
                "option_index": next(o["index"] for o in q["options"] if o["text"] == said)}).raise_for_status()
        c.post(f"{base}/submit", headers=me).raise_for_status()
        c.post(f"/lecturer/quizzes/{qid}/close", headers=lecturer).raise_for_status()
        c.put(f"/lecturer/quizzes/{qid}/release", json={"marks": True, "answers": True},
              headers=lecturer).raise_for_status()
        r = c.get("/student/me/insights", params={"course_id": m["course_id"]}, headers=me)
        r.raise_for_status()
        ins = r.json()
        assert ins["attendance"]["rate"] == 75.0, ins["attendance"]
        assert ins["graded"]["quizzes"] == 1, ins["graded"]


async def _run(coro):
    try:
        return await coro
    finally:
        await engine.dispose()  # before the loop closes, or Windows prints "Event loop is closed"


def setup(email: str, api: str) -> None:
    m = asyncio.run(_run(_build(email)))
    _quiz(api, m)
    print(f"E2E insights courses {COURSE[0]} and {NEW_COURSE[0]} ready for {email}")


async def teardown() -> None:
    async with AsyncSessionLocal() as db:
        await _remove(db)
    print(f"removed the E2E insights courses {COURSE[0]} and {NEW_COURSE[0]}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Test data for the student insights E2E flow.")
    parser.add_argument("action", choices=["setup", "teardown"])
    parser.add_argument("--student", default="student4@example.com")
    parser.add_argument("--api", default=os.environ.get("E2E_API_URL", "http://127.0.0.1:8000"))
    args = parser.parse_args()
    if args.action == "setup":
        setup(args.student, args.api)
    else:
        asyncio.run(_run(teardown()))
