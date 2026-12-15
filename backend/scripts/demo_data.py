"""
Demo data in the dev database's own courses, so every screen of Modules 2, 5, 6 and 7 has something to show.

    python scripts/demo_data.py seed      [--weeks 8]
    python scripts/demo_data.py clean

`seed` works on every course that has a lecturer and enrolled students. For each course it picks two weekly
classes (the lecture and the first tutorial, or two classes on different days) and, for the last `--weeks`
weeks:

- adds a closed class session on each class day that has none yet, with attendance for every enrolled student
  (each student follows a PROFILE: steady, often late, often missing, dropping off, ...). These sessions are
  never queued for Moodle;
- adds questions (some anonymous, some answered), a poll with votes, a quick question with answers, reactions
  and "I don't understand" presses to each of those sessions, with the M5 event rows the analytics read;
- adds graded quizzes (closed, marks and answers released) and live games on the course's TOPICS, answered by
  the enrolled students by their profile, and one graded quiz open for 3 days with an important notification
  to each student.

A class that is live right now gets an open poll and an open quick question (when it has no open poll). Then
the at-risk rules run once per course.

Everything added is listed in MANIFEST (git-ignored), and `clean` deletes exactly that: the added sessions
with their records and interaction, quizzes and games, the poll and quick question added to a live class, the
notifications, and the at-risk alerts (and their notifications) that appeared during `seed`. Then `clean` runs
the at-risk rules again on those courses, because the evaluation during `seed` may have updated or cleared
alerts that were already there; they come back as the real data decides. `seed` cleans the previous demo
first. Nothing reaches Moodle, but the at-risk evaluation notifies lecturers like the real job does (push and
email too, when configured). Run from backend/ against the dev database.
"""
import argparse
import asyncio
import json
import os
import random
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import delete, func, select

from app.core.database import AsyncSessionLocal, engine, run_after_commit
from app.core.timezone import now_myt
from app.models.analytics import Alert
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
from app.services.interaction import sessions as interaction_sessions

MANIFEST = Path(__file__).with_name(".demo_data.json")
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
DEFAULT_TIMES = (time(10, 0), time(12, 0))      # for a class without a usable slot (e.g. an all-day test class)

# Per student (in students.id order, repeating): chance present / late / absent per class (the rest excused),
# quiz skill (chance of a right answer) and how active they are in class (0-1). "drop": stops coming in the
# last three weeks.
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
# Topics by course code; other courses use GENERIC_TOPICS. Each topic's difficulty is taken off a student's skill.
TOPICS = {
    "WIF3001": {"Black-box testing": .05, "White-box testing": .25, "Test levels": -.05, "Static testing": .10,
                "Test management": .15},
    "WIF3004": {"Architectural styles": .15, "Design patterns": .30, "Quality attributes": .05,
                "UML modelling": .20},
    "WIA2005": {"Sorting": -.05, "Graph algorithms": .25, "Dynamic programming": .35, "Greedy algorithms": .15,
                "Complexity analysis": .10},
}
GENERIC_TOPICS = {"Requirements engineering": .05, "UML modelling": .20, "Design patterns": .30,
                  "Software testing": .0, "Agile methods": -.10, "Project management": .10}
STUDENT_QUESTIONS = ["Will this be in the final exam?", "Can you explain the difference again?",
                     "Is there a template for the report?", "How detailed should the answer be?",
                     "Can we use another tool for the assignment?", "What is a good example of this?",
                     "Could you go through the last slide again?"]
POLLS = [("Which part was hardest this week?", ["Concepts", "Examples", "Exercises", "None"]),
         ("How confident are you with today's topic?", ["Very", "Somewhat", "Not yet"]),
         ("Which approach would you pick here?", ["The first", "The second", "Either", "Not sure"])]
QUICK = ["One word for today's class?", "What would you like more of next week?",
         "Name one thing you learned today."]
QUICK_ANSWERS = ["clear", "examples", "more practice", "interesting", "too fast", "diagrams", "good pace"]
REACTIONS = ["thumbs_up", "clear", "too_fast", "too_slow"]


