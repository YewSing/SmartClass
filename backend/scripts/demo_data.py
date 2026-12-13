"""
Demo data for Shino's screens (dashboards, interaction, quizzes, analytics, insights) in the dev database.

    python scripts/demo_data.py seed      [--students student1@example.com,student2@example.com,...]
    python scripts/demo_data.py clean

`seed` builds its own course COURSE taught by devlecturer@um.edu.my, with a lecture (Mon 10:00-12:00) and a
tutorial (Thu 14:00-16:00), and enrols the dev students (default: every active student account whose email
starts with "student", up to 8). It adds, for the last WEEKS weeks:

- closed class sessions with attendance (each student follows a PROFILE: steady, late often, missing,
  dropping off, ...), never queued for Moodle;
- per class: questions (some anonymous, some answered), a poll with votes, a quick question with answers,
  reactions and "I don't understand" presses, with the M5 event rows the analytics read;
- graded quizzes (closed, marks and answers released) and live games, on broad TOPICS, answered by every
  student by their profile;
- today: a live lecture with an open poll and an open quick question, and a graded quiz open for 3 days
  with an important notification to each student.

Then the at-risk rules run once for the course. Running `seed` again first removes the previous demo.

`clean` removes the course with everything in it (sessions, records, interaction, quizzes, games, alerts,
thresholds) and its notifications (the quiz, at-risk alerts). The student accounts are kept. Nothing reaches Moodle; the course is
not in Moodle, so its SPeCTRUM page says so. The class scheduler may open the demo classes at their times;
`clean` removes those sessions too. Run from backend/ against the dev database.
"""
import argparse
import asyncio
import os
import random
import sys
from datetime import date, datetime, time, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import delete, select

from app.core.database import AsyncSessionLocal, engine, run_after_commit
from app.core.timezone import now_myt
from app.models.attendance import AttendanceRecord
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.interaction import (
    ConfusionPress, InteractionEvent, InteractionSession, Poll, PollOption, PollVote, Question, QuickAnswer,
    QuickQuestion, Reaction,
)
from app.models.notification import Notification
from app.models.quiz import Game, Quiz, QuizAnswer, QuizAttempt, QuizQuestion
from app.models.session import AttendanceSession
from app.models.user import Lecturer, Student, User
from app.services.analytics import alerts

COURSE = ("DEMO301", "Software Engineering Practice (demo)")
LECTURER_EMAIL = "devlecturer@um.edu.my"
WEEKS = 8
LECTURE = ("Mon", time(10, 0), time(12, 0), "DK1")
TUTORIAL = ("Thu", time(14, 0), time(16, 0), "BK2")
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
NOTE_SUBJECT = "demo:"          # subject_key prefix of the demo notifications

# One profile per student, in order: chance present / late / absent per class (the rest excused), quiz
# skill (chance of a right answer) and how active they are in class (0-1). "drop" students attend well,
# then stop in the last three weeks.
PROFILES = [
    {"present": .85, "late": .10, "absent": .03, "skill": .80, "active": .8},
    {"present": .70, "late": .25, "absent": .03, "skill": .65, "active": .5},
    {"present": .90, "late": .05, "absent": .03, "skill": .90, "active": .9},
    {"present": .45, "late": .10, "absent": .40, "skill": .35, "active": .2},
    {"present": .80, "late": .05, "absent": .05, "skill": .55, "active": .6},
    {"present": .85, "late": .05, "absent": .05, "skill": .60, "active": .4, "drop": True},
    {"present": .75, "late": .15, "absent": .05, "skill": .70, "active": .3},
    {"present": .60, "late": .20, "absent": .15, "skill": .45, "active": .1},
]
TOPICS = ["Requirements engineering", "UML modelling", "Design patterns", "Software testing",
          "Agile methods", "Project management"]
# Each topic's difficulty: subtracted from a student's skill
DIFFICULTY = {"Requirements engineering": .05, "UML modelling": .20, "Design patterns": .30,
              "Software testing": .0, "Agile methods": -.10, "Project management": .10}
GRADED = [("Quiz 1: Requirements and UML", ["Requirements engineering", "UML modelling"], 6),
          ("Quiz 2: Design patterns", ["Design patterns", "UML modelling"], 4),
          ("Quiz 3: Testing basics", ["Software testing"], 2)]
