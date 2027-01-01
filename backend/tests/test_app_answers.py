"""App help and attendance answers in the assistant (FR-825 to FR-828). The LLM is mocked: it only returns labels."""
import asyncio
import json
import re
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from app.core.config import settings
from app.core.timezone import now_myt
from app.models.ai_chat import ChatMessage
from app.models.class_ import Course
from app.models.knowledge import EMBEDDING_DIM
from app.services.kb import app_answers, llm
from app.services.kb.app_answers import (
    OTHER_COURSE, OTHER_PERSON, SOURCE_APP, mask_people, might_be_about_app, period_range, pick_courses,
)
from app.services.kb.app_guide import LECTURER_GUIDE, NOT_COVERED, STUDENT_GUIDE
from app.services.kb.assistant import QUIZ_LOCK_MESSAGE, SOURCE_COURSE, SOURCE_REFUSED
from tests.live.test_live_qa import IN_SYLLABUS, OFF_SYLLABUS
from tests.test_attendance_read import make_session

VEC = [1.0] + [0.0] * (EMBEDDING_DIM - 1)
COURSE_ANSWER = "Boundary value analysis tests the edges of a range [1]."
SORT_MARK = "You sort one question typed into"


# ── word check (no LLM) ───────────────────────────────────────────────────────

@pytest.mark.parametrize("question", [
    "What's my attendance?", "whats my attendence", "atendance for WIF3001?", "how many clases did i miss",
    "Was I marked present last week?", "who keeps skipping class", "How do I extend a class?",
    "How do I report a wrong attendance?", "how can i log out", "What did I get for quiz 1?",
    "Who is at risk?", "How do I change the app's language?", "How is attendance used in sampling?",
])
def test_word_check_lets_app_questions_through(question):
    assert might_be_about_app(question)


@pytest.mark.parametrize("question", [q for q, _ in IN_SYLLABUS] + OFF_SYLLABUS + [
    "Explain page replacement algorithms", "What is an abstract class?", "How do I calculate cyclomatic complexity?",
    "Summarise process scheduling",
])
def test_word_check_costs_course_questions_nothing(question):
    assert not might_be_about_app(question)


# ── masking (no LLM) ──────────────────────────────────────────────────────────

def test_names_and_matric_numbers_are_masked():
    masked = mask_people("whats ali attendance, Siti Aminah's, 22001234 and U2100123? I am Lim Wei Jie, 23004976",
                         "Lim Wei Jie", ["Ali bin Abu", "Siti Aminah binti Zul"], "23004976")
    for private in ("ali", "siti", "aminah", "22001234", "u2100123", "lim", "23004976"):
        assert private not in masked.lower()
    assert "attendance" in masked and "[student]" in masked and "[me]" in masked


@pytest.mark.parametrize("question,name", [
    ("What is Grace's attendance?", "Grace Tan"), ("What is Ng's attendance?", "Ng Wei Ling"),
    ("Is Ng absent a lot?", "Ng Wei Ling"), ("what is aminahs attendance", "Siti Aminah binti Zul"),
    ("Is Mark late again?", "Mark Lee"), ("What is April's attendance?", "Somebody Else"),
    ("what’s zainab's attendance", "Somebody Else"),        # not in the asker's courses
])
def test_short_common_and_unknown_names_are_masked_too(question, name):
    masked = mask_people(question, "Lim Wei Jie", [name])
    typed = {"grace", "ng", "aminah", "mark", "zainab"} | ({"april"} if name == "Somebody Else" else set())
    assert "[student]" in masked and not typed & set(re.findall(r"[a-z]+", masked.lower().replace("'s", "")))


def test_masking_leaves_ordinary_words_alone():
    question = "Can students mark one class as late in week 12?"
    assert mask_people(question, "Test Student", ["Mark One", "Student Two"]) == question.replace("mark one", "[student]")
    assert mask_people("Who is late?", None, ["Grace Late"]) == "Who is late?"
    for question in ("What's my attendance for this week's class?", "Will I be marked late in May?",
                     "mark a student present", "How long is today's class?", "Who's absent?"):
        assert mask_people(question, "Lim Wei Jie", ["Mark Lee", "Will Long", "May Ng"]) == question


# ── courses and periods (no LLM) ──────────────────────────────────────────────