def _status(rng: random.Random, profile: dict, week: int, weeks: int) -> str:
    if profile.get("drop") and week >= weeks - 3:
        return "absent"
    x = rng.random()
    if x < profile["present"]:
        return "present"
    if x < profile["present"] + profile["late"]:
        return "late"
    if x < profile["present"] + profile["late"] + profile["absent"]:
        return "absent"
    return "excused"


def _slot(occ: ClassOccurrence) -> tuple[time, time]:
    try:
        start = datetime.strptime(occ.start_time, "%H:%M").time()
        end = datetime.strptime(occ.end_time, "%H:%M").time()
    except (TypeError, ValueError):
        return DEFAULT_TIMES
    if datetime.combine(date.min, end) - datetime.combine(date.min, start) > timedelta(hours=4):
        return DEFAULT_TIMES
    return start, end


def _two_classes(occs: list[ClassOccurrence]) -> list[ClassOccurrence]:
    """The lecture and the first tutorial; or two classes at least two days apart."""
    scheduled = [o for o in occs if o.day_of_week in DAYS]
    lecture = next((o for o in scheduled if o.type == "LECTURE"), None)
    tutorial = next((o for o in scheduled if o.type == "TUTORIAL"), None)
    if lecture and tutorial:
        return [lecture, tutorial]
    picked: list[ClassOccurrence] = []
    for o in sorted(scheduled, key=lambda o: (DAYS.index(o.day_of_week), o.id)):
        if not picked or DAYS.index(o.day_of_week) - DAYS.index(picked[0].day_of_week) >= 2:
            picked.append(o)
        if len(picked) == 2:
            break
    return picked


def _event(session_id: int, student_id: int | None, type_: str, at: datetime, ref_id: int | None = None,
           anonymous: bool = False) -> InteractionEvent:
    return InteractionEvent(attendance_session_id=session_id, student_id=student_id, type=type_, ref_id=ref_id,
                            anonymous=anonymous, created_at=at)


async def _poll_and_quick(db, session_id: int, lec_user_id: int | None, start: datetime, rng: random.Random, *,
                          live: bool) -> tuple[Poll, list[PollOption], QuickQuestion]:
    text, options = rng.choice(POLLS)
    poll = Poll(attendance_session_id=session_id, question=text, multiple=False,
                status="open" if live else "closed", show_results=not live, created_by_user_id=lec_user_id,
                created_at=start + timedelta(minutes=20), started_at=start + timedelta(minutes=20),
                closed_at=None if live else start + timedelta(minutes=25))
    db.add(poll)
    await db.flush()
    opts = [PollOption(poll_id=poll.id, position=i, text=t) for i, t in enumerate(options)]
    db.add_all(opts)
    quick = QuickQuestion(attendance_session_id=session_id, prompt=rng.choice(QUICK), max_chars=80,
                          status="open" if live else "closed", created_by_user_id=lec_user_id,
                          created_at=start + timedelta(minutes=40),
                          closed_at=None if live else start + timedelta(minutes=45))
    db.add(quick)
    await db.flush()
    return poll, opts, quick


