"""AI quiz draft from a lecturer's prompt (FR-601–FR-603).

1. The LLM reads the settings, question counts and topics from the prompt.
2. Passages come from the course knowledge base through `retrieval_api.search` (FR-814). Chosen
   materials, and a Moodle section named in the prompt ("5 mcq from week 5 section"), are read whole
   when the prompt names no topic or the search misses them.
3. The LLM writes the questions; `checks` validates them (one corrected try).
4. Only then the draft is saved, every question unapproved (FR-604).

`LLMUnavailable` / `LLMMalformedOutput` propagate before anything is written.
"""
from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Callable, Hashable, Iterable
from typing import TypeVar

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.class_ import Course
from app.models.knowledge import MAT_INDEXED, KbMaterial
from app.models.quiz import TITLE_MAX_CHARS
from app.models.user import User
from app.schemas.quiz import AiScope, QuestionIn, QuizCreate, QuizDetailOut, QuizDraftIn
from app.services import quiz_store
from app.services.kb import llm, retrieval_api
from app.services.kb.search import Passage, material_passages
from app.services.quiz import fake, prompts
from app.services.quiz.checks import NotCovered, PlanReply, TooFewQuestions, check_plan, check_questions

T = TypeVar("T")

SEARCH_K = 12
# Search has no filter by material or week, so it is asked for everything it can rank (30 vector +
# 30 keyword hits) and filtered here.
SEARCH_WIDE_K = 60


def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=detail)


# ── LLM with a corrected try ─────────────────────────────────────────────────

_sleep = asyncio.sleep      # replaced in tests


def _rate_wait(exc: Exception) -> float | None:
    """Seconds until the provider's per-minute limit frees up; None for any other error."""
    cause = exc.__cause__
    if isinstance(exc, llm.LLMQuotaExhausted) or getattr(cause, "status_code", None) != 429:
        return None
    try:
        wait = float(cause.response.headers["retry-after"]) + 1
    except (AttributeError, KeyError, ValueError):
        wait = 30.0
    return wait if wait <= settings.QUIZ_DRAFT_RATE_WAIT_SECONDS else None


async def _chat(messages: list[dict], **options) -> dict:
    """`llm.chat_json`, tried once more after the wait the provider's per-minute limit asks for."""
    try:
        return await llm.chat_json(messages, **options)
    except llm.LLMMalformedOutput:
        raise
    except llm.LLMUnavailable as exc:
        wait = _rate_wait(exc)
        if wait is None:
            raise
    await _sleep(wait)
    return await llm.chat_json(messages, **options)


async def ask(messages: list[dict], check: Callable[[dict], T], *, max_tokens: int) -> T:
    """The checked reply. When `check` raises a ValueError the model gets one more try, told what was
    wrong; a second ValueError is raised as it is. With `LLM_FAKE` (E2E runs) the reply is canned."""
    if settings.LLM_FAKE:
        return check(fake.reply(messages))
    data = await _chat(messages, max_tokens=max_tokens)
    try:
        return check(data)
    except ValueError as exc:
        problem = str(exc)
    again = prompts.correction_messages(messages, json.dumps(data, ensure_ascii=False), problem)
    return check(await _chat(again, max_tokens=max_tokens, retries=0))


# ── settings (FR-601) ────────────────────────────────────────────────────────

async def read_plan(prompt: str) -> PlanReply:
    try:
        return await ask(prompts.plan_messages(prompt, quiz_store.clock()), check_plan,
                         max_tokens=settings.QUIZ_DRAFT_PLAN_TOKENS)
    except ValueError as exc:
        raise llm.LLMMalformedOutput(f"settings: {exc}") from None


def question_counts(plan: PlanReply) -> dict[str, int]:
    """How many of each type. 422 when the prompt asks for more than one draft may have."""
    mcq, short = plan.mcq_count or 0, plan.short_count or 0
    if mcq + short == 0:
        mcq = settings.QUIZ_DRAFT_DEFAULT_QUESTIONS
    if mcq + short > settings.QUIZ_DRAFT_MAX_QUESTIONS:
        raise _invalid(f"A draft can have at most {settings.QUIZ_DRAFT_MAX_QUESTIONS} questions. "
                       "Ask for fewer; you can add more to the draft afterwards.")
    return {"mcq": mcq, "short": short}


def quiz_settings(plan: PlanReply, course: Course) -> dict:
    """The full settings of the new quiz; 422 when the prompt's settings don't fit together."""
    values = quiz_store.resolve_settings(None, {
        "type": "graded",       # private and never ranked, unless the prompt says game (FR-605)
        "title": f"{course.code} quiz"[:TITLE_MAX_CHARS],
        **plan.settings(),
    })
    quiz_store.ensure_future_close(values)
    return values


