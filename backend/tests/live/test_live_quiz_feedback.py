"""Live: explaining a wrong quiz answer (FR-823) on the synthetic course, with the real LLM and search.

Checks structure and grounding, never exact wording. The student's answers are a fake of Module 6's
`quiz_read.student_answers` (the synthetic course has no quizzes); everything else is real.
"""
from datetime import datetime

import pytest

from app.models.class_ import Course
from app.services.kb import quiz_feedback
from app.services.kb.assistant import SOURCE_COURSE
from app.services.quiz_read import StudentQuizAnswer

pytestmark = [pytest.mark.db, pytest.mark.live]


def _answer(course: Course, student_id: int) -> StudentQuizAnswer:
    return StudentQuizAnswer(
        student_id=student_id, matric_no="S000001", name="Synthetic Student", course_id=course.id,
        course_code=course.code, quiz_id=1, quiz_title="Week 3 quiz", quiz_type="graded",
        submitted_at=datetime(2026, 12, 1, 10, 0), question_id=1, question_number=1, question_type="mcq",
        question_text="Which values does boundary value analysis test for a field that accepts 1 to 100?",
        options=("Only 50", "0, 1, 2, 99, 100 and 101", "Every value from 1 to 100", "Only 1 and 100"),
        topic="Boundary value analysis", source_file=None, source_type=None, source_page=None, origin="extended",
        answered=True, option_index=0, answer_text=None, correct_option_index=1, suggested_answer=None,
        explanation=None, pending=False, correct=False, score=0.0)


async def test_explain_wrong_answer_is_grounded(synthetic_kb, db_session, monkeypatch):
    course = await db_session.get(Course, synthetic_kb["course_id"])
    answer = _answer(course, synthetic_kb["student_id"])

    async def student_answers(db, student_id, course_id=None, *, audience, **kw):
        assert audience == "student"
        return [answer]

    monkeypatch.setattr(quiz_feedback.quiz_read, "student_answers", student_answers)
    out = await quiz_feedback.explain_answer(db_session, synthetic_kb["student_id"], course, 1, 1)

    assert out["source_type"] == SOURCE_COURSE, "the synthetic notes cover boundary value analysis"
    assert out["citations"], "a course explanation must cite the materials"
    assert {c["material_id"] for c in out["citations"]} <= set(synthetic_kb["material_ids"].values())
    assert "$" not in out["content"] and "\\" not in out["content"]
    assert "boundar" in out["content"].lower()