def test_only_own_courses_can_be_picked():
    a, b = Course(id=1, code="CS101", name="A"), Course(id=2, code="CS102", name="B")
    assert pick_courses("my attendance", "this", a, [a, b]) == [a]
    assert pick_courses("my attendance", "all", a, [a, b]) == [a, b]
    assert pick_courses("attendance for cs 102", "this", a, [a, b]) == [b]     # what was typed wins
    assert pick_courses("attendance for CS999", "this", a, [a, b]) is None
    assert pick_courses("attendance for the other one", "CS999", a, [a, b]) is None
    assert pick_courses("attendance for biology", "other", a, [a, b]) is None
    assert pick_courses("attendance in wif3005", "this", a, [a, b]) is None      # lower case, not theirs
    assert pick_courses("attendance in cs 999", "this", a, [a, b]) is None
    for not_a_code in ("SEM 2027", "in 2027", "DEC 2026", "week 100"):
        assert pick_courses(f"my attendance {not_a_code}", "all", a, [a, b]) == [a, b]


def test_period_ranges():
    friday = date(2027, 1, 1)
    assert period_range("this_week", friday) == (date(2026, 12, 28), date(2027, 1, 3))
    assert period_range("last_week", friday) == (date(2026, 12, 21), date(2026, 12, 27))
    assert period_range("this_month", friday) == (date(2027, 1, 1), date(2027, 1, 31))
    assert period_range("last_month", friday) == (date(2026, 12, 1), date(2026, 12, 31))
    assert period_range("today", friday) == (friday, friday)
    assert period_range("all", friday) == (None, None)


# ── sorting failures (no DB) ──────────────────────────────────────────────────

@pytest.mark.parametrize("reply", ["not json", '{"kind": "poem"}', '{"topic": "extend_class"}', "[]",
                                   llm.LLMUnavailable("down"), llm.LLMQuotaExhausted("quota")])
async def test_an_unusable_sorting_reply_is_no_answer(monkeypatch, reply):
    async def chat(messages, **kw):
        if isinstance(reply, Exception):
            raise reply
        return reply
    monkeypatch.setattr(llm, "chat", chat)
    assert await app_answers.sort_question([{"role": "user", "content": "x"}]) is None


async def test_labels_left_blank_get_their_defaults(monkeypatch):
    async def chat(messages, **kw):   # what the real provider sends for a help question
        return '{"kind": "help", "topic": "at_risk", "report": "", "about": "", "course": "", "period": null}'
    monkeypatch.setattr(llm, "chat", chat)
    got = await app_answers.sort_question([{"role": "user", "content": "x"}])
    assert (got.kind, got.topic, got.about, got.course, got.period) == ("help", "at_risk", "me", "this", "all")


async def test_slow_sorting_is_given_up(monkeypatch):
    async def chat(messages, **kw):
        await asyncio.sleep(5)
    monkeypatch.setattr(llm, "chat", chat)
    monkeypatch.setattr(settings, "ASSISTANT_SORT_TIMEOUT_SECONDS", 0.01)
    assert await app_answers.sort_question([{"role": "user", "content": "x"}]) is None


def test_every_guide_topic_is_offered_to_the_sorting_prompt():
    course = Course(id=1, code="CS101", name="Testing")
    for role, guide in (("student", STUDENT_GUIDE), ("lecturer", LECTURER_GUIDE)):
        system = app_answers.sort_messages(role, course, [course], "q", None)[0]["content"]
        assert all(f"- {topic}: " in system for topic in guide)


# ── through the API ───────────────────────────────────────────────────────────

@pytest.fixture
def switched_on(monkeypatch):
    monkeypatch.setattr(settings, "ASSISTANT_APP_ANSWERS_ENABLED", True)


@pytest.fixture
def fake(monkeypatch):
    """The LLM: `.labels` is the sorting reply; `.calls` keeps every prompt."""
    class Fake:
        labels: dict | str = {"kind": "course"}

        def __init__(self):
            self.calls: list[list[dict]] = []

        async def chat(self, messages, **kw):
            self.calls.append(messages)
            if SORT_MARK in messages[0]["content"]:
                return self.labels if isinstance(self.labels, str) else json.dumps(self.labels)
            if "Label the student's question" in messages[0]["content"]:
                return "Boundary value analysis"
            if "standalone search query" in messages[0]["content"]:
                return "boundary value analysis"
            return COURSE_ANSWER

        @property
        def sorts(self):
            return [c for c in self.calls if SORT_MARK in c[0]["content"]]

        @property
        def sent(self) -> str:
            return json.dumps(self.calls, ensure_ascii=False)

    async def embed(text):
        return VEC

    async def embed_many(texts):
        return [VEC for _ in texts]

    fake = Fake()
    monkeypatch.setattr(llm, "chat", fake.chat)
    monkeypatch.setattr("app.services.kb.search.embed_query", embed)
    monkeypatch.setattr("app.services.kb.ingest.embed_passages", embed_many)
    return fake


