"""M8 learning help from quiz results (FR-820 to FR-824) through the API, on Module 6's real quiz tables.

The quizzes are made, taken and released through Module 6's own endpoints (its test helpers). The course
search and the LLM are fakes: this class has no indexed materials.
"""
import pytest

from app.services.kb import llm, quiz_feedback
from app.services.kb.assistant import QUIZ_LOCK_MESSAGE
from app.services.kb.search import Passage
from tests.test_quiz_attempts import quiz_ids, quiz_with, start
from tests.test_quiz_crud import call
from tests.test_quiz_publish import act, clock  # noqa: F401 (clock: fixture)
from tests.test_quiz_results import MARKS, release, take

pytestmark = pytest.mark.db

STUDENT_URL = "/student/assistant/courses/{course}"
WEAK = STUDENT_URL + "/weak-topics"
EXPLAIN = STUDENT_URL + "/quizzes/{quiz}/questions/{question}/explain"
MISSED = "/lecturer/assistant/courses/{course}/most-missed"


@pytest.fixture(autouse=True)
def _fixed_time(clock):     # noqa: F811
    """Every test runs on Module 6's fake clock."""


@pytest.fixture(autouse=True)
def fake_search(monkeypatch):
    calls = []

    async def search(db, course_id, query, k=8):
        calls.append(query)
        return [Passage(chunk_id=1, material_id=99, title="Lecture 3", section_name=None, location_type="page",
                        location_start=2, location_end=2, heading=None, text="Topicword is explained here.",
                        score=1.0, vector_similarity=0.9)]

    monkeypatch.setattr(quiz_feedback, "search_materials", search)
    return calls


@pytest.fixture
def fake_llm(monkeypatch):
    calls = []

    async def chat(messages, **kw):
        calls.append(messages)
        return "The right answer is Y, as the notes say [1]."

    monkeypatch.setattr(llm, "chat", chat)
    return calls


async def as_student(c, method, url, expect=200, i=0):
    return await call(c, method, url, expect, uid=c.student_user_ids[i], role="student")


async def class_took_a_quiz(c, parts=(True, True), third=False) -> dict:
    """Student 0 gets "Question 0?" and "Question 1?" wrong, student 1 only "Question 1?" (question_number 2;
    right option: 2), all on "Topicword"; the quiz is closed and `parts` released.
    With `third`, student 2 answers as student 1 did."""
    quiz = await quiz_with(c, mcq=3)
    await take(c, quiz, 0, 0, 2, i=0)
    await take(c, quiz, 2, 1, 2, i=1)
    if third:
        await take(c, quiz, 2, 1, 2, i=2)
    await act(c, quiz["id"], "close")
    if parts != (False, False):
        await release(c, quiz, parts)
    return quiz


# ── FR-821 / FR-822 ──────────────────────────────────────────────────────────

async def test_weak_topics_with_sections(test_class, fake_search):
    c = test_class
    quiz = await class_took_a_quiz(c)
    body = await as_student(c, "GET", WEAK.format(course=c.course_id))
    [topic] = body["topics"]
    assert topic["topic"] == "Topicword"
    assert (topic["missed"], topic["answered"], topic["correct_rate"]) == (2, 3, 0.333)
    assert topic["missed_questions"] == ["Question 1?", "Question 0?"]
    ids = await quiz_ids(quiz["id"])
    assert [(q["quiz_id"], q["question_id"]) for q in topic["questions"]] == [(quiz["id"], ids[1]), (quiz["id"], ids[0])]
    [section] = topic["sections"]
    assert section["material_id"] == 99 and section["file_url"].endswith("/materials/99/file")
    assert (section["location_type"], section["open_page"]) == ("page", 2)      # where the apps open the file
    assert fake_search[0].startswith("Topicword")


async def test_weak_topics_are_per_student(test_class):
    c = test_class
    await class_took_a_quiz(c)
    [topic] = (await as_student(c, "GET", WEAK.format(course=c.course_id), i=1))["topics"]
    assert topic["missed"] == 1
    assert (await as_student(c, "GET", WEAK.format(course=c.course_id), i=2))["topics"] == []   # didn't take it


async def test_weak_topics_wait_for_the_answers_to_be_released(test_class):
    """FR-616/NFR-11: marks alone don't show which answers were wrong."""
    c = test_class
    await class_took_a_quiz(c, parts=MARKS)
    assert (await as_student(c, "GET", WEAK.format(course=c.course_id)))["topics"] == []


async def test_weak_topics_only_for_an_enrolled_student(test_class):
    c = test_class
    await call(c, "GET", WEAK.format(course=c.course_id), 403, uid=c.outsider_user_id, role="student")
    await call(c, "GET", WEAK.format(course=c.course_id), 403)      # a lecturer


# ── FR-823 ───────────────────────────────────────────────────────────────────

