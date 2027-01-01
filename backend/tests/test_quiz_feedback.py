"""M8 learning help from quiz results (FR-820 to FR-824): the logic, without a database.

`quiz_read`, the course search and the LLM are replaced by fakes here; the endpoints run against the
real quiz tables in test_quiz_feedback_api.py.
"""
from datetime import datetime
from types import SimpleNamespace

import pytest

from app.services.kb import integrations, llm, quiz_feedback
from app.services.kb.quiz_feedback import (
    AnswerNotFound, explain_answer, find_class_missed, find_weak_topics, given_answer, right_answer,
)
from app.services.kb.search import Passage
from app.services.quiz_read import StudentQuizAnswer

COURSE = SimpleNamespace(id=7, code="WIA2005", name="Software Testing")


def ans(*, student=1, quiz=1, question=1, topic="Boundary values", correct=True, quiz_type="graded",
        pending=False, answered=True, qtype="mcq", option=1, right=1, text=None, explanation=None,
        answer_text=None, suggested=None) -> StudentQuizAnswer:
    return StudentQuizAnswer(
        student_id=student, matric_no=f"S{student:03d}", name=f"Student {student}", course_id=COURSE.id,
        course_code=COURSE.code, quiz_id=quiz, quiz_title=f"Quiz {quiz}", quiz_type=quiz_type,
        submitted_at=datetime(2026, 12, 1, 10, 0), question_id=question, question_number=question,
        question_type=qtype, question_text=text or f"Question {question}?",
        options=("Zero", "One", "Two") if qtype == "mcq" else None, topic=topic, source_file="notes.pdf",
        source_type="page", source_page=3, origin="from_material", answered=answered,
        option_index=option if answered and qtype == "mcq" else None,
        answer_text=answer_text if qtype == "short" else None, correct_option_index=right if qtype == "mcq" else None,
        suggested_answer=suggested, explanation=explanation, pending=pending,
        correct=None if pending else correct, score=None if pending else float(bool(correct)))


def passage(n=1) -> Passage:
    return Passage(chunk_id=n, material_id=10 + n, title=f"Lecture {n}", section_name="Week 3",
                   location_type="slide", location_start=4, location_end=5, heading=None,
                   text=f"Boundary value analysis tests the edges, passage {n}.", score=1.0, vector_similarity=0.9)


@pytest.fixture
def search_calls(monkeypatch):
    calls = []

    async def fake_search(db, course_id, query, k=8):
        calls.append((course_id, query, k))
        return [passage(i) for i in range(1, min(k, 2) + 1)]

    monkeypatch.setattr(quiz_feedback, "search_materials", fake_search)
    return calls


# ── FR-821: weak topics ──────────────────────────────────────────────────────

def test_a_topic_with_a_wrong_graded_answer_is_weak():
    [weak] = find_weak_topics([ans(question=1, correct=False), ans(question=2, correct=True)])
    assert weak.topic == "Boundary values"
    assert (weak.missed, weak.answered, weak.correct_rate) == (1, 2, 0.5)
    assert weak.missed_questions == ["Question 1?"]


def test_a_mostly_right_topic_is_not_weak():
    rows = [ans(question=q, correct=q != 1) for q in range(1, 5)]       # 3 of 4 right = 0.75
    assert find_weak_topics(rows) == []


def test_an_unanswered_graded_question_counts_as_missed():
    [weak] = find_weak_topics([ans(answered=False, correct=False)])
    assert weak.missed == 1 and weak.correct_rate == 0.0


def test_pending_answers_count_neither_way():
    assert find_weak_topics([ans(pending=True, qtype="short")]) == []
    [weak] = find_weak_topics([ans(question=1, correct=False), ans(question=2, pending=True, qtype="short")])
    assert weak.answered == 1


def test_one_wrong_game_answer_is_not_enough_but_two_are():
    """A game answer counts GAME_WEIGHT (half) of a graded one."""
    assert find_weak_topics([ans(quiz_type="game", correct=False)]) == []
    [weak] = find_weak_topics([ans(quiz_type="game", question=1, correct=False),
                               ans(quiz_type="game", question=2, correct=False)])
    assert weak.missed == 2