@pytest.fixture
async def marks(fake, synthetic_kb, classroom):
    """Five finished CS101 classes in the last two weeks, and one class of the course nobody here is in.

    Student 1: present, late, absent, absent, excused. Student 2: always absent. Student 3: always present."""
    s1, s2, s3 = classroom["student_ids"]
    monday = now_myt().date() - timedelta(days=now_myt().date().weekday() + 14)
    for i, status in enumerate(["present", "late", "absent", "absent", "excused"]):
        await make_session(classroom["occurrence_id"], classroom["lecturer_id"], monday + timedelta(days=i * 2),
                           records={s1: status, s3: "present"} | ({} if i else {s2: "absent"}))
    await make_session(classroom["other_occurrence_id"], classroom["other_lecturer_id"], monday)
    return classroom


async def _ask(client, role, course_id, *questions):
    chat = (await client.post(f"/{role}/assistant/sessions", json={"course_id": course_id})).json()
    replies = []
    for q in questions:
        resp = await client.post(f"/{role}/assistant/sessions/{chat['id']}/messages", json={"content": q})
        assert resp.status_code == 200, resp.text
        replies.append(resp.json())
    return replies[-1] if len(replies) == 1 else replies


@pytest.mark.db
async def test_switched_off_nothing_changes(student_client, fake, marks, monkeypatch):
    monkeypatch.setattr(settings, "ASSISTANT_APP_ANSWERS_ENABLED", False)
    reply = await _ask(student_client, "student", marks["course_id"], "What's my attendance?")
    assert reply["source_type"] == SOURCE_COURSE and reply["payload"] is None
    assert fake.sorts == []                                   # no extra LLM call
    assert len(fake.calls) == 2                               # the answer and its topic label, as before
    courses = (await student_client.get("/student/assistant/courses")).json()
    assert courses[0]["app_answers"] is False


@pytest.mark.db
async def test_course_list_says_when_app_answers_are_on(student_client, lecturer_client, switched_on, marks):
    for client, role in ((student_client, "student"), (lecturer_client, "lecturer")):
        assert (await client.get(f"/{role}/assistant/courses")).json()[0]["app_answers"] is True


@pytest.mark.db
async def test_a_plain_course_question_makes_no_sorting_call(student_client, switched_on, fake, marks):
    reply = await _ask(student_client, "student", marks["course_id"], "What is boundary value analysis?")
    assert reply["source_type"] == SOURCE_COURSE and reply["citations"]
    assert fake.sorts == [] and len(fake.calls) == 2


@pytest.mark.db
async def test_a_course_question_with_attendance_in_it_stays_a_course_question(student_client, switched_on, fake, marks):
    fake.labels = {"kind": "course"}
    reply = await _ask(student_client, "student", marks["course_id"], "How is attendance modelled in a database?")
    assert reply["source_type"] == SOURCE_COURSE and len(fake.sorts) == 1


@pytest.mark.db
async def test_app_help_is_the_guide_text_word_for_word(student_client, lecturer_client, switched_on, fake, marks):
    fake.labels = {"kind": "help", "topic": "report_attendance"}
    reply = await _ask(student_client, "student", marks["course_id"], "How do I report a wrong attendance?")
    assert reply["content"] == STUDENT_GUIDE["report_attendance"].text
    assert reply["source_type"] == SOURCE_APP and reply["payload"]["app"] == "help"
    fake.labels = {"kind": "help", "topic": "extend_class"}
    reply = await _ask(lecturer_client, "lecturer", marks["course_id"], "How do I extend a class?")
    assert reply["content"] == LECTURER_GUIDE["extend_class"].text


@pytest.mark.db
async def test_help_the_guide_does_not_cover_says_so(student_client, switched_on, fake, marks):
    fake.labels = {"kind": "help", "topic": "none"}
    app_q, other_q = await _ask(student_client, "student", marks["course_id"],
                                "How do I change the app's language?", "How do I start a practice proof?")
    assert app_q["content"].startswith(NOT_COVERED)
    assert other_q["source_type"] == SOURCE_COURSE            # not clearly about the app
    fake.labels = {"kind": "help", "topic": "extend_class"}   # a lecturer's topic, not in the student guide
    reply = await _ask(student_client, "student", marks["course_id"], "How do I extend a class?")
    assert reply["source_type"] == SOURCE_COURSE