async def _past_interaction(db, s: AttendanceSession, lec_user_id: int | None, present: list[tuple[dict, int]],
                            rng: random.Random) -> None:
    start, end = s.starts_at, s.ends_at
    db.add(InteractionSession(attendance_session_id=s.id, status="closed", closed_reason="class_ended",
                              opened_at=start, closed_at=end, created_at=start))
    events = []
    for n in range(rng.randint(1, 4)):
        _profile, sid = rng.choice(present)
        anonymous = rng.random() < .35
        at = start + timedelta(minutes=10 + 15 * n)
        q = Question(attendance_session_id=s.id, student_id=sid, text=rng.choice(STUDENT_QUESTIONS),
                     anonymous=anonymous, answered_at=None if rng.random() < .25 else at + timedelta(minutes=5),
                     pinned=False, hidden=False, created_at=at)
        db.add(q)
        await db.flush()
        events.append(_event(s.id, sid, "question_asked", at, q.id, anonymous))
    poll, opts, quick = await _poll_and_quick(db, s.id, lec_user_id, start, rng, live=False)
    for profile, sid in present:
        active = profile["active"]
        if rng.random() < .3 + .7 * active:
            at = poll.started_at + timedelta(seconds=rng.randint(5, 200))
            db.add(PollVote(poll_id=poll.id, option_id=rng.choice(opts).id, student_id=sid, created_at=at))
            events.append(_event(s.id, sid, "poll_voted", at, poll.id))
        if rng.random() < .2 + .7 * active:
            at = quick.created_at + timedelta(seconds=rng.randint(10, 240))
            db.add(QuickAnswer(quick_question_id=quick.id, student_id=sid, text=rng.choice(QUICK_ANSWERS),
                               created_at=at))
            events.append(_event(s.id, sid, "quick_answered", at, quick.id))
        if rng.random() < active:
            at = start + timedelta(minutes=rng.randint(5, 100))
            db.add(Reaction(attendance_session_id=s.id, student_id=sid, kind=rng.choice(REACTIONS),
                            created_at=at, ended_at=at + timedelta(minutes=2)))
            events.append(_event(s.id, sid, "reaction", at))
        if rng.random() < .25:
            at = start + timedelta(minutes=rng.randint(30, 90))
            db.add(ConfusionPress(attendance_session_id=s.id, student_id=sid, topic=None, created_at=at,
                                  ended_at=at + timedelta(minutes=3)))
            events.append(_event(s.id, sid, "confusion", at))
    db.add_all(events)


async def _quiz(db, course: Course, lec_user_id: int | None, title: str, kind: str, topics: dict[str, float],
                when: datetime, students: list[tuple[dict, int]], rng: random.Random, *, answered: bool) -> Quiz:
    names = list(topics)
    quiz = Quiz(course_id=course.id, created_by_user_id=lec_user_id, title=title, type=kind,
                status="closed" if answered else "published",
                timer_mode="question" if kind == "game" else "quiz",
                timer_seconds=20 if kind == "game" else 900,
                opens_at=when if kind == "graded" else None,
                closes_at=(when + timedelta(days=3)) if kind == "graded" else None,
                shuffle=False, release="manual", release_marks=True, release_answers=True, speed_bonus=True,
                published_at=when, released_at=when + timedelta(days=4) if answered else None,
                created_at=when - timedelta(days=1), updated_at=when)
    db.add(quiz)
    await db.flush()
    questions = []
    for i in range(8 if kind == "graded" else 6):
        topic = names[i % len(names)]
        q = QuizQuestion(quiz_id=quiz.id, position=i, type="mcq",
                         text=f"{topic}: which statement is correct? ({i + 1})",
                         options=["The correct statement", "A common mistake", "A related but wrong idea",
                                  "An unrelated idea"],
                         answer=0, topic=topic, origin="extended",
                         explanation="The first statement is the textbook one.",
                         approved=True, created_at=quiz.created_at, updated_at=quiz.created_at)
        db.add(q)
        questions.append(q)
    await db.flush()
    if kind == "game":
        ended = when + timedelta(minutes=12)
        db.add(Game(quiz_id=quiz.id, started_by_user_id=lec_user_id, phase="ended", position=len(questions) - 1,
                    layout=[{"question_id": q.id} for q in questions], started_at=when, updated_at=ended,
                    ended_at=ended, ended_in="revealed"))
    if not answered:
        return quiz
    for profile, sid in students:
        if kind == "game" and rng.random() > .6 + profile["active"] * .4:
            continue
        start = when + timedelta(hours=rng.randint(1, 40) if kind == "graded" else 0, minutes=rng.randint(0, 5))
        attempt = QuizAttempt(quiz_id=quiz.id, student_id=sid, status="submitted", started_at=start,
                              ends_at=start + timedelta(minutes=15) if kind == "graded" else None,
                              layout=[{"question_id": q.id, "options": [0, 1, 2, 3]} for q in questions],
                              submitted_at=start + timedelta(minutes=rng.randint(4, 14)))
        db.add(attempt)
        await db.flush()
        for q in questions:
            right = rng.random() < max(.05, min(.97, profile["skill"] - topics[q.topic]))
            db.add(QuizAnswer(attempt_id=attempt.id, question_id=q.id,
                              option_index=0 if right else rng.randint(1, 3), correct=right,
                              score=1 if right else 0, answered_at=attempt.submitted_at, graded_by="auto",
                              graded_at=attempt.submitted_at,
                              points_possible=1000 if kind == "game" else None,
                              points=(rng.randint(600, 1000) if right else 0) if kind == "game" else None))
    return quiz


