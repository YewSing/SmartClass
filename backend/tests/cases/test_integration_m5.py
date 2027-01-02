"""Integration tests of Module 5 through the API: questions, polls, quick questions, signals and the summary."""
import json
from datetime import date, datetime

import pytest
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.audit import AuditLog
from app.models.interaction import InteractionEvent
from app.services import session_schedule
from tests.cases.steps import as_user, end_class, lecturer, notifications, student
from tests.class_helpers import build_test_class
from tests.cases.support.interaction_history import set_day
from tests.cases.support.interaction_signals import clock  # noqa: F401 (fixture)
from tests.cases.support.interaction_summary import second_session
from tests.cases.support.interaction_ws import hello, ws

pytestmark = pytest.mark.db


def room(c, path=""):
    """The interaction of the class, as students use it."""
    return f"/interaction/{c.session_id}{path}"


def desk(c, path=""):
    """The interaction of the class, as the lecturer uses it."""
    return f"/lecturer/interaction/{c.session_id}{path}"


async def ask(c, n, text="What is a heap?", anonymous=False, expect=201):
    return await student(c, n, "POST", room(c, "/questions"), expect, json={"text": text, "anonymous": anonymous})


async def new_poll(c, start=True, **changes):
    poll = await lecturer(c, "POST", desk(c, "/polls"), 201,
                          json={"question": "Which topic next?", "options": ["Trees", "Graphs", "Heaps"], **changes})
    if start:
        await lecturer(c, "POST", desk(c, f"/polls/{poll['id']}/start"))
    return poll


async def vote(c, n, poll, option, expect=200):
    choice = [poll["options"][option]["id"]]
    return await student(c, n, "POST", room(c, f"/polls/{poll['id']}/vote"), expect, json={"option_ids": choice})


async def questions_seen_by_student(c, n):
    return (await student(c, n, "GET", room(c, "/questions")))["questions"]


async def questions_seen_by_lecturer(c):
    return (await lecturer(c, "GET", room(c, "/questions")))["questions"]


async def test_itc_05_01_interaction_opens_and_closes_with_the_class(test_class):
    c = test_class
    await ask(c, 1)
    await end_class(c.session_id)
    await ask(c, 1, expect=409)
    assert (await student(c, 1, "GET", room(c)))["status"] == "closed"


async def test_itc_05_02_lecturer_can_pause_and_resume(test_class):
    c = test_class
    await ask(c, 1)
    await lecturer(c, "POST", desk(c, "/close"))
    await ask(c, 2, expect=409)
    assert len(await questions_seen_by_student(c, 2)) == 1
    await lecturer(c, "POST", desk(c, "/open"))
    await ask(c, 2)


async def test_itc_05_03_restarted_class_keeps_its_data(monkeypatch):
    c = await build_test_class(open_session=False)      # its slot is Monday 08:00 to 10:00
    times = {"now": datetime(2026, 11, 16, 8, 0)}
    monkeypatch.setattr(session_schedule, "clock", lambda: times["now"])
    c.session_id = (await lecturer(c, "POST", "/lecturer/sessions", 201, json={"occurrence_id": c.occurrence_id}))["id"]
    await ask(c, 1, "Before the break?")
    await lecturer(c, "PUT", f"/lecturer/sessions/{c.session_id}/close")
    times["now"] = datetime(2026, 11, 16, 8, 40)
    again = await lecturer(c, "POST", "/lecturer/sessions", 201, json={"occurrence_id": c.occurrence_id})
    assert again["id"] == c.session_id
    assert [q["text"] for q in await questions_seen_by_student(c, 1)] == ["Before the break?"]


async def test_itc_05_04_student_not_enrolled_cannot_join(test_class):
    c = test_class
    await as_user(c, c.outsider_user_id, "student", "GET", room(c), 403)
    await as_user(c, c.outsider_user_id, "student", "POST", room(c, "/questions"), 403, json={"text": "Hello"})


async def test_itc_05_05_named_and_anonymous_questions(test_class):
    c = test_class
    await ask(c, 1, "Named question")
    await ask(c, 2, "Anonymous question", anonymous=True)
    names = {q["text"]: q["author_name"] for q in await questions_seen_by_lecturer(c)}
    assert names == {"Named question": "Test Student 1", "Anonymous question": None}


async def test_itc_05_06_question_is_upvoted_once_and_not_by_its_owner(test_class):
    c = test_class
    question = await ask(c, 1)
    upvote = room(c, f"/questions/{question['id']}/upvote")
    await student(c, 2, "POST", upvote)
    assert (await student(c, 2, "POST", upvote))["upvotes"] == 1
    await student(c, 1, "POST", upvote, 409)