GAMES = [("Game: Agile warm-up", ["Agile methods", "Project management"], 5),
         ("Game: Patterns quick fire", ["Design patterns", "Software testing"], 1)]
OPEN_QUIZ = ("Quiz 4: Agile and project management", ["Agile methods", "Project management"])
STUDENT_QUESTIONS = ["Will this be in the final exam?", "Can you explain the difference again?",
                     "Is there a template for the report?", "How detailed should the diagram be?",
                     "Can we use another tool for the assignment?", "What is a good example of this?"]
POLLS = [("Which part was hardest this week?", ["Concepts", "Examples", "Exercises", "None"]),
         ("How confident are you with today's topic?", ["Very", "Somewhat", "Not yet"]),
         ("Which pattern would you use here?", ["Strategy", "Observer", "Factory", "Adapter"])]
QUICK = ["One word for today's class?", "What would you like more of next week?",
         "Name one thing you learned today."]
QUICK_ANSWERS = ["clear", "examples", "more practice", "interesting", "too fast", "diagrams", "good pace"]
REACTIONS = ["thumbs_up", "clear", "too_fast", "too_slow"]


def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _slot_day(week_monday: date, day: str) -> date:
    return week_monday + timedelta(days=DAYS.index(day))


def _status(rng: random.Random, profile: dict, week: int) -> str:
    if profile.get("drop") and week >= WEEKS - 3:
        return "absent"
    x = rng.random()
    if x < profile["present"]:
        return "present"
    if x < profile["present"] + profile["late"]:
        return "late"
    if x < profile["present"] + profile["late"] + profile["absent"]:
        return "absent"
    return "excused"


async def _remove(db) -> None:
    course = await db.scalar(select(Course).where(Course.code == COURSE[0]))
    await db.execute(delete(Notification).where(Notification.subject_key.like(f"{NOTE_SUBJECT}%")))
    if course is None:
        await db.commit()
        return
    occ_ids = (await db.execute(select(ClassOccurrence.id).where(ClassOccurrence.course_id == course.id))).scalars().all()
    quiz_ids = (await db.execute(select(Quiz.id).where(Quiz.course_id == course.id))).scalars().all()
    links = [f"/analytics/courses/{course.id}"] + [link for q in quiz_ids for link in (f"/quizzes/{q}",
                                                                                       f"/quizzes/{q}/result")]
    await db.execute(delete(Notification).where(Notification.link.in_(links)))
    await db.execute(delete(Quiz).where(Quiz.course_id == course.id))          # questions, attempts, games
    if occ_ids:
        sess_ids = select(AttendanceSession.id).where(AttendanceSession.occurrence_id.in_(occ_ids))
        await db.execute(delete(AttendanceRecord).where(AttendanceRecord.session_id.in_(sess_ids)))
        await db.execute(delete(AttendanceSession).where(AttendanceSession.occurrence_id.in_(occ_ids)))
        await db.execute(delete(Enrollment).where(Enrollment.occurrence_id.in_(occ_ids)))
        await db.execute(delete(ClassOccurrence).where(ClassOccurrence.id.in_(occ_ids)))
    await db.execute(delete(Course).where(Course.id == course.id))   # m7 rows go with it (ON DELETE CASCADE)
    await db.commit()


async def _students(db, emails: list[str] | None) -> list[tuple[Student, User]]:
    stmt = select(Student, User).join(User, User.id == Student.user_id).where(User.status == "active")
    if emails:
        stmt = stmt.where(User.email.in_(emails))
    else:
        stmt = stmt.where(User.email.like("student%"))
    rows = (await db.execute(stmt.order_by(User.email))).all()
    if emails:
        order = {e: i for i, e in enumerate(emails)}
        rows.sort(key=lambda r: order[r[1].email])
    return [(s, u) for s, u in rows][:len(PROFILES)]


def _question_text(topic: str, n: int) -> tuple[str, list[str]]:
    return (f"{topic}: which statement is correct? ({n})",
            ["The correct statement", "A common mistake", "A related but wrong idea", "An unrelated idea"])