async def _course_students(db, occ_ids: list[int]) -> list[tuple[int, int]]:
    """(students.id, users.id) of active students enrolled in any of the classes, by students.id."""
    rows = (await db.execute(
        select(Student.id, User.id).distinct().join(User, User.id == Student.user_id)
        .join(Enrollment, Enrollment.student_id == Student.id)
        .where(Enrollment.occurrence_id.in_(occ_ids), User.status == "active").order_by(Student.id))).all()
    return [(sid, uid) for sid, uid in rows]


async def _past_classes(db, classes: list[ClassOccurrence], lecturer: Lecturer, lec_user_id: int,
                        profile_of: dict[int, dict], weeks: int, today: date, rng: random.Random,
                        made: dict) -> None:
    this_monday = today - timedelta(days=today.weekday())
    for week in range(weeks):
        monday = this_monday - timedelta(weeks=weeks - week)
        for occ in classes:
            day = monday + timedelta(days=DAYS.index(occ.day_of_week))
            if day >= today or await db.scalar(select(AttendanceSession.id).where(
                    AttendanceSession.occurrence_id == occ.id, AttendanceSession.class_date == day).limit(1)):
                continue
            enrolled = [sid for (sid,) in (await db.execute(
                select(Enrollment.student_id).where(Enrollment.occurrence_id == occ.id))).all()
                if sid in profile_of]
            start_t, end_t = _slot(occ)
            start, end = datetime.combine(day, start_t), datetime.combine(day, end_t)
            s = AttendanceSession(occurrence_id=occ.id, lecturer_id=occ.lecturer_id or lecturer.id, class_date=day,
                                  starts_at=start, ends_at=end, opened_at=start, closed_at=end,
                                  status="closed", source="manual", moodle_sync_status=None)
            db.add(s)
            await db.flush()
            made["sessions"].append(s.id)
            present = []
            for sid in enrolled:
                status = _status(rng, profile_of[sid], week, weeks)
                late_by = rng.randint(0, 8) if status == "present" else rng.randint(16, 40)
                db.add(AttendanceRecord(session_id=s.id, student_id=sid, status=status,
                                        detected_at=start + timedelta(minutes=late_by)
                                        if status in ("present", "late") else None))
                if status in ("present", "late"):
                    present.append((profile_of[sid], sid))
            if present:
                await _past_interaction(db, s, lec_user_id, present, rng)


