"""Interfaces shared with other modules (see the FYP2 plan doc, "Shared interfaces").

Functions provided BY Module 8 to others live in search.py (search_materials) and here
(list_course_topics, get_confusion_topics). Module 8 reads Module 6
(quiz, owned by Shino) through `app.services.quiz_read` (docs/interfaces.md).
"""
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.services import quiz_read


# ── Needed from Module 6 (Quiz) ──────────────────────────────────────────────

async def quiz_locked(db: AsyncSession, student_id: int | None, course_id: int) -> bool:
    """FR-820: the student is taking a graded quiz of this course right now, so the assistant refuses
    course help for it. Lecturers' chats (no student id) are never locked. Game quizzes never lock."""
    return student_id is not None and await quiz_read.has_active_graded_attempt(db, student_id, course_id)


# ── Provided to Module 6 / Module 7 ── sample data until implemented ─────────

@dataclass
class CourseTopic:
    name: str
    material_ids: list[int]


@dataclass
class ConfusionTopic:
    topic: str
    distinct_students: int
    covered_by_materials: bool


async def list_course_topics(course_id: int) -> list[CourseTopic]:
    """Topics extracted from the course materials (for M6's topic picker, M7 per-topic stats).
    TODO(M8): derive from material titles/headings. Returns fixed sample data for now."""
    return [CourseTopic("Black-box testing techniques", []), CourseTopic("White-box testing and coverage", [])]


async def get_confusion_topics(course_id: int, since: datetime, min_students: int = 3) -> list[ConfusionTopic]:
    """What students ask the assistant about, grouped into topics, anonymised.
    Only topics asked by at least `min_students` distinct students are returned.
    TODO(M8, Week 10): cluster ai_chat_messages.retrieval_query. Sample data for now."""
    return [ConfusionTopic("Boundary value analysis", 5, True), ConfusionTopic("Mutation testing", 3, False)]