@pytest.mark.db
async def test_student_figures_equal_the_attendance_endpoint(student_client, switched_on, fake, marks):
    page = (await student_client.get("/student/me/attendance/courses")).json()[0]
    assert (page["rate"], page["counted_sessions"], page["absent"]) == (50.0, 4, 2)
    fake.labels = {"kind": "attendance", "report": "summary", "course": "all"}
    reply = await _ask(student_client, "student", marks["course_id"], "whats my attendence")
    assert reply["payload"] == {"app": "attendance", "report": "summary", "course": "CS101", "period": "all"}
    assert (f"**CS101**: {page['rate']:g}%, {page['present'] + page['late']} of {page['counted_sessions']} classes "
            f"attended (present {page['present']}, late {page['late']}, excused {page['excused']}, "
            f"absent {page['absent']})") in reply["content"]

    fake.labels = {"kind": "attendance", "report": "missed", "course": "this"}
    reply = await _ask(student_client, "student", marks["course_id"], "how many clases did i miss")
    missed = [s for s in page["sessions"] if s["status"] == "absent"]
    assert f"you missed {len(missed)} classes" in reply["content"]
    assert reply["content"].count("\n- ") == len(missed)
    for s in missed:
        assert f" {date.fromisoformat(s['date']).day} " in reply["content"]


@pytest.mark.db
async def test_student_recent_classes_and_a_period(student_client, switched_on, fake, marks):
    page = (await student_client.get("/student/me/attendance/courses")).json()[0]
    fake.labels = {"kind": "attendance", "report": "recent", "course": "this"}
    reply = await _ask(student_client, "student", marks["course_id"], "Was I marked present in my last classes?")
    assert reply["content"].count("\n- ") == 5 and "Excused" in reply["content"]

    fake.labels = {"kind": "attendance", "report": "summary", "course": "this", "period": "last_week"}
    reply = await _ask(student_client, "student", marks["course_id"], "my attendance last week")
    start, end = period_range("last_week", now_myt().date())
    listed = [s for s in page["sessions"] if start <= date.fromisoformat(s["date"]) <= end]
    assert listed and reply["content"].count("\n- ") == len(listed)
    assert "Rate for the whole course: CS101 50%" in reply["content"]     # the page's rate, never a new one


@pytest.mark.db
async def test_a_student_asking_about_someone_else_is_refused(student_client, switched_on, fake, marks):
    fake.labels = {"kind": "attendance", "report": "summary", "about": "other_student"}
    assert (await _ask(student_client, "student", marks["course_id"], "What's Ali's attendance?"))["content"] == OTHER_PERSON
    fake.labels = {"kind": "attendance", "report": "summary", "about": "class"}
    assert (await _ask(student_client, "student", marks["course_id"], "class attendance?"))["content"] == OTHER_PERSON
    # refused by code even when the sorting says "me": a matric number was typed
    fake.labels = {"kind": "attendance", "report": "summary", "about": "me"}
    assert (await _ask(student_client, "student", marks["course_id"], "attendance of S0000002"))["content"] == OTHER_PERSON
    assert "S0000002" not in fake.sent


@pytest.mark.db
async def test_other_courses_are_refused(student_client, lecturer_client, switched_on, fake, marks):
    fake.labels = {"kind": "attendance", "report": "summary", "course": "all"}
    reply = await _ask(student_client, "student", marks["course_id"], "my attendance in CS202")
    assert reply["content"] == OTHER_COURSE["student"]
    for labels in ({"report": "low", "course": "this"}, {"report": "low", "course": "CS202"},
                   {"report": "rate", "course": "other"}):
        fake.labels = {"kind": "attendance", "about": "class", **labels}
        question = "Who has low attendance in CS202?" if labels["course"] == "this" else "Who has low attendance there?"
        reply = await _ask(lecturer_client, "lecturer", marks["course_id"], question)
        assert reply["content"] == OTHER_COURSE["lecturer"]