async def _quizzes(db, course: Course, lec_user_id: int, students: list[tuple[int, int]],
                   profile_of: dict[int, dict], weeks: int, now: datetime, rng: random.Random, made: dict) -> None:
    topics = TOPICS.get(course.code, GENERIC_TOPICS)
    names = list(topics)
    ranked = [(profile_of[sid], sid) for sid, _uid in students]
    this_monday = now.date() - timedelta(days=now.date().weekday())
    plans = [("graded", f"Quiz 1: {names[0]} and {names[1]}", names[:2], 6, "Mon"),
             ("graded", f"Quiz 2: {names[2]}", names[1:3], 4, "Mon"),
             ("graded", f"Quiz 3: {names[3]}", [names[3]], 2, "Mon"),
             ("game", f"Game: {names[-1]} warm-up", names[-2:], 5, "Thu"),
             ("game", f"Game: {names[2]} quick fire", [names[2], names[0]], 1, "Thu")]
    for kind, title, picked, weeks_ago, day in plans:
        if weeks_ago > weeks:
            continue
        when = datetime.combine(this_monday - timedelta(weeks=weeks_ago) + timedelta(days=DAYS.index(day)),
                                time(15, 0))
        q = await _quiz(db, course, lec_user_id, title, kind, {t: topics[t] for t in picked}, when, ranked, rng,
                        answered=True)
        made["quizzes"].append(q.id)
    last = names[-2:]
    q = await _quiz(db, course, lec_user_id, f"Quiz 4: {last[0]} and {last[1]}", "graded",
                    {t: topics[t] for t in last}, now - timedelta(hours=2), ranked, rng, answered=False)
    made["quizzes"].append(q.id)
    for _sid, uid in students:
        n = Notification(user_id=uid, event="quiz.published", priority="important", title=f"New quiz: {q.title}",
                         message=f"A new quiz is available in {course.code}.", link=f"/quizzes/{q.id}",
                         subject_key=f"quiz:{q.id}", created_at=now - timedelta(hours=2))
        db.add(n)
        await db.flush()
        made["notifications"].append(n.id)


async def _live_class(db, occs: list[ClassOccurrence], lec_user_id: int, now: datetime, rng: random.Random,
                      made: dict) -> None:
    for occ in occs:
        live = await db.scalar(select(AttendanceSession).where(AttendanceSession.occurrence_id == occ.id,
                                                               AttendanceSession.status == "open"))
        if live is None:
            continue
        row = await db.scalar(select(InteractionSession).where(InteractionSession.attendance_session_id == live.id))
        busy = await db.scalar(select(Poll.id).where(Poll.attendance_session_id == live.id, Poll.status == "open"))
        if interaction_sessions.effective(live, row)[0] != "open" or busy:
            continue
        poll, opts, quick = await _poll_and_quick(db, live.id, lec_user_id, now - timedelta(minutes=25), rng,
                                                  live=True)
        made["polls"].append(poll.id)
        made["quick_questions"].append(quick.id)
        voters = [sid for (sid,) in (await db.execute(
            select(Enrollment.student_id).where(Enrollment.occurrence_id == occ.id)
            .order_by(Enrollment.student_id))).all()][1::2]
        for sid in voters:
            at = now - timedelta(minutes=rng.randint(1, 4))
            db.add(PollVote(poll_id=poll.id, option_id=rng.choice(opts).id, student_id=sid, created_at=at))
            ev = _event(live.id, sid, "poll_voted", at, poll.id)
            db.add(ev)
            await db.flush()
            made["events"].append(ev.id)


async def _seed_course(db, course: Course, occs: list[ClassOccurrence], weeks: int, now: datetime,
                       rng: random.Random, made: dict) -> bool:
    classes = _two_classes(occs)
    lecturer = await db.get(Lecturer, classes[0].lecturer_id) if classes else None
    students = await _course_students(db, [o.id for o in occs]) if occs else []
    if lecturer is None or not students:
        return False
    profile_of = {sid: PROFILES[i % len(PROFILES)] for i, (sid, _uid) in enumerate(students)}
    await _past_classes(db, classes, lecturer, lecturer.user_id, profile_of, weeks, now.date(), rng, made)
    await _quizzes(db, course, lecturer.user_id, students, profile_of, weeks, now, rng, made)
    await _live_class(db, occs, lecturer.user_id, now, rng, made)
    return True


async def _evaluate(course_ids: list[int]) -> None:
    for course_id in course_ids:
        async with AsyncSessionLocal() as db:
            await alerts.evaluate_course(db, course_id)
            await db.commit()
            await run_after_commit(db)


