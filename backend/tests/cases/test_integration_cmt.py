"""Integration between modules and with external systems (test cases CMT-01 to CMT-10).

CMT-07 and CMT-08 need the local Moodle (skipped without MOODLE_TOKEN). CMT-09 calls the real LLM (skipped without
LLM_API_KEY). The other cases replace Moodle, the LLM, the push service and the mail server with fakes.
"""
import json
from datetime import datetime, timezone

import pytest
from sqlalchemy import update

from app.core.database import AsyncSessionLocal, run_after_commit
from app.core.timezone import now_myt
from app.models.class_ import Course
from app.services import attendance_service, session_schedule, session_service
from app.services.analytics import alerts
from app.services.dashboard import moodle_snapshot
from app.services.kb.moodle_client import MoodleClient
from app.services.notifications import announcements, mailer, push
from app.services.quiz_read import has_active_graded_attempt
from tests import quiz_draft_cases, quiz_grading_cases, quiz_refine_cases
from tests.cases.steps import end_class, lecturer, notifications, student
from tests.cases.support.analytics_alerts import T0, eval_clock, week_session  # noqa: F401 (eval_clock: fixture)
from tests.cases.support.notifications_email import smtp_on  # noqa: F401 (fixture)
from tests.cases.support.quiz_attempts import quiz_with
from tests.cases.support.quiz_draft import mcq, plan, questions, script  # noqa: F401 (script: fixture)
from tests.cases.support.quiz_publish import act, clock  # noqa: F401 (clock: fixture)
from tests.cases.support.quiz_results import release, take
from tests.class_helpers import build_test_class

pytestmark = pytest.mark.db

PHONE = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]"


async def feed(c, n):
    return (await student(c, n, "GET", "/notifications"))["items"]


async def test_cmt_01_recognised_attendance_reaches_the_notification_feed(test_class):
    c = test_class
    async with AsyncSessionLocal() as db:      # what the camera does after it recognises student 1
        record, _ = await attendance_service.mark_present(c.session_id, c.student_ids[0], db, now=now_myt())
        await attendance_service.broadcast_attendance_update(c.session_id, record, "Test Student 1", "SH000001", db)
        await db.commit()
        await run_after_commit(db)
    [note] = await feed(c, 1)
    assert note["event"] == "attendance.recorded"
    assert await feed(c, 2) == []


async def test_cmt_02_ending_and_restarting_a_class_closes_and_reopens_the_interaction(monkeypatch):
    c = await build_test_class(open_session=False)      # its slot is Monday 08:00 to 10:00
    times = {"now": datetime(2026, 11, 16, 8, 0)}
    monkeypatch.setattr(session_schedule, "clock", lambda: times["now"])
    start = {"occurrence_id": c.occurrence_id}
    c.session_id = (await lecturer(c, "POST", "/lecturer/sessions", 201, json=start))["id"]
    room = f"/interaction/{c.session_id}"
    await student(c, 1, "POST", f"{room}/questions", 201, json={"text": "Before the break?", "anonymous": False})

    await lecturer(c, "PUT", f"/lecturer/sessions/{c.session_id}/close")      # the dashboard card's "end class"
    assert (await student(c, 1, "GET", room))["status"] == "closed"

    times["now"] = datetime(2026, 11, 16, 8, 40)
    assert (await lecturer(c, "POST", "/lecturer/sessions", 201, json=start))["id"] == c.session_id
    assert (await student(c, 1, "GET", room))["status"] == "open"
    history = (await student(c, 1, "GET", f"{room}/questions"))["questions"]
    assert [q["text"] for q in history] == ["Before the break?"]


async def test_cmt_03_only_the_selected_materials_reach_the_ai_prompt(synthetic_kb, users, db_session, monkeypatch,
                                                                     script):     # noqa: F811
    ai = script(plan(mcq_count=1, short_count=0, topics=["equivalence partitioning"]), questions(mcq()))
    await quiz_draft_cases.run_draft(monkeypatch, db_session, users, synthetic_kb, "1 MCQ about this material",
                                     ("equivalence-partitioning",))
    prompt = json.dumps([call for call in ai.calls[1:]], default=str)      # the calls after the planning one
    assert quiz_draft_cases.TITLES["equivalence-partitioning"] in prompt
    for stem, title in quiz_draft_cases.TITLES.items():
        if stem != "equivalence-partitioning":
            assert title not in prompt


async def test_cmt_04_the_assistant_is_told_while_a_graded_attempt_is_running(test_class):
    c = test_class
    quiz = await quiz_with(c, mcq=1)

    async def running():
        async with AsyncSessionLocal() as db:
            return await has_active_graded_attempt(db, c.student_ids[0], c.course_id)

    assert await running() is False
    await student(c, 1, "POST", f"/student/me/quizzes/{quiz['id']}/attempt", 201)
    assert await running() is True
    await student(c, 1, "POST", f"/student/me/quizzes/{quiz['id']}/attempt/submit")
    assert await running() is False