@pytest.mark.db
async def test_lecturer_figures_equal_the_attendance_and_analytics_endpoints(lecturer_client, switched_on, fake, marks):
    occ = marks["occurrence_id"]
    rows = (await lecturer_client.get(f"/lecturer/classes/{occ}/attendance/rates")).json()
    analytics = (await lecturer_client.get(f"/lecturer/classes/{occ}/analytics")).json()
    counted = sum(s["counted_sessions"] for s in rows["students"])
    attended = sum(s["present"] + s["late"] for s in rows["students"])
    rate = round(attended / counted * 100, 1)
    trend = analytics["attendance_trend"]
    assert attended == sum(t["present"] + t["late"] for t in trend)      # what the Analytics page adds up

    fake.labels = {"kind": "attendance", "report": "rate", "about": "class"}
    reply = await _ask(lecturer_client, "lecturer", marks["course_id"], "What's the class attendance rate?")
    assert f"{rate:g}% attendance over {rows['closed_sessions']} finished classes" in reply["content"]

    fake.labels = {"kind": "attendance", "report": "low", "about": "class"}
    reply = await _ask(lecturer_client, "lecturer", marks["course_id"], "Who has low attendance?")
    low = [s for s in rows["students"] if s["rate"] < 80]
    assert len(low) == 2 and reply["content"].count("\n- ") == 2
    for s in low:
        assert (f"{s['name']} ({s['matric_no']}): {s['rate']:g}%, {s['present'] + s['late']} of "
                f"{s['counted_sessions']}") in reply["content"]
        same = next(x for x in analytics["students"] if x["student_id"] == s["student_id"])
        assert same["attendance_rate"] == s["rate"]

    fake.labels = {"kind": "attendance", "report": "streak", "about": "class"}
    reply = await _ask(lecturer_client, "lecturer", marks["course_id"], "Who keeps missing class?")
    streaks = [s for s in analytics["students"] if s["consecutive_absences"] >= 3]
    assert [s["matric_no"] for s in streaks] == ["S0000002"]
    assert "Student 2 (S0000002): 5 in a row" in reply["content"] and reply["content"].count("\n- ") == 1


@pytest.mark.db
async def test_low_attendance_uses_the_courses_own_threshold(lecturer_client, switched_on, fake, marks):
    resp = await lecturer_client.put(f"/lecturer/classes/{marks['occurrence_id']}/analytics/rules",
                                     json={"min_attendance": 40})
    assert resp.status_code == 200, resp.text
    fake.labels = {"kind": "attendance", "report": "low", "about": "class"}
    reply = await _ask(lecturer_client, "lecturer", marks["course_id"], "Who has low attendance?")
    assert "1 student is below 40%" in reply["content"]


@pytest.mark.db
async def test_lecturer_asking_for_one_student_is_sent_to_the_page(lecturer_client, switched_on, fake, marks):
    fake.labels = {"kind": "attendance", "report": "low", "about": "other_student"}
    reply = await _ask(lecturer_client, "lecturer", marks["course_id"], "What is Aisyah's attendance?")
    assert reply["content"] == LECTURER_GUIDE["one_student"].text


@pytest.mark.db
async def test_no_names_or_figures_ever_reach_the_llm(lecturer_client, switched_on, fake, marks, db_session):
    """Neither in the sorting call, nor through the history sent with later questions."""
    from app.models.user import Student, User
    student = await db_session.get(Student, marks["student_ids"][1])
    (await db_session.get(User, student.user_id)).name = "Nurul Huda binti Rahman"
    await db_session.commit()

    chat = (await lecturer_client.post("/lecturer/assistant/sessions", json={"course_id": marks["course_id"]})).json()

    async def ask(question, labels):
        fake.labels = labels
        r = await lecturer_client.post(f"/lecturer/assistant/sessions/{chat['id']}/messages", json={"content": question})
        assert r.status_code == 200, r.text
        return r.json()

    answer = await ask("Who has low attendance? Is Nurul one of them?",
                       {"kind": "attendance", "report": "low", "about": "class"})
    assert answer["source_type"] == SOURCE_APP
    answer = await ask("Who has low attendance?", {"kind": "attendance", "report": "low", "about": "class"})
    assert "Nurul Huda" in answer["content"]
    answer = await ask("What is boundary value analysis?", {"kind": "course"})
    assert answer["source_type"] == SOURCE_COURSE
    answer = await ask("What are its drawbacks?", {"kind": "course"})
    assert answer["source_type"] == SOURCE_COURSE

    sent = fake.sent.lower()
    for private in ("nurul", "huda", "rahman", "s0000002", "in a row:", "below 80%", "students are below"):
        assert private not in sent, private
    # the later course question still gets its own history
    assert any("What is boundary value analysis?" in m["content"] for c in fake.calls[-3:] for m in c)


