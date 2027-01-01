"""Learning help from quiz results (FR-820 to FR-824), over Module 6's quiz read interface.

- FR-820: `integrations.quiz_locked` - the assistant refuses course help while a graded quiz runs.
- FR-821/FR-822: `weak_topics` - a student's weak topics from their wrong answers, each with the material
  sections to study (and the topic for the external-resource search, FR-812). No LLM: the topics come from
  the quiz questions, the sections from the course search.
- FR-823: `explain_answer` - why one of the student's answers was wrong, cited from the materials (LLM).
- FR-824: `class_missed` - for lecturers, the topics and questions the class most often gets wrong, with the
  sections to revisit. No LLM and no names: counts only.

What a student sees always goes through `audience="student"`, so only quizzes whose marks and answers the
lecturer has released count (FR-616, NFR-11). `quiz_read` checks no permissions: the routers check the
student is enrolled / the lecturer teaches the course first (NFR-04).
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.services import quiz_read
from app.services.kb import llm
from app.services.kb.answer_format import clean_latex
from app.services.kb.assistant import format_passages, parse_answer
from app.services.kb.search import Passage, search_materials
from app.services.kb.trends import students_needed
from app.services.quiz_read import StudentQuizAnswer

# A game is played fast and for fun, so its answers count half as much as a graded quiz's
# (functional-requirements.md, "Game vs graded quizzes").
GAME_WEIGHT = 0.5
# A topic is weak when the student got under this share of it right (weighted) ...
WEAK_BELOW = 0.7
# ... and lost at least this much weight on it: one graded question, or two game questions.
MIN_MISSED_WEIGHT = 1.0
SECTIONS_PER_TOPIC = 3
MISSED_QUESTIONS_SHOWN = 5


def _weight(a: StudentQuizAnswer) -> float:
    return GAME_WEIGHT if a.quiz_type == "game" else 1.0


def _missed(a: StudentQuizAnswer) -> bool:
    """Wrong or left unanswered; an answer still waiting for its grade is neither."""
    return not a.pending and not a.correct


def _option_text(a: StudentQuizAnswer, index: int | None) -> str | None:
    if index is None or not a.options or not 0 <= index < len(a.options):
        return None
    return a.options[index]


def given_answer(a: StudentQuizAnswer) -> str | None:
    return _option_text(a, a.option_index) if a.question_type == "mcq" else a.answer_text


def right_answer(a: StudentQuizAnswer) -> str | None:
    return _option_text(a, a.correct_option_index) if a.question_type == "mcq" else a.suggested_answer


def section_of(p: Passage) -> dict:
    """A material section in the same shape as a chat citation, so the apps open it the same way."""
    return {
        "material_id": p.material_id, "title": p.title, "section": p.section_name,
        "location": p.location_label, "location_type": p.location_type,
        "location_start": p.location_start, "location_end": p.location_end, "snippet": p.text[:280],
    }


async def _sections(db: AsyncSession, course_id: int, topic: str, questions: list[str]) -> list[dict]:
    """The course sections that best match the topic and the questions missed on it."""
    query = " ".join([topic, *questions[:2]])
    passages = await search_materials(db, course_id, query, k=SECTIONS_PER_TOPIC)
    return [{**section_of(p), "n": n} for n, p in enumerate(passages, start=1)]


# ── FR-821 / FR-822 ──────────────────────────────────────────────────────────

@dataclass
class WeakTopic:
    topic: str
    missed: int                 # questions missed (wrong or unanswered), graded and game
    answered: int               # questions graded on this topic (not pending)
    correct_rate: float         # weighted: a game answer counts GAME_WEIGHT
    missed_questions: list[str] = field(default_factory=list)
    questions: list[dict] = field(default_factory=list)     # the same questions with their ids, for FR-823
    sections: list[dict] = field(default_factory=list)


def find_weak_topics(answers: list[StudentQuizAnswer]) -> list[WeakTopic]:
    """One student's weak topics, weakest first (FR-821). Questions without a topic can't be grouped and
    are left out; pending answers don't count either way."""
    groups: dict[str, list[StudentQuizAnswer]] = defaultdict(list)
    names: dict[str, str] = {}
    for a in answers:
        if a.topic and a.topic.strip() and not a.pending:
            key = a.topic.strip().lower()           # "Boundary values" and "boundary values" are one topic
            names.setdefault(key, a.topic.strip())
            groups[key].append(a)
    weak = []
    for key, rows in groups.items():
        total = sum(_weight(a) for a in rows)
        lost = sum(_weight(a) for a in rows if _missed(a))
        rate = (total - lost) / total
        if lost >= MIN_MISSED_WEIGHT and rate < WEAK_BELOW:
            missed = [a for a in rows if _missed(a)]
            newest: dict[str, StudentQuizAnswer] = {}       # newest first, once each
            for a in reversed(missed):
                newest.setdefault(a.question_text, a)
            shown = list(newest.values())[:MISSED_QUESTIONS_SHOWN]
            weak.append(WeakTopic(
                topic=names[key], missed=len(missed), answered=len(rows), correct_rate=round(rate, 3),
                missed_questions=[a.question_text for a in shown],
                questions=[{"quiz_id": a.quiz_id, "quiz_title": a.quiz_title, "question_id": a.question_id,
                            "question_text": a.question_text} for a in shown]))
    weak.sort(key=lambda t: (t.correct_rate, -t.missed, t.topic.lower()))
    return weak