def test_game_answers_weigh_half_in_the_rate():
    # graded wrong (weight 1) + two game right (weight 0.5 each) -> 1 of 2 = 0.5
    [weak] = find_weak_topics([ans(question=1, correct=False),
                               ans(quiz=2, quiz_type="game", question=2), ans(quiz=2, quiz_type="game", question=3)])
    assert weak.correct_rate == 0.5


def test_questions_without_a_topic_are_left_out():
    assert find_weak_topics([ans(topic=None, correct=False), ans(topic="  ", correct=False, question=2)]) == []


def test_topics_differing_only_in_case_are_one_topic():
    [weak] = find_weak_topics([ans(topic="Mutation testing", correct=False),
                               ans(topic="mutation testing", question=2, correct=False)])
    assert weak.topic == "Mutation testing" and weak.missed == 2


def test_weakest_topic_first():
    rows = [ans(topic="A", question=1, correct=False), ans(topic="A", question=2),
            ans(topic="B", question=3, correct=False), ans(topic="B", question=4, correct=False)]
    assert [t.topic for t in find_weak_topics(rows)] == ["B", "A"]


def test_missed_questions_are_newest_first_and_once_each():
    rows = [ans(quiz=1, question=1, text="Old?", correct=False), ans(quiz=2, question=1, text="New?", correct=False),
            ans(quiz=3, question=1, text="Old?", correct=False)]
    [weak] = find_weak_topics(rows)
    assert weak.missed_questions == ["Old?", "New?"]
    assert [(q["quiz_id"], q["question_id"], q["question_text"]) for q in weak.questions] == \
        [(3, 1, "Old?"), (2, 1, "New?")]        # the ids of the newest try, for "Why was I wrong?"


# ── FR-822: sections per weak topic ──────────────────────────────────────────

async def test_weak_topics_reads_only_what_the_student_may_see_and_adds_sections(monkeypatch, search_calls):
    seen = {}

    async def fake_student_answers(db, student_id, course_id=None, *, audience, **kw):
        seen.update(student_id=student_id, course_id=course_id, audience=audience)
        return [ans(correct=False, text="What is a boundary?")]

    monkeypatch.setattr(quiz_feedback.quiz_read, "student_answers", fake_student_answers)
    [weak] = await quiz_feedback.weak_topics(None, 5, COURSE.id)
    assert seen == {"student_id": 5, "course_id": COURSE.id, "audience": "student"}
    assert search_calls == [(COURSE.id, "Boundary values What is a boundary?", quiz_feedback.SECTIONS_PER_TOPIC)]
    assert [s["n"] for s in weak.sections] == [1, 2]
    assert weak.sections[0]["material_id"] == 11 and weak.sections[0]["location"] == "slides 4-5"


# ── FR-823: explain a wrong answer ───────────────────────────────────────────

def test_given_and_right_answers_for_mcq_and_short():
    assert (given_answer(ans(option=0)), right_answer(ans(option=0))) == ("Zero", "One")
    short = ans(qtype="short", answer_text="edges", suggested="the edges of each partition")
    assert (given_answer(short), right_answer(short)) == ("edges", "the edges of each partition")
    assert given_answer(ans(answered=False, correct=False)) is None


@pytest.fixture
def fake_llm(monkeypatch):
    box = SimpleNamespace(messages=None, answer="The answer is One because the edge is at one [2]. Review [7].")

    async def chat(messages, **kw):
        box.messages = messages
        if isinstance(box.answer, Exception):
            raise box.answer
        return box.answer

    monkeypatch.setattr(llm, "chat", chat)
    return box


@pytest.fixture
def student_answers(monkeypatch):
    rows = [ans(quiz=3, question=9, option=0, correct=False, explanation="Count from the edge.", text="Edge?"),
            ans(quiz=3, question=8, correct=True)]

    async def fake(db, student_id, course_id=None, *, audience, **kw):
        assert audience == "student"
        return rows

    monkeypatch.setattr(quiz_feedback.quiz_read, "student_answers", fake)
    return rows


async def test_explain_cites_real_passages_only(student_answers, search_calls, fake_llm):
    out = await explain_answer(None, 5, COURSE, 3, 9)
    assert out["your_answer"] == "Zero" and out["correct_answer"] == "One"
    assert out["content"] == "The answer is One because the edge is at one [1]. Review ."
    assert [c["material_id"] for c in out["citations"]] == [12]
    assert out["source_type"] == "course"
    prompt = fake_llm.messages[-1]["content"]
    assert "Student's answer: Zero" in prompt and "Correct answer: One" in prompt
    assert "Lecturer's explanation: Count from the edge." in prompt
    assert "A. Zero; B. One; C. Two" in prompt