async def _quiz(db, course: Course, lec_user: User, title: str, kind: str, topics: list[str], when: datetime,
                students: list[tuple[Student, User]], rng: random.Random, *, answered: bool) -> Quiz:
    open_quiz = not answered
    quiz = Quiz(course_id=course.id, created_by_user_id=lec_user.id, title=title, type=kind,
                status="published" if open_quiz else "closed",
                timer_mode="question" if kind == "game" else "quiz",
                timer_seconds=20 if kind == "game" else 900,
                opens_at=when if kind == "graded" else None,
                closes_at=(when + timedelta(days=3)) if kind == "graded" else None,
                shuffle=False, release="manual", release_marks=True, release_answers=True, speed_bonus=True,
                published_at=when, released_at=None if open_quiz else when + timedelta(days=4),
                created_at=when - timedelta(days=1), updated_at=when)
    db.add(quiz)
    await db.flush()
    questions = []
    for i in range(8 if kind == "graded" else 6):
        topic = topics[i % len(topics)]
        text, options = _question_text(topic, i + 1)
        q = QuizQuestion(quiz_id=quiz.id, position=i, type="mcq", text=text, options=options, answer=0,
                         topic=topic, origin="extended", explanation="The first statement is the textbook one.",
                         approved=True, created_at=quiz.created_at, updated_at=quiz.created_at)
        db.add(q)
        questions.append(q)
    await db.flush()
    if kind == "game":
        ended = when + timedelta(minutes=12)
        db.add(Game(quiz_id=quiz.id, started_by_user_id=lec_user.id, phase="ended", position=len(questions) - 1,
                    layout=[{"question_id": q.id} for q in questions], started_at=when, updated_at=ended,
                    ended_at=ended, ended_in="revealed"))
    if not answered:
        return quiz
    for idx, (st, _u) in enumerate(students):
        profile = PROFILES[idx]
        if kind == "game" and rng.random() > 0.6 + profile["active"] * 0.4:
            continue
        start = when + timedelta(hours=rng.randint(1, 40) if kind == "graded" else 0, minutes=rng.randint(0, 5))
        attempt = QuizAttempt(quiz_id=quiz.id, student_id=st.id, status="submitted", started_at=start,
                              ends_at=start + timedelta(minutes=15) if kind == "graded" else None,
                              layout=[{"question_id": q.id, "options": [0, 1, 2, 3]} for q in questions],
                              submitted_at=start + timedelta(minutes=rng.randint(4, 14)))
        db.add(attempt)
        await db.flush()
        for q in questions:
            chance = max(.05, min(.97, profile["skill"] - DIFFICULTY[q.topic]))
            right = rng.random() < chance
            option = 0 if right else rng.randint(1, 3)
            db.add(QuizAnswer(attempt_id=attempt.id, question_id=q.id, option_index=option, correct=right,
                              score=1 if right else 0, answered_at=attempt.submitted_at, graded_by="auto",
                              graded_at=attempt.submitted_at,
                              points_possible=1000 if kind == "game" else None,
                              points=(rng.randint(600, 1000) if right else 0) if kind == "game" else None))
    return quiz


def _event(session_id: int, student_id: int | None, type_: str, at: datetime, ref_id: int | None = None,
           anonymous: bool = False) -> InteractionEvent:
    return InteractionEvent(attendance_session_id=session_id, student_id=student_id, type=type_, ref_id=ref_id,
                            anonymous=anonymous, created_at=at)