async def _clean(db) -> int:
    if not MANIFEST.exists():
        return 0
    made = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if made.get("events"):
        await db.execute(delete(InteractionEvent).where(InteractionEvent.id.in_(made["events"])))
    if made.get("polls"):
        await db.execute(delete(Poll).where(Poll.id.in_(made["polls"])))
    if made.get("quick_questions"):
        await db.execute(delete(QuickQuestion).where(QuickQuestion.id.in_(made["quick_questions"])))
    if made.get("quizzes"):
        await db.execute(delete(Quiz).where(Quiz.id.in_(made["quizzes"])))     # questions, attempts, games
    if made.get("sessions"):
        await db.execute(delete(AttendanceRecord).where(AttendanceRecord.session_id.in_(made["sessions"])))
        await db.execute(delete(AttendanceSession).where(AttendanceSession.id.in_(made["sessions"])))
    if made.get("alerts"):
        await db.execute(delete(Alert).where(Alert.id.in_(made["alerts"])))
    if made.get("notifications"):
        await db.execute(delete(Notification).where(Notification.id.in_(made["notifications"])))
    await db.commit()
    MANIFEST.unlink()
    await _evaluate(made.get("courses", []))
    return len(made.get("sessions", []))


async def _max_id(model) -> int:
    async with AsyncSessionLocal() as db:
        return await db.scalar(select(func.coalesce(func.max(model.id), 0)))


async def _seed(weeks: int) -> dict:
    rng = random.Random(301)
    now = now_myt().replace(second=0, microsecond=0)
    made = {k: [] for k in ("sessions", "quizzes", "polls", "quick_questions", "events", "notifications", "alerts",
                            "courses")}
    touched: list[Course] = []
    async with AsyncSessionLocal() as db:
        await _clean(db)
        try:
            for course in (await db.execute(select(Course).order_by(Course.code))).scalars().all():
                occs = list((await db.execute(select(ClassOccurrence).where(
                    ClassOccurrence.course_id == course.id, ClassOccurrence.lecturer_id.is_not(None))
                    .order_by(ClassOccurrence.id))).scalars())
                if await _seed_course(db, course, occs, weeks, now, rng, made):
                    touched.append(course)
                    made["courses"].append(course.id)
            await db.commit()
        except BaseException:
            made = {k: [] for k in made}        # nothing was committed
            raise
        finally:
            MANIFEST.write_text(json.dumps(made), encoding="utf-8")

    last_alert = await _max_id(Alert)
    try:
        await _evaluate(made["courses"])
    finally:
        # the alerts this evaluation created in the demo's courses, and their notifications
        async with AsyncSessionLocal() as db:
            made["alerts"] = list((await db.execute(select(Alert.id).where(
                Alert.id > last_alert, Alert.course_id.in_(made["courses"] or [0])))).scalars())
            keys = [f"alert:{a}" for a in made["alerts"]]
            made["notifications"] += list((await db.execute(select(Notification.id).where(
                Notification.event == "at_risk.alert", Notification.subject_key.in_(keys or [""])))).scalars())
        MANIFEST.write_text(json.dumps(made), encoding="utf-8")
    return {**{k: len(v) for k, v in made.items()}, "courses": [c.code for c in touched]}


async def _clean_only() -> int:
    async with AsyncSessionLocal() as db:
        return await _clean(db)


async def _run(coro):
    try:
        return await coro
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["seed", "clean"])
    parser.add_argument("--weeks", type=int, default=8, help="how many past weeks of classes (default 8)")
    args = parser.parse_args()
    if args.command == "seed":
        r = asyncio.run(_run(_seed(max(1, args.weeks))))
        print(f"Demo data added to {', '.join(r['courses']) or 'no course'}: {r['sessions']} class sessions, "
              f"{r['quizzes']} quizzes and games, {r['polls']} live poll(s), {r['alerts']} at-risk alerts. "
              "Undo with: python scripts/demo_data.py clean")
    else:
        n = asyncio.run(_run(_clean_only()))
        print(f"Demo data removed ({n} class sessions)" if n else "No demo data to remove")


if __name__ == "__main__":
    main()