@pytest.mark.db
async def test_a_follow_up_gets_the_previous_labels_only(student_client, switched_on, fake, marks):
    fake.labels = {"kind": "attendance", "report": "missed", "course": "this"}
    await _ask(student_client, "student", marks["course_id"], "which classes did I miss", "and last week?")
    assert len(fake.sorts) == 2                    # "and last week?" has no app word; the previous answer lets it in
    system = fake.sorts[1][0]["content"]
    assert "report missed" in system and "course CS101" in system and "you missed" not in system


@pytest.mark.db
async def test_quiz_lock_allows_app_answers_but_no_course_help(student_client, switched_on, fake, marks, monkeypatch):
    async def locked(db, student_id, course_id):
        return True
    monkeypatch.setattr("app.services.kb.assistant.quiz_locked", locked)

    async def ask(question, labels):
        fake.labels = labels
        return await _ask(student_client, "student", marks["course_id"], question)

    assert (await ask("What's my attendance?", {"kind": "attendance", "report": "summary"}))["source_type"] == SOURCE_APP
    assert (await ask("How do I log out?", {"kind": "help", "topic": "sign_out"}))["source_type"] == SOURCE_APP
    # locked: a plain course question, one the sorting calls a course question, and a failed sorting
    for question, labels in (("What is boundary value analysis?", {"kind": "course"}),
                             ("How is attendance modelled in a database?", {"kind": "course"}),
                             ("How is attendance modelled in a database?", "not json")):
        reply = await ask(question, labels)
        assert (reply["source_type"], reply["content"]) == (SOURCE_REFUSED, QUIZ_LOCK_MESSAGE)
    # wrongly sorted course questions get guide text or their own attendance, never course content
    for labels in ({"kind": "help", "topic": "quizzes"}, {"kind": "attendance", "report": "summary"}):
        reply = await ask("Explain attendance and boundary value analysis for my quiz", labels)
        assert reply["source_type"] == SOURCE_APP and "boundary" not in reply["content"].lower()
    assert len(fake.calls) == len(fake.sorts)      # nothing but sorting was ever asked


@pytest.mark.db
async def test_sorting_failure_or_doubt_gives_the_course_answer(student_client, switched_on, fake, marks):
    for labels in ("not json", {"kind": "unsure"}, {"kind": "attendance", "report": "none"}):
        fake.labels = labels
        reply = await _ask(student_client, "student", marks["course_id"], "What's my attendance?")
        assert reply["source_type"] == SOURCE_COURSE


@pytest.mark.db
async def test_app_answers_are_saved_but_never_counted_in_trends(classroom, switched_on, fake, marks, lecturer_client,
                                                                 db_session):
    from tests.class_helpers import ClassData
    fake.labels = {"kind": "attendance", "report": "summary"}
    for user_id in classroom["student_user_ids"]:              # 3 students: enough to show a topic
        async with ClassData.client(user_id, "student") as client:
            await _ask(client, "student", classroom["course_id"], "What's my attendance?")
    saved = (await db_session.execute(select(ChatMessage).order_by(ChatMessage.id))).scalars().all()
    assert [m.role for m in saved] == ["user", "assistant"] * 3
    assert all(m.source_type == SOURCE_APP and m.topic is None and m.retrieval_query is None for m in saved)
    trends = (await lecturer_client.get(f"/lecturer/assistant/trends/{classroom['course_id']}")).json()
    assert trends == {"min_students": 3, "most_asked_topics": [], "most_cited_materials": [], "topics_materials_dont_cover": []}


@pytest.mark.db
async def test_fake_llm_mode_answers_app_questions(student_client, lecturer_client, switched_on, marks, monkeypatch):
    """What the E2E flows rely on (LLM_FAKE=1)."""
    async def fake_chat(messages, **kw):
        return llm.fake_chat(messages)
    monkeypatch.setattr(llm, "chat", fake_chat)
    reply = await _ask(student_client, "student", marks["course_id"], "What's my attendance?")
    assert "50%" in reply["content"]
    reply = await _ask(lecturer_client, "lecturer", marks["course_id"], "Who has low attendance?")
    assert "2 students are below 80%" in reply["content"]