# ── passages (FR-814) ────────────────────────────────────────────────────────

_ALIASES = {"w": "week", "wk": "week", "ch": "chapter", "chap": "chapter", "lec": "lecture", "lect": "lecture"}


# said after a numbered section, never part of its name: "week 5 slides" (but "Lecture notes" is a name)
_FILLER = {"slide", "slides", "material", "materials", "note", "notes", "file", "files"}


def _words(text: str) -> list[str]:
    """"Wk05_Testing.pptx" -> week, 5, testing, pptx: so "week 5" finds it and "week 50" doesn't."""
    parts = re.findall(r"\d+|[^\W\d_]+", text.casefold())
    return [_ALIASES.get(p, p) if not p.isdigit() else (p.lstrip("0") or "0") for p in parts]


def _section_words(section: str) -> list[str]:
    want = _words(section)
    while len(want) > 1 and (want[-1] in ("section", "sections")
                             or want[-1] in _FILLER and any(w.isdigit() for w in want)):
        want.pop()
    return want


def in_section(item: Passage | KbMaterial, section: str) -> bool:
    """The Moodle section or file name of a passage or material contains the words of `section` in a row."""
    want = _section_words(section)
    for name in (item.section_name or "", item.title):
        have = _words(name)
        if want and any(have[i:i + len(want)] == want for i in range(len(have) - len(want) + 1)):
            return True
    return False


def interleave(passages: Iterable[Passage], key: Callable[[Passage], Hashable]) -> list[Passage]:
    """Take turns between the groups, keeping each group's order, so one topic or file can't fill
    every place."""
    groups: dict[Hashable, list[Passage]] = {}
    for p in passages:
        groups.setdefault(key(p), []).append(p)
    lists = list(groups.values())
    return [g[i] for i in range(max(map(len, lists), default=0)) for g in lists if i < len(g)]


async def selected_passages(course_id: int, material_ids: list[int]) -> list[Passage]:
    """Every passage of the chosen materials, in reading order. Ids of another course give nothing."""
    async with AsyncSessionLocal() as db:
        ids = (await db.execute(
            select(KbMaterial.id).where(KbMaterial.course_id == course_id, KbMaterial.id.in_(material_ids))
            .order_by(KbMaterial.id))).scalars().all()
        return [p for material_id in ids for p in await material_passages(db, material_id)]


async def section_materials(course_id: int, sections: list[str]) -> list[int]:
    """The indexed materials in the named parts of the course, in the course's order."""
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(
            select(KbMaterial).where(KbMaterial.course_id == course_id, KbMaterial.status == MAT_INDEXED)
            .order_by(KbMaterial.section_name, KbMaterial.title))).scalars().all()
    return [m.id for m in rows if any(in_section(m, s) for s in sections)]


async def titled_materials(course_id: int, titles: Iterable[str]) -> list[int]:
    """The indexed materials with these titles, as questions name their source."""
    async with AsyncSessionLocal() as db:
        return list((await db.execute(
            select(KbMaterial.id).where(KbMaterial.course_id == course_id, KbMaterial.status == MAT_INDEXED,
                                        KbMaterial.title.in_(set(titles))).order_by(KbMaterial.id))).scalars())