async def test_explain_refuses_a_right_answer_or_an_unknown_question(student_answers, search_calls, fake_llm):
    for quiz_id, question_id in [(3, 8), (3, 99), (4, 9)]:
        with pytest.raises(AnswerNotFound):
            await explain_answer(None, 5, COURSE, quiz_id, question_id)
    assert fake_llm.messages is None and search_calls == []


async def test_explain_a_blank_answer(monkeypatch, search_calls, fake_llm):
    async def fake(db, student_id, course_id=None, *, audience, **kw):
        return [ans(answered=False, correct=False)]

    monkeypatch.setattr(quiz_feedback.quiz_read, "student_answers", fake)
    await explain_answer(None, 5, COURSE, 1, 1)
    assert "Student's answer: (left blank)" in fake_llm.messages[-1]["content"]


async def test_explain_lets_llm_errors_through(student_answers, search_calls, fake_llm):
    fake_llm.answer = llm.LLMUnavailable("down")
    with pytest.raises(llm.LLMUnavailable):
        await explain_answer(None, 5, COURSE, 3, 9)


# ── FR-824: the class's most-missed topics and questions ─────────────────────

@pytest.mark.parametrize("answered, needed", [(3, 3), (15, 3), (16, 4), (30, 6), (100, 20), (200, 40)])
def test_class_missed_needs_a_fifth_of_the_answers_and_three_students(answered, needed):
    def missed_by(wrong):
        return find_class_missed([ans(student=s, correct=s > wrong) for s in range(1, answered + 1)])

    assert missed_by(needed - 1) == ([], [])
    [topic], [question] = missed_by(needed)
    assert (topic.students_missed, topic.students_answered) == (needed, answered)
    assert (question.wrong, question.answered) == (needed, answered)


def test_class_missed_counts_students_and_rates():
    rows = [ans(student=s, correct=s != 3) for s in (1, 2)]               # both right
    rows += [ans(student=s, question=2, correct=False) for s in (1, 2, 3)]  # three wrong
    rows += [ans(student=4, question=2, pending=True, qtype="short")]
    [topic], [question] = find_class_missed(rows)
    assert (topic.students_missed, topic.students_answered, topic.wrong_rate) == (3, 3, 0.6)
    assert (question.question_number, question.wrong, question.answered, question.wrong_rate) == (2, 3, 3, 1.0)
    assert question.correct_answer == "One"


def test_class_missed_orders_by_students_and_keeps_no_names():
    rows = [ans(student=s, topic="A", question=1, correct=False) for s in (1, 2, 3)]
    rows += [ans(student=s, topic="B", question=2, quiz=2, correct=False) for s in (1, 2, 3, 4)]
    topics, questions = find_class_missed(rows)
    assert [t.topic for t in topics] == ["B", "A"]
    assert [q.quiz_id for q in questions] == [2, 1]
    assert "Student" not in repr(topics) + repr(questions) and "S00" not in repr(topics) + repr(questions)


async def test_class_missed_adds_sections_per_topic(monkeypatch, search_calls):
    async def fake(db, course_id, *a, **kw):
        return [ans(student=s, correct=False, text="Edge?") for s in (1, 2, 3)]

    monkeypatch.setattr(quiz_feedback.quiz_read, "course_answers", fake)
    data = await quiz_feedback.class_missed(None, COURSE.id)
    assert search_calls == [(COURSE.id, "Boundary values Edge?", quiz_feedback.SECTIONS_PER_TOPIC)]
    assert len(data["topics"][0].sections) == 2


# ── FR-820: the quiz lock ────────────────────────────────────────────────────

async def test_quiz_lock_uses_the_quiz_read_interface(monkeypatch):
    calls = []

    async def active(db, student_id, course_id):
        calls.append((student_id, course_id))
        return student_id == 1

    monkeypatch.setattr(integrations.quiz_read, "has_active_graded_attempt", active)
    assert await integrations.quiz_locked(None, 1, 7) is True
    assert await integrations.quiz_locked(None, 2, 7) is False
    assert await integrations.quiz_locked(None, None, 7) is False      # a lecturer's chat
    assert calls == [(1, 7), (2, 7)]