async def weak_topics(db: AsyncSession, student_id: int, course_id: int) -> list[WeakTopic]:
    """FR-821 with the material sections to study for each weak topic (FR-822)."""
    answers = await quiz_read.student_answers(db, student_id, course_id, audience="student")
    topics = find_weak_topics(answers)
    for t in topics:
        t.sections = await _sections(db, course_id, t.topic, t.missed_questions)
    return topics


# ── FR-823 ───────────────────────────────────────────────────────────────────

class AnswerNotFound(Exception):
    """No released, wrong answer of this student to that question."""


_EXPLAIN_PROMPT = """You are the SmartClass learning assistant for {course}, a course at Universiti Malaya.
A student got a quiz question wrong and asks why. Explain it kindly and briefly:
1. Say what the correct answer is and why it is correct.
2. Say what is wrong with the student's answer (or, if they left it blank, what they needed to know).
3. Point to what to review.

Rules:
- Use the numbered course material passages and cite every fact you take from them with its number in
  square brackets, like [2] or [1][3]. Never invent citations.
- If the passages do not cover the question, explain from general knowledge, start with "This isn't covered
  in your course materials, so here's a general explanation:" and cite nothing.
- The correct answer below is the lecturer's: never say it is wrong.
- Plain text for a phone: no LaTeX, no $ signs, no backslash commands. At most about 150 words."""


def _explain_messages(course, a: StudentQuizAnswer, passages: list[Passage]) -> list[dict]:
    lines = [f"Question: {a.question_text}"]
    if a.options:
        lines.append("Options: " + "; ".join(f"{chr(65 + i)}. {o}" for i, o in enumerate(a.options)))
    lines.append(f"Student's answer: {given_answer(a) or '(left blank)'}")
    lines.append(f"Correct answer: {right_answer(a) or '(not given)'}")
    if a.explanation:
        lines.append(f"Lecturer's explanation: {a.explanation}")
    if a.topic:
        lines.append(f"Topic: {a.topic}")
    materials = format_passages(passages) if passages else "(No course material passages match this question.)"
    return [
        {"role": "system", "content": _EXPLAIN_PROMPT.format(course=f"{course.code} {course.name}")},
        {"role": "user", "content": f"Course material passages:\n\n{materials}\n\n" + "\n".join(lines)},
    ]


