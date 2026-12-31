"""Live sorting of app questions (FR-825 to FR-828): does the real LLM put a question in the right place?

Only the sorting call is live; it sends the question, the synthetic course and the topic list. No figures or names
are involved. Each case retries once. Record: `python -m pytest -m live --record-llm tests/live/test_live_app_answers.py`.
The recordings are replayed by tests/test_qa_replay.py.
"""
import time

import pytest

from app.core.config import settings
from app.models.class_ import Course
from app.services.kb import llm
from app.services.kb.app_answers import might_be_about_app, sort_messages, sort_question

pytestmark = pytest.mark.live

COURSE = Course(id=1, code="CS101", name="Intro to Testing")
COURSES = [COURSE, Course(id=2, code="CS102", name="Synthetic Course Two")]

# (role, question, labels the answer must have). "course" cases also accept "unsure": both give the course answer.
CASES = [
    ("student", "What's my attendance?", {"kind": "attendance", "report": "summary", "course": "all"}),
    ("student", "whats my attendence rate in this course", {"kind": "attendance", "report": "summary", "course": "this"}),
    ("student", "How is my attendance in CS102?", {"kind": "attendance", "report": "summary", "course": "CS102"}),
    ("student", "how many clases did i miss", {"kind": "attendance", "report": "missed"}),
    ("student", "Was I marked present last week?", {"kind": "attendance", "period": "last_week"}),
    ("student", "What is [student]'s attendance?", {"kind": "attendance", "about": "other_student"}),
    ("student", "How do I report a wrong attendance?", {"kind": "help", "topic": "report_attendance"}),
    ("student", "the camera didnt recognise me, what do i do", {"kind": "help", "topic": "report_attendance"}),
    ("student", "hw do i delete my face data", {"kind": "help", "topic": "withdraw_face"}),
    ("student", "What did I get for quiz 1?", {"kind": "help", "topic": "quizzes"}),
    ("student", "How do I change the app's language?", {"kind": "help", "topic": "none"}),
    ("student", "How is attendance modelled in a database?", {"kind": "course"}),
    ("student", "Write test cases for an attendance system using boundary value analysis", {"kind": "course"}),
    ("student", "How do I extend a class?", {"kind": "course"}),
    ("student", "Which classes do I get from equivalence partitioning?", {"kind": "course"}),
    ("lecturer", "What's the class attendance rate?", {"kind": "attendance", "report": "rate", "course": "this"}),
    ("lecturer", "Who has low attendance?", {"kind": "attendance", "report": "low"}),
    ("lecturer", "which studnets keep skipping my class", {"kind": "attendance", "report": "streak"}),
    ("lecturer", "Who has poor attendance in CS102 this month?",
     {"kind": "attendance", "report": "low", "course": "CS102", "period": "this_month"}),
    ("lecturer", "What is [student]'s attendance?", {"about": "other_student"}),
    ("lecturer", "How do I extend a class?", {"kind": "help", "topic": "extend_class"}),
    ("lecturer", "how to mark a student present by hand", {"kind": "help", "topic": "change_status"}),
    ("lecturer", "Who is at risk?", {"kind": "help", "topic": "at_risk"}),
    ("lecturer", "How do I extend a class in Java so it inherits its methods?", {"kind": "course"}),
    ("lecturer", "Do my materials explain how to test an attendance app?", {"kind": "course"}),
]


def fits(got, want: dict) -> bool:
    if want.get("kind") == "course":
        return got.kind in ("course", "unsure")
    return all(getattr(got, k) == v for k, v in want.items())


@pytest.mark.parametrize("role,question,want", CASES, ids=[f"{r}: {q}" for r, q, _ in CASES])
async def test_sorting(role, question, want, record, monkeypatch):
    # The suite's own pace (LLM_RPM) makes calls queue here; that wait is not the provider's time
    monkeypatch.setattr(settings, "ASSISTANT_SORT_TIMEOUT_SECONDS", 90.0)
    raw = {"queued": 0.0}
    real_chat, real_throttle = llm.chat, llm._throttle

    async def throttle():
        before = time.monotonic()
        await real_throttle()
        raw["queued"] = time.monotonic() - before
    monkeypatch.setattr(llm, "_throttle", throttle)

    async def chat(messages, **kw):
        raw["reply"] = await real_chat(messages, **kw)
        return raw["reply"]
    monkeypatch.setattr(llm, "chat", chat)

    assert might_be_about_app(question), "the word check would never send this question to the sorting"
    messages = sort_messages(role, COURSE, COURSES, question, None)
    for _ in range(2):
        started = time.monotonic()
        got = await sort_question(messages)
        took = time.monotonic() - started - raw["queued"]
        print(f"sorting took {took:.2f} s: {got}")   # shown with -s: the added wait
        if got and fits(got, want):
            break
    assert got is not None, "no usable labels (provider down, too slow or malformed)"
    assert fits(got, want), f"wanted {want}, got {got}"
    record(f"sort:{role}: {question}", raw["reply"], [], want.get("kind", "attendance"), kind="app_sort")


async def test_a_short_follow_up_keeps_the_previous_labels(monkeypatch):
    monkeypatch.setattr(settings, "ASSISTANT_SORT_TIMEOUT_SECONDS", 90.0)
    previous = {"app": "attendance", "report": "missed", "course": "CS101", "period": "all"}
    messages = sort_messages("student", COURSE, COURSES, "and last week?", previous)
    got = await sort_question(messages) or await sort_question(messages)
    assert got and (got.kind, got.report, got.period) == ("attendance", "missed", "last_week")