async def _interaction(db, session: AttendanceSession, lec_user: User, present: list[tuple[int, Student]],
                       rng: random.Random, *, live: bool) -> None:
    start = session.starts_at
    end = session.ends_at
    db.add(InteractionSession(attendance_session_id=session.id, status="open" if live else "closed",
                              closed_reason=None if live else "class_ended", opened_at=start,
                              closed_at=None if live else end, created_at=start))
    events = []
    for n in range(rng.randint(1, 4)):
        idx, st = rng.choice(present)
        anonymous = rng.random() < .35
        at = start + timedelta(minutes=10 + 15 * n)
        q = Question(attendance_session_id=session.id, student_id=st.id,
                     text=rng.choice(STUDENT_QUESTIONS), anonymous=anonymous,
                     answered_at=None if live or rng.random() < .25 else at + timedelta(minutes=5),
                     pinned=False, hidden=False, created_at=at)
        db.add(q)
        await db.flush()
        events.append(_event(session.id, st.id, "question_asked", at, q.id, anonymous))
    text, options = rng.choice(POLLS)
    poll = Poll(attendance_session_id=session.id, question=text, multiple=False,
                status="open" if live else "closed", show_results=not live, created_by_user_id=lec_user.id,
                created_at=start + timedelta(minutes=20), started_at=start + timedelta(minutes=20),
                closed_at=None if live else start + timedelta(minutes=25))
    db.add(poll)
    await db.flush()
    opts = [PollOption(poll_id=poll.id, position=i, text=t) for i, t in enumerate(options)]
    db.add_all(opts)
    await db.flush()
    quick = QuickQuestion(attendance_session_id=session.id, prompt=rng.choice(QUICK), max_chars=80,
                          status="open" if live else "closed", created_by_user_id=lec_user.id,
                          created_at=start + timedelta(minutes=40),
                          closed_at=None if live else start + timedelta(minutes=45))
    db.add(quick)
    await db.flush()
    for idx, st in present:
        active = PROFILES[idx]["active"]
        if idx == 0 and live:
            continue                     # the first student still has the poll and quick question to do
        if rng.random() < .3 + .7 * active:
            at = poll.started_at + timedelta(seconds=rng.randint(5, 200))
            db.add(PollVote(poll_id=poll.id, option_id=rng.choice(opts).id, student_id=st.id, created_at=at))
            events.append(_event(session.id, st.id, "poll_voted", at, poll.id))
        if rng.random() < .2 + .7 * active:
            at = quick.created_at + timedelta(seconds=rng.randint(10, 240))
            db.add(QuickAnswer(quick_question_id=quick.id, student_id=st.id, text=rng.choice(QUICK_ANSWERS),
                               created_at=at))
            events.append(_event(session.id, st.id, "quick_answered", at, quick.id))
        if rng.random() < active:
            at = start + timedelta(minutes=rng.randint(5, 100))
            db.add(Reaction(attendance_session_id=session.id, student_id=st.id, kind=rng.choice(REACTIONS),
                            created_at=at, ended_at=None if live else at + timedelta(minutes=2)))
            events.append(_event(session.id, st.id, "reaction", at))
        if rng.random() < .25:
            at = start + timedelta(minutes=rng.randint(30, 90))
            db.add(ConfusionPress(attendance_session_id=session.id, student_id=st.id,
                                  topic=rng.choice([None, "Design patterns", "UML modelling"]), created_at=at,
                                  ended_at=None if live else at + timedelta(minutes=3)))
            events.append(_event(session.id, st.id, "confusion", at))
    db.add_all(events)


async def _class_session(db, occ: ClassOccurrence, lecturer: Lecturer, day: date, slot: tuple, *,
                         live: bool = False, now: datetime | None = None) -> AttendanceSession:
    if live:
        starts, ends = now - timedelta(minutes=30), now + timedelta(hours=2)
    else:
        starts, ends = datetime.combine(day, slot[1]), datetime.combine(day, slot[2])
    s = AttendanceSession(occurrence_id=occ.id, lecturer_id=lecturer.id, class_date=day, starts_at=starts,
                          ends_at=ends, opened_at=starts, closed_at=None if live else ends,
                          status="open" if live else "closed", source="manual", moodle_sync_status=None)
    db.add(s)
    await db.flush()
    return s