def spread(passages: list[Passage], limit: int) -> list[Passage]:
    """At most `limit` passages, shared between the materials and taken evenly from the start to the
    end of each one."""
    by_material: dict[int, list[Passage]] = {}
    for p in passages:
        by_material.setdefault(p.material_id, []).append(p)
    picked = []
    for own in by_material.values():
        n = min(len(own), -(-limit // len(by_material)))
        picked += [own[i * len(own) // n] for i in range(n)]
    return interleave(picked, lambda p: p.material_id)[:limit]


async def find_passages(course_id: int, prompt: str, plan: PlanReply,
                        material_ids: list[int] | None) -> list[Passage]:
    """The course passages to draft from; 422 when there are none.

    Chosen materials are a hard limit. The search ranks the whole course, so it can miss them all; then,
    and when the prompt names no topic to search for ("1 mcq"), passages are spread over them.

    Weeks or chapters named in the prompt are followed when a material matches; when none does, the
    whole course is used, unless the lecturer wants only the material (then drafting from another week
    would be wrong). With no topic named, everything in those weeks is read, not just what a search finds."""
    if plan.sections:
        named = await section_materials(course_id, plan.sections)
        if material_ids:
            named = [i for i in named if i in set(material_ids)]
        if named and not plan.topics:
            passages = await selected_passages(course_id, named)
            if passages:
                return spread(passages, settings.QUIZ_DRAFT_MAX_PASSAGES)
    else:
        named = []
    narrowed = bool(material_ids or plan.sections)
    queries = list(dict.fromkeys(plan.topics + (plan.sections if narrowed else []))) or [prompt]
    found: dict[int, tuple[int, Passage]] = {}
    for n, query in enumerate(queries if plan.topics or not material_ids else []):
        for p in await retrieval_api.search(course_id, query, k=SEARCH_WIDE_K if narrowed else SEARCH_K):
            found.setdefault(p.chunk_id, (n, p))
    query_of = {p.chunk_id: n for n, p in found.values()}
    passages = [p for _, p in found.values()]

    whole = False
    if material_ids:
        passages = [p for p in passages if p.material_id in set(material_ids)]
        if not passages:
            passages, whole = await selected_passages(course_id, material_ids), True
        if not passages:
            raise _invalid("The selected materials have no text to draft from. Check that they are indexed.")
    if plan.sections:
        matching = [p for p in passages if any(in_section(p, s) for s in plan.sections)]
        if matching:
            passages = matching
        elif named and (everything := await selected_passages(course_id, named)):
            passages, whole = everything, True      # the topic is not in that week's best hits
        elif plan.only_material and not material_ids:
            raise _invalid(f"No indexed course material matches \"{', '.join(plan.sections)}\".")
        elif not whole:   # hits for the words "week 5" alone say nothing about the topic
            passages = [p for p in passages if query_of[p.chunk_id] < len(plan.topics)] or passages
    if not passages:
        raise _invalid("This course has no indexed materials for this request. Sync the course materials, "
                       "or write the questions by hand.")
    if whole:
        return spread(passages, settings.QUIZ_DRAFT_MAX_PASSAGES)
    key = (lambda p: p.material_id) if material_ids else (lambda p: query_of[p.chunk_id])
    return interleave(passages, key)[:settings.QUIZ_DRAFT_MAX_PASSAGES]


# ── questions (FR-602, FR-603) ───────────────────────────────────────────────

async def write_questions(course: Course, prompt: str, passages: list[Passage], counts: dict[str, int],
                          only_material: bool, taken: Iterable[str] = (),
                          difficulty: str = "intermediate") -> list[QuestionIn]:
    def build(some: list[Passage]) -> list[dict]:
        return prompts.draft_messages(f"{course.code} {course.name}", prompt, some, mcq=counts["mcq"],
                                      short=counts["short"], only_material=only_material, difficulty=difficulty)

    passages = prompts.fit(passages, build, settings.QUIZ_DRAFT_PROMPT_TOKENS)
    messages = build(passages)

    def check(data: dict) -> list[QuestionIn]:
        return check_questions(data, passages, counts=counts, only_material=only_material, taken=taken)

    try:
        return await ask(messages, check, max_tokens=settings.QUIZ_DRAFT_OUTPUT_TOKENS)
    except NotCovered:
        raise _invalid("The course material doesn't cover this request. Change the topic, or allow "
                       "questions beyond the material.") from None
    except TooFewQuestions as exc:
        if only_material:
            raise _invalid("The course material is too short for that many questions. Ask for fewer, or allow "
                           "questions beyond the material.") from None
        raise llm.LLMMalformedOutput(f"questions: {exc}") from None
    except ValueError as exc:
        raise llm.LLMMalformedOutput(f"questions: {exc}") from None


async def create_draft(db: AsyncSession, actor: User, body: QuizDraftIn) -> QuizDetailOut:
    await quiz_store.ensure_teaches_course(db, actor, body.course_id)
    course = await db.get(Course, body.course_id)
    await db.commit()       # nothing written yet: give the connection back while the LLM works

    plan = await read_plan(body.prompt)
    counts = question_counts(plan)
    values = quiz_settings(plan, course)
    only_material = bool(plan.only_material)
    passages = await find_passages(course.id, body.prompt, plan, body.material_ids)
    difficulty = plan.difficulty or "intermediate"
    questions = await write_questions(course, body.prompt, passages, counts, only_material, difficulty=difficulty)
    scope = AiScope(only_material=only_material, material_ids=body.material_ids, sections=plan.sections,
                    difficulty=difficulty)
    # create() checks the course access again: it may have changed while the LLM worked
    return await quiz_store.create(db, actor, QuizCreate(course_id=course.id, **values), questions, scope)