async def explain_answer(db: AsyncSession, student_id: int, course, quiz_id: int, question_id: int) -> dict:
    """Why the student's answer to one released question was wrong, with citations (FR-823).
    Raises AnswerNotFound when there is no such wrong answer the student may see; LLMUnavailable
    propagates (the router maps it to 503)."""
    answers = await quiz_read.student_answers(db, student_id, course.id, audience="student")
    mine = [a for a in answers if a.quiz_id == quiz_id and a.question_id == question_id and _missed(a)]
    if not mine:
        raise AnswerNotFound
    a = mine[-1]
    query = " ".join(filter(None, [a.topic, a.question_text, right_answer(a)]))
    passages = await search_materials(db, course.id, query, k=settings.ASSISTANT_TOP_K)
    raw = await llm.chat(_explain_messages(course, a, passages))
    content, citations, source = parse_answer(clean_latex(raw), passages)
    return {"quiz_id": a.quiz_id, "question_id": a.question_id, "question_text": a.question_text,
            "your_answer": given_answer(a), "correct_answer": right_answer(a), "content": content,
            "citations": citations, "source_type": source}


# ── FR-824 ───────────────────────────────────────────────────────────────────

@dataclass
class MissedTopic:
    topic: str
    students_missed: int        # distinct students with at least one wrong answer on it
    students_answered: int      # distinct students graded on it
    wrong_rate: float           # of graded answers on it (graded and game alike: counts, not a score)
    sections: list[dict] = field(default_factory=list)


@dataclass
class MissedQuestion:
    quiz_id: int
    quiz_title: str
    question_number: int
    question_text: str
    topic: str | None
    correct_answer: str | None
    wrong: int
    answered: int
    wrong_rate: float


MISSED_PERCENT = 20     # of the students who answered: a few wrong in a big class is normal


def find_class_missed(answers: list[StudentQuizAnswer], limit: int = 5) -> tuple[list[MissedTopic],
                                                                                 list[MissedQuestion]]:
    """The class's most-missed topics and questions (FR-824), most missed first. Only what at
    least MISSED_PERCENT of the students who answered got wrong, and never fewer than 3 students;
    pending answers don't count."""
    by_topic: dict[str, list[StudentQuizAnswer]] = defaultdict(list)
    names: dict[str, str] = {}
    by_question: dict[tuple[int, int], list[StudentQuizAnswer]] = defaultdict(list)
    for a in answers:
        if a.pending:
            continue
        by_question[a.quiz_id, a.question_id].append(a)
        if a.topic and a.topic.strip():
            key = a.topic.strip().lower()
            names.setdefault(key, a.topic.strip())
            by_topic[key].append(a)

    topics = []
    for key, rows in by_topic.items():
        missed_by = {a.student_id for a in rows if _missed(a)}
        answered_by = {a.student_id for a in rows}
        if len(missed_by) >= students_needed(len(answered_by), MISSED_PERCENT):
            topics.append(MissedTopic(
                topic=names[key], students_missed=len(missed_by), students_answered=len(answered_by),
                wrong_rate=round(sum(_missed(a) for a in rows) / len(rows), 3)))
    topics.sort(key=lambda t: (-t.students_missed, -t.wrong_rate, t.topic.lower()))

    questions = []
    for rows in by_question.values():
        wrong = [a for a in rows if _missed(a)]
        answered_by = {a.student_id for a in rows}
        if len({a.student_id for a in wrong}) >= students_needed(len(answered_by), MISSED_PERCENT):
            first = rows[0]
            questions.append(MissedQuestion(
                quiz_id=first.quiz_id, quiz_title=first.quiz_title, question_number=first.question_number,
                question_text=first.question_text, topic=first.topic, correct_answer=right_answer(first),
                wrong=len(wrong), answered=len(rows), wrong_rate=round(len(wrong) / len(rows), 3)))
    questions.sort(key=lambda q: (-q.wrong, -q.wrong_rate, q.quiz_id, q.question_number))
    return topics[:limit], questions[:limit]


async def class_missed(db: AsyncSession, course_id: int) -> dict:
    """FR-824 for the lecturer: most-missed topics (with sections to revisit) and questions."""
    topics, questions = find_class_missed(await quiz_read.course_answers(db, course_id))
    for t in topics:
        asked = [q.question_text for q in questions if q.topic and q.topic.strip().lower() == t.topic.lower()]
        t.sections = await _sections(db, course_id, t.topic, asked)
    return {"topics": topics, "questions": questions}