async def test_explain_a_wrong_answer(test_class, fake_llm):
    c = test_class
    quiz = await class_took_a_quiz(c)
    q0 = (await quiz_ids(quiz["id"]))[0]
    body = await as_student(c, "POST", EXPLAIN.format(course=c.course_id, quiz=quiz["id"], question=q0))
    assert (body["your_answer"], body["correct_answer"]) == ("W", "Y")
    assert body["content"] == "The right answer is Y, as the notes say [1]."
    assert [x["material_id"] for x in body["citations"]] == [99] and body["source_type"] == "course"
    assert "Secret explanation" in fake_llm[0][-1]["content"]      # the lecturer's own explanation helps


async def test_explain_only_a_released_wrong_answer_of_ones_own(test_class, fake_llm):
    c = test_class
    quiz = await class_took_a_quiz(c, parts=MARKS)
    q0, q1, q2 = await quiz_ids(quiz["id"])
    url = EXPLAIN.format(course=c.course_id, quiz=quiz["id"], question=q0)
    await as_student(c, "POST", url, 404)                          # answers not released yet
    await release(c, quiz)
    await as_student(c, "POST", EXPLAIN.format(course=c.course_id, quiz=quiz["id"], question=q2), 404)   # right
    await as_student(c, "POST", url, 404, i=1)                     # student 1 got this one right
    await as_student(c, "POST", url, 404, i=2)                     # didn't take the quiz
    await call(c, "POST", url, 403, uid=c.outsider_user_id, role="student")
    assert fake_llm == []


# ── FR-820 ───────────────────────────────────────────────────────────────────

async def test_quiz_lock_while_a_graded_quiz_runs(test_class, fake_llm, monkeypatch):
    c = test_class
    done = await class_took_a_quiz(c)
    running = await quiz_with(c, mcq=1)
    await start(c, running["id"], i=0)
    q0 = (await quiz_ids(done["id"]))[0]

    assert (await as_student(c, "GET", WEAK.format(course=c.course_id)))["topics"] == []
    r = await as_student(c, "POST", EXPLAIN.format(course=c.course_id, quiz=done["id"], question=q0), 423)
    assert r["detail"] == QUIZ_LOCK_MESSAGE

    session = await call(c, "POST", "/student/assistant/sessions", 201, uid=c.student_user_ids[0], role="student",
                         json={"course_id": c.course_id})
    reply = await call(c, "POST", f"/student/assistant/sessions/{session['id']}/messages", 200,
                       uid=c.student_user_ids[0], role="student", json={"content": "What is Topicword?"})
    assert reply["content"] == QUIZ_LOCK_MESSAGE and reply["source_type"] == "refused"
    assert fake_llm == []

    async def no_videos(topic):
        raise AssertionError("no YouTube search during a graded quiz")

    video_url, video_body = "/student/assistant/youtube", {"course_id": c.course_id, "topic": "Topicword"}
    monkeypatch.setattr("app.routers.assistant.search_videos", no_videos)
    r = await call(c, "POST", video_url, 423, uid=c.student_user_ids[0], role="student", json=video_body)
    assert r["detail"] == QUIZ_LOCK_MESSAGE

    async def videos(topic):
        return {"enabled": True, "videos": [], "keywords": [topic]}

    # another student of the class isn't locked
    monkeypatch.setattr("app.routers.assistant.search_videos", videos)
    r = await call(c, "POST", video_url, 200, uid=c.student_user_ids[1], role="student", json=video_body)
    assert r["keywords"] == ["Topicword"]
    assert (await as_student(c, "GET", WEAK.format(course=c.course_id), i=1))["topics"]


# ── FR-824 ───────────────────────────────────────────────────────────────────

async def test_lecturer_sees_most_missed_topics_and_questions(test_class):
    c = test_class
    quiz = await class_took_a_quiz(c, parts=(False, False), third=True)      # the lecturer sees results before release
    body = await call(c, "GET", MISSED.format(course=c.course_id), 200)
    [topic] = body["topics"]
    assert (topic["topic"], topic["students_missed"], topic["students_answered"]) == ("Topicword", 3, 3)
    assert (topic["sections"][0]["material_id"], topic["sections"][0]["open_page"]) == (99, 2)
    [question] = body["questions"]                                # only question 2 was missed by three students
    assert (question["quiz_id"], question["question_number"], question["wrong"], question["answered"]) == \
        (quiz["id"], 2, 3, 3)
    assert question["correct_answer"] == "Y"
    assert "Shino Student" not in str(body) and "SH0000" not in str(body)      # counts only, no names


async def test_most_missed_only_for_the_courses_lecturer(test_class):
    c = test_class
    url = MISSED.format(course=c.course_id)
    await call(c, "GET", url, 403, uid=c.other_lecturer_user_id)
    await call(c, "GET", url, 403, uid=c.student_user_ids[0], role="student")