async def _build(emails: list[str] | None) -> dict:
    rng = random.Random(301)
    now = now_myt().replace(second=0, microsecond=0)
    today = now.date()
    async with AsyncSessionLocal() as db:
        await _remove(db)
        lec_user = await db.scalar(select(User).where(User.email == LECTURER_EMAIL))
        if lec_user is None:
            raise SystemExit(f"{LECTURER_EMAIL} not found; run scripts/seed.py first")
        lecturer = await db.scalar(select(Lecturer).where(Lecturer.user_id == lec_user.id))
        students = await _students(db, emails)
        if not students:
            raise SystemExit("No student accounts found; sign in once as each student, or pass --students")

        course = Course(code=COURSE[0], name=COURSE[1])
        db.add(course)
        await db.flush()
        lecture = ClassOccurrence(course_id=course.id, type="LECTURE", day_of_week=LECTURE[0],
                                  start_time=LECTURE[1].strftime("%H:%M"), end_time=LECTURE[2].strftime("%H:%M"),
                                  room=LECTURE[3], lecturer_id=lecturer.id)
        tutorial = ClassOccurrence(course_id=course.id, type="TUTORIAL", label="Tutorial 1",
                                   day_of_week=TUTORIAL[0], start_time=TUTORIAL[1].strftime("%H:%M"),
                                   end_time=TUTORIAL[2].strftime("%H:%M"), room=TUTORIAL[3],
                                   lecturer_id=lecturer.id)
        db.add_all([lecture, tutorial])
        await db.flush()
        db.add_all([Enrollment(student_id=st.id, occurrence_id=occ.id)
                    for st, _ in students for occ in (lecture, tutorial)])
        await db.flush()

        # past classes, oldest first
        this_monday = _monday(today)
        sessions = 0
        for week in range(WEEKS):
            monday = this_monday - timedelta(weeks=WEEKS - week)
            for occ, slot in ((lecture, LECTURE), (tutorial, TUTORIAL)):
                day = _slot_day(monday, slot[0])
                s = await _class_session(db, occ, lecturer, day, slot)
                sessions += 1
                present = []
                for idx, (st, _u) in enumerate(students):
                    status = _status(rng, PROFILES[idx], week)
                    detected = s.starts_at + timedelta(minutes=rng.randint(0, 8) if status == "present"
                                                       else rng.randint(16, 40))
                    db.add(AttendanceRecord(session_id=s.id, student_id=st.id, status=status,
                                            detected_at=detected if status in ("present", "late") else None))
                    if status in ("present", "late"):
                        present.append((idx, st))
                if present:
                    await _interaction(db, s, lec_user, present, rng, live=False)

        # quizzes and games after the class of their week
        for title, topics, weeks_ago in GRADED:
            when = datetime.combine(_slot_day(this_monday - timedelta(weeks=weeks_ago), "Mon"), time(13, 0))
            await _quiz(db, course, lec_user, title, "graded", topics, when, students, rng, answered=True)
        for title, topics, weeks_ago in GAMES:
            when = datetime.combine(_slot_day(this_monday - timedelta(weeks=weeks_ago), "Thu"), time(15, 0))
            await _quiz(db, course, lec_user, title, "game", topics, when, students, rng, answered=True)
        open_quiz = await _quiz(db, course, lec_user, OPEN_QUIZ[0], "graded", OPEN_QUIZ[1], now - timedelta(hours=2),
                                students, rng, answered=False)

        # today: a live lecture with an open poll and quick question
        live = await _class_session(db, lecture, lecturer, today, LECTURE, live=True, now=now)
        present = []
        for idx, (st, _u) in enumerate(students):
            if idx == 3:
                continue                 # not in class yet
            db.add(AttendanceRecord(session_id=live.id, student_id=st.id, status="present",
                                    detected_at=live.starts_at + timedelta(minutes=idx)))
            present.append((idx, st))
        await _interaction(db, live, lec_user, present, rng, live=True)

        for st, u in students:
            db.add(Notification(user_id=u.id, event="quiz.published", priority="important",
                                title=f"New quiz: {OPEN_QUIZ[0]}", message=f"A new quiz is available in {COURSE[0]}.",
                                link=f"/quizzes/{open_quiz.id}", subject_key=f"{NOTE_SUBJECT}quiz:{open_quiz.id}",
                                created_at=now - timedelta(hours=2)))
        await db.commit()
        result = {"course_id": course.id, "course": COURSE[0], "sessions": sessions + 1,
                  "students": [u.email for _, u in students]}

    async with AsyncSessionLocal() as db:
        await alerts.evaluate_course(db, result["course_id"])
        await db.commit()
        await run_after_commit(db)
    return result


async def _clean() -> None:
    async with AsyncSessionLocal() as db:
        await _remove(db)


async def _run(coro):
    try:
        return await coro
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["seed", "clean"])
    parser.add_argument("--students", help="comma-separated student emails, in PROFILES order")
    args = parser.parse_args()
    if args.command == "seed":
        emails = [e.strip() for e in args.students.split(",")] if args.students else None
        result = asyncio.run(_run(_build(emails)))
        print(f"Demo course {result['course']} (id {result['course_id']}): {result['sessions']} class sessions, "
              f"students {', '.join(result['students'])}")
    else:
        asyncio.run(_run(_clean()))
        print("Demo data removed")


if __name__ == "__main__":
    main()