async def test_itc_05_07_lecturer_can_answer_and_pin_a_question(test_class):
    c = test_class
    pinned = await ask(c, 1, "Pinned question")
    answered = await ask(c, 2, "Answered question")
    await lecturer(c, "PATCH", desk(c, f"/questions/{pinned['id']}"), json={"pinned": True})
    await lecturer(c, "PATCH", desk(c, f"/questions/{answered['id']}"), json={"answered": True})
    first, second = await questions_seen_by_student(c, 3)
    assert (first["text"], first["pinned"]) == ("Pinned question", True)
    assert (second["text"], second["answered"]) == ("Answered question", True)


async def test_itc_05_08_hidden_question_disappears_for_students(test_class):
    c = test_class
    question = await ask(c, 1)
    await lecturer(c, "PATCH", desk(c, f"/questions/{question['id']}"), json={"hidden": True})
    assert await questions_seen_by_student(c, 2) == []


async def test_itc_05_09_new_poll_closes_the_open_one(test_class):
    c = test_class
    first, second = await new_poll(c), await new_poll(c)
    polls = (await lecturer(c, "GET", room(c, "/polls")))["polls"]
    assert {p["id"]: p["status"] for p in polls} == {first["id"]: "closed", second["id"]: "open"}


async def test_itc_05_10_vote_can_be_changed_until_the_poll_closes(test_class):
    c = test_class
    poll = await new_poll(c)
    await vote(c, 1, poll, 0)
    await vote(c, 1, poll, 1)
    await lecturer(c, "POST", desk(c, f"/polls/{poll['id']}/close"))
    await vote(c, 1, poll, 0, expect=409)
    [result] = (await lecturer(c, "GET", room(c, "/polls")))["polls"]
    assert [option["votes"] for option in result["options"]] == [0, 1, 0]


async def test_itc_05_11_students_see_poll_results_only_when_allowed(test_class):
    c = test_class
    poll = await new_poll(c, show_results=False)
    await vote(c, 1, poll, 0)
    [hidden] = (await student(c, 2, "GET", room(c, "/polls")))["polls"]
    assert hidden["options"][0]["votes"] is None
    await lecturer(c, "PATCH", desk(c, f"/polls/{poll['id']}"), json={"show_results": True})
    [shown] = (await student(c, 2, "GET", room(c, "/polls")))["polls"]
    assert shown["options"][0]["votes"] == 1


async def test_itc_05_12_quick_question_answers_name_the_student_to_the_lecturer(test_class):
    c = test_class
    quick = await lecturer(c, "POST", desk(c, "/quick-questions"), 201, json={"prompt": "One word for today?"})
    for n, text in ((1, "trees"), (2, "heaps")):
        await student(c, n, "POST", room(c, f"/quick-questions/{quick['id']}/answer"), json={"text": text})
    [seen] = (await lecturer(c, "GET", room(c, "/quick-questions")))["quick_questions"]
    assert [a["text"] for a in seen["answers"]] == ["trees", "heaps"]
    assert [a["student_name"] for a in seen["answers"]] == ["Test Student 1", "Test Student 2"]
    [theirs] = (await student(c, 3, "GET", room(c, "/quick-questions")))["quick_questions"]
    assert "Test Student" not in json.dumps(theirs)          # the class never sees who answered
    assert [n.user_id for n in await notifications("quick_question.started")] == sorted(c.student_user_ids)


async def test_itc_05_13_reaction_is_sent_switched_and_taken_back(test_class):
    c = test_class

    async def reactions_on():
        active = (await lecturer(c, "GET", desk(c, "/reactions")))["active"]
        return {kind: n for kind, n in active.items() if n}

    await student(c, 1, "POST", room(c, "/reactions"), 201, json={"kind": "too_fast"})
    assert await reactions_on() == {"too_fast": 1}
    await student(c, 1, "POST", room(c, "/reactions"), 201, json={"kind": "clear"})
    assert await reactions_on() == {"clear": 1}
    await student(c, 1, "DELETE", room(c, "/reactions"), 204)
    assert await reactions_on() == {}


async def test_itc_05_14_i_dont_understand_is_turned_on_and_off(test_class):
    c = test_class
    await student(c, 1, "POST", room(c, "/confusion"), 201, json={"topic": "Heaps"})
    seen = await lecturer(c, "GET", desk(c, "/confusion"))
    assert seen["active"] == 1
    assert seen["topics"] == [{"topic": "Heaps", "count": 1}]
    assert "Test Student" not in json.dumps(seen)
    await student(c, 1, "DELETE", room(c, "/confusion"), 204)
    assert (await lecturer(c, "GET", desk(c, "/confusion")))["active"] == 0


async def test_itc_05_15_confusion_alert_is_sent_at_25_percent(clock):     # noqa: F811
    c = await build_test_class(n_students=8)
    await student(c, 1, "POST", room(c, "/confusion"), 201, json={})
    assert await notifications("confusion.spike") == []
    clock.advance(60)
    await student(c, 2, "POST", room(c, "/confusion"), 201, json={})
    [alert] = await notifications("confusion.spike")
    assert (alert.user_id, alert.priority) == (c.lecturer_user_id, "urgent")