async def test_cmt_05_attendance_interaction_and_quiz_data_reach_the_analytics(test_class):
    c = test_class
    room, desk = f"/interaction/{c.session_id}", f"/lecturer/interaction/{c.session_id}"
    async with AsyncSessionLocal() as db:                                   # Module 3 and 4: present
        await attendance_service.mark_present(c.session_id, c.student_ids[0], db, now=now_myt())
        await db.commit()
    await student(c, 1, "POST", f"{room}/questions", 201, json={"text": "Why a heap?", "anonymous": False})
    poll = await lecturer(c, "POST", f"{desk}/polls", 201, json={"question": "Next?", "options": ["Trees", "Graphs"]})
    await lecturer(c, "POST", f"{desk}/polls/{poll['id']}/start")
    await student(c, 1, "POST", f"{room}/polls/{poll['id']}/vote", json={"option_ids": [poll["options"][0]["id"]]})
    await student(c, 1, "POST", f"{room}/reactions", 201, json={"kind": "clear"})   # Module 5
    quiz = await quiz_with(c, mcq=2)                                        # Module 6: 1 of 2 correct
    await take(c, quiz, 2, 0)
    await act(c, quiz["id"], "close")
    await end_class(c.session_id)

    path = f"/lecturer/classes/{c.occurrence_id}/analytics/students/{c.student_ids[0]}"
    indicators = (await lecturer(c, "GET", path))["indicators"]
    assert indicators["attendance"]["rate"] == 100.0                        # 1 of 1 class
    assert indicators["participation"]["participation"] == 3                # question, vote and reaction
    assert [s["percent"] for s in indicators["graded"]["scores"]] == [50.0]


async def test_cmt_06_third_absence_in_a_row_alerts_the_lecturer(test_class, eval_clock):     # noqa: F811
    c = test_class
    for week_number in (1, 2):
        await week_session(c, week_number, "absent")
    await alerts.run_due()
    assert await notifications("at_risk.alert") == []
    async with AsyncSessionLocal() as db:      # the third class closes and nobody was recognised
        await session_service.close_session(c.session_id, db, now=T0)
        await db.commit()
    await alerts.run_due()                     # one evaluation round
    [alert] = await notifications("at_risk.alert")
    assert alert.user_id == c.lecturer_user_id
    path = f"/lecturer/classes/{c.occurrence_id}/analytics/alerts"
    found = (await lecturer(c, "GET", path))["students"]
    mine = next(s for s in found if s["matric_no"] == "SH000001")
    assert "consecutive_absences" in [a["rule"] for a in mine["alerts"]]


@pytest.mark.moodle
async def test_cmt_07_announcement_appears_in_the_moodle_forum(test_class):
    c = test_class
    async with AsyncSessionLocal() as db:      # post through the course seeded in the local Moodle
        await db.execute(update(Course).where(Course.id == c.course_id).values(code="WIA0000"))
        await db.commit()
    title = f"[CMT-07] {datetime.now():%Y-%m-%d %H:%M:%S}"
    await lecturer(c, "POST", f"/lecturer/classes/{c.occurrence_id}/announcements", 201,
                   json={"title": title, "message": "Integration test.", "post_to_moodle": True})
    await announcements.drain()
    async with MoodleClient() as moodle:
        forum_id = await announcements._news_forum(moodle, Course(code="WIA0000"))
        found = await moodle.call("mod_forum_get_forum_discussions", forumid=forum_id, page=0, perpage=20)
    assert title in [d["name"] for d in found["discussions"]]


@pytest.mark.moodle
async def test_cmt_08_moodle_login_stores_the_snapshot_without_the_token(client, db_session, monkeypatch):
    monkeypatch.setattr(moodle_snapshot, "clock", lambda: datetime.now(timezone.utc))
    reply = await client.post("/auth/moodle-login", json={"username": "student1", "password": "Student123!"})
    assert reply.status_code == 200, reply.text
    stored = await moodle_snapshot.get_snapshot(db_session, reply.json()["user"]["id"])
    assert stored is not None
    assert isinstance(stored["announcements"], list) and isinstance(stored["deadlines"], list)
    assert "token" not in json.dumps(stored["announcements"] + stored["deadlines"]).lower()


@pytest.mark.live
async def test_cmt_09_real_llm_drafts_refines_and_grades(synthetic_kb, users, db_session, monkeypatch):
    drafted = await quiz_draft_cases.run_draft(monkeypatch, db_session, users, synthetic_kb, quiz_draft_cases.SELECTED,
                                               ("equivalence-partitioning",))
    await quiz_draft_cases.check_selected(db_session, drafted)
    before = await quiz_refine_cases.make_quiz(db_session, users, synthetic_kb)
    after = await quiz_refine_cases.run_refine(db_session, users, before, quiz_refine_cases.HARDER)
    quiz_refine_cases.check_harder(before, after)
    quiz_grading_cases.check_right(await quiz_grading_cases.run(quiz_grading_cases.RIGHT))


async def test_cmt_10_important_notification_is_pushed_and_emailed_without_figures(
        test_class, fake_expo_push, smtp_on, clock):     # noqa: F811
    c = test_class
    await student(c, 1, "POST", "/me/push-tokens", 201, json={"token": PHONE, "platform": "android"})
    quiz = await quiz_with(c, mcq=1)
    await take(c, quiz, 2)                      # student 1 scores 100%
    await act(c, quiz["id"], "close")
    await push.drain()
    await mailer.drain()
    fake_expo_push.messages.clear()
    smtp_on.sent.clear()
    await release(c, quiz)                      # an important notification
    await push.drain()
    await mailer.drain()

    [pushed] = fake_expo_push.messages
    [mail] = [m for m in smtp_on.sent if m.recipients == ["test.student1@siswa.um.edu.my"]]
    for text in (pushed["title"] + pushed["body"], mail.subject + mail.message.get_content()):
        assert "Quiz results released" in text
        assert "100" not in text and "%" not in text