async def test_itc_05_16_lecturer_can_clear_all_signals(test_class):
    c = test_class
    await student(c, 1, "POST", room(c, "/reactions"), 201, json={"kind": "too_fast"})
    await student(c, 2, "POST", room(c, "/confusion"), 201, json={})
    await lecturer(c, "DELETE", desk(c, "/reactions"), 204)
    await lecturer(c, "DELETE", desk(c, "/confusion"), 204)
    assert (await lecturer(c, "GET", desk(c, "/reactions")))["active_total"] == 0
    assert (await lecturer(c, "GET", desk(c, "/confusion")))["active"] == 0


async def test_itc_05_17_summary_and_csv_are_correct(test_class):
    c = test_class
    await ask(c, 1, "Named question")
    await ask(c, 2, "Anonymous question", anonymous=True)
    await vote(c, 3, await new_poll(c), 0)
    await end_class(c.session_id)
    summary = await lecturer(c, "GET", desk(c, "/summary"))
    assert (summary["question_counts"]["asked"], summary["question_counts"]["anonymous"]) == (2, 1)
    assert summary["polls"][0]["total_voters"] == 1
    csv_file = (await as_user(c, c.lecturer_user_id, "lecturer", "GET", desk(c, "/summary.csv"))).text
    assert "Anonymous question" in csv_file and "Test Student 1" in csv_file
    assert "Test Student 2" not in csv_file


async def test_itc_05_18_students_cannot_see_a_draft_poll(test_class):
    c = test_class
    poll = await new_poll(c, start=False)
    assert (await student(c, 1, "GET", room(c, "/polls")))["polls"] == []
    await lecturer(c, "POST", desk(c, f"/polls/{poll['id']}/start"))
    assert [p["id"] for p in (await student(c, 1, "GET", room(c, "/polls")))["polls"]] == [poll["id"]]


async def test_itc_05_19_hiding_a_question_is_in_the_audit_log(test_class):
    c = test_class
    question = await ask(c, 1, "Anonymous question", anonymous=True)
    await lecturer(c, "PATCH", desk(c, f"/questions/{question['id']}"), json={"hidden": True})
    async with AsyncSessionLocal() as db:
        [entry] = await db.scalars(select(AuditLog).where(AuditLog.action == "INTERACTION_QUESTION_HIDDEN"))
    assert entry.actor_id == c.lecturer_user_id
    assert (json.loads(entry.old_val), json.loads(entry.new_val)) == ({"hidden": False}, {"hidden": True})


async def test_itc_05_20_interaction_cannot_be_graded(test_class):
    c = test_class
    await lecturer(c, "POST", desk(c, "/polls"), 422, json={"question": "Q?", "options": ["A", "B"], "graded": True})


async def test_itc_05_21_interactions_are_stored_for_analytics(test_class):
    c = test_class
    await vote(c, 1, await new_poll(c), 0)
    await ask(c, 1)
    await student(c, 1, "POST", room(c, "/reactions"), 201, json={"kind": "clear"})
    async with AsyncSessionLocal() as db:
        events = list(await db.scalars(select(InteractionEvent).order_by(InteractionEvent.id)))
    assert [e.type for e in events] == ["poll_voted", "question_asked", "reaction"]
    assert {(e.student_id, e.attendance_session_id) for e in events} == {(c.student_ids[0], c.session_id)}


async def test_itc_05_22_past_sessions_can_be_filtered(test_class):
    c = test_class
    first = c.session_id
    await ask(c, 1)
    await end_class(first)
    second = c.session_id = await second_session(c)
    await ask(c, 1)
    await set_day(first, date(2026, 11, 16))
    await set_day(second, date(2026, 11, 23))

    async def found(**filters):
        sessions = (await lecturer(c, "GET", "/lecturer/interaction/sessions", params=filters))["sessions"]
        return [s["attendance_session_id"] for s in sessions]

    assert await found(course_id=c.course_id) == [second, first]
    assert await found(**{"from": "2026-11-20", "to": "2026-11-26"}) == [second]
    assert await found(**{"from": "2026-12-01", "to": "2026-12-31"}) == []


async def test_itc_05_23_screens_are_updated_in_real_time(test_class):
    c = test_class
    async with ws(c, c.lecturer_user_id, "lecturer") as lecturer_screen, \
            ws(c, c.student_user_ids[1], "student") as classmate_screen:
        await hello(lecturer_screen)
        await hello(classmate_screen)
        await ask(c, 1, "What is a heap?")
        for screen in (lecturer_screen, classmate_screen):
            assert await screen.recv() == {"type": "changed", "topic": "questions"}
    assert [q["text"] for q in await questions_seen_by_lecturer(c)] == ["What is a heap?"]
