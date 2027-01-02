"""Changing a draft with the AI (FR-604).

- `regenerate` writes one new question in place of another, of the same type.
- `refine` follows a further prompt ("make question 3 harder"): the LLM says what the request is
  about, passages are found for that, and it replies with a list of changes. Questions it doesn't
  list are never touched. In the "add" mode it may only add questions.
- `undo` takes back the last of these changes, until the lecturer changes the questions by hand.

Both keep to the quiz's `ai_scope` (chosen materials, named weeks, "only the material"); a refine
prompt that says otherwise about "only the material" changes it for the quiz. What the AI writes is
checked like a new draft and is unapproved.

No lock or transaction is held while the LLM works. The draft is compared afterwards, under the
lock: if someone changed it meanwhile, nothing is saved (409).
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.class_ import Course
from app.models.quiz import Quiz, QuizQuestion
from app.models.user import User
from app.schemas.quiz import (
    AiScope, QuestionIn, QuestionOut, QuestionRegenerateIn, QuizDetailOut, QuizRefineIn, QuizUpdate,
)
from app.services import quiz_questions, quiz_store
from app.services.kb import llm
from app.services.kb.search import Passage
from app.services.quiz import prompts
from app.services.quiz.checks import (
    Changes, NothingChanged, PlanReply, RefinePlan, check_changes, check_refine_plan,
)
from app.services.quiz.draft import (
    ask, find_passages, interleave, section_materials, titled_materials, write_questions,
)


# ── the draft, before and after the LLM works ────────────────────────────────

@dataclass(frozen=True)
class Draft:
    course: Course
    scope: AiScope
    questions: list[QuestionOut]
    settings: dict


async def _read(db: AsyncSession, actor: User, quiz_id: int) -> Draft:
    """The draft as it is now; 403 / 409 as for any change. The caller commits, which frees the lock."""
    quiz = await quiz_store.editable(db, actor, quiz_id)
    return Draft(
        course=await db.get(Course, quiz.course_id),
        scope=AiScope.model_validate(quiz.ai_scope or {}),
        questions=[QuestionOut.model_validate(q) for q in await quiz_store.questions_of(db, quiz.id)],
        settings={name: getattr(quiz, name) for name in quiz_store.SETTINGS})


async def _lock(db: AsyncSession, actor: User, quiz_id: int) -> tuple[Quiz, list[QuizQuestion]]:
    quiz = await quiz_store.editable(db, actor, quiz_id)
    return quiz, await quiz_store.questions_of(db, quiz.id)


def _same(row: QuizQuestion, seen: QuestionOut) -> bool:
    """The question still reads as it did (its place and approval may have changed)."""
    return row.id == seen.id and quiz_questions.content(row) == seen.model_dump(include=set(quiz_questions.CONTENT))


def _changed() -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT,
                         detail="The draft was changed while the AI was working. Check it and try again.")


# Cyrillic to the Indic, Thai and other Asian scripts, Japanese, Chinese, Korean. Not Greek: formulas use it.
_OTHER_SCRIPT = re.compile("[\u0400-\u1cff\u3040-\u9fff\uac00-\ud7af\uf900-\ufaff]")


def _query(q: QuestionOut) -> str:
    """What to search the materials with. The search only knows English, so a question in another
    script is found by its topic alone."""
    if q.topic and _OTHER_SCRIPT.search(q.text):
        return q.topic
    return f"{q.topic} {q.text}" if q.topic else q.text


async def _with_own_source(course_id: int, questions: list[QuestionOut], material_ids: list[int] | None) -> list[int] | None:
    """The materials to use for a change to these questions: the draft's, and the files the questions came
    from, which a later choice of materials may have left out."""
    titles = {q.source_file for q in questions if q.source_file}
    if not material_ids or not titles:
        return material_ids
    return list(dict.fromkeys([*material_ids, *await titled_materials(course_id, titles)]))


# ── undo ─────────────────────────────────────────────────────────────────────

def _before(quiz: Quiz, rows: list[QuizQuestion]) -> dict:
    """The draft as it is now, to keep in `ai_undo` once the AI's change is made."""
    settings = {name: getattr(quiz, name) for name in quiz_store.SETTINGS}
    for name in ("opens_at", "closes_at"):
        if settings[name] is not None:
            settings[name] = settings[name].isoformat()
    return {"scope": quiz.ai_scope, "settings": settings,
            "questions": [{"id": q.id, "approved": q.approved, "content": quiz_questions.content(q)} for q in rows]}


async def _saved(db: AsyncSession, quiz: Quiz, before: dict) -> QuizDetailOut:
    await db.flush()
    quiz.ai_undo = {**before, "after": quiz_store.fingerprint(quiz, await quiz_store.questions_of(db, quiz.id))}
    return await quiz_questions.saved(db, quiz)


async def undo(db: AsyncSession, actor: User, quiz_id: int) -> QuizDetailOut:
    """The draft as it was before the last AI change. Questions that change didn't touch keep the
    approval they have now. 409 when there is nothing to undo."""
    quiz, rows = await _lock(db, actor, quiz_id)
    if not quiz_store.can_undo_ai(quiz, rows):
        raise HTTPException(status.HTTP_409_CONFLICT,
                            detail="There is no AI change to undo, or the questions were changed after it.")
    now_by_id = {q.id: q for q in rows}
    old_state = quiz.ai_undo
    old = old_state["questions"]
    for row in rows:
        if row.id not in {q["id"] for q in old}:
            await quiz_questions.remove(db, quiz, row)
    restored = []
    for position, q in enumerate(old):
        row, content = now_by_id.get(q["id"]), QuestionIn.model_validate(q["content"])
        if row is None:
            row = quiz_questions.append(db, quiz, position, content)
            row.id, row.approved = q["id"], q["approved"]
        elif quiz_questions.content(row) != q["content"]:
            quiz_questions.put(quiz, row, content)
            row.approved = q["approved"]
        restored.append(row)
    quiz_questions.renumber(quiz, restored)
    quiz.ai_scope, quiz.ai_undo = old_state["scope"], None
    for name, value in old_state.get("settings", {}).items():
        if name in {"opens_at", "closes_at"} and value is not None:
            value = datetime.fromisoformat(value)
        setattr(quiz, name, value)
    return await quiz_questions.saved(db, quiz)


# ── one question ─────────────────────────────────────────────────────────────

async def regenerate(db: AsyncSession, actor: User, quiz_id: int, question_id: int,
                     body: QuestionRegenerateIn) -> QuizDetailOut:
    draft = await _read(db, actor, quiz_id)
    old = quiz_questions.find(draft.questions, question_id)
    await db.commit()

    scope = draft.scope
    about = [body.instruction] if body.instruction else []
    only_material = scope.only_material
    other_script = bool(_OTHER_SCRIPT.search(body.instruction or ""))
    if body.instruction and (only_material or other_script):
        asked = await read_request(body.instruction, [old])
        if other_script:
            about = asked.topics        # in English, to search with
        if asked.extended_questions or asked.add_origins == ["extended"] or asked.only_material is False:
            only_material = False       # this question may go beyond the material; the quiz stays as it is
    topics = list(dict.fromkeys([_query(old), *about]))
    plan = PlanReply(topics=topics, sections=scope.sections, only_material=only_material)
    passages = await find_passages(draft.course.id, old.text, plan,
                                   await _with_own_source(draft.course.id, [old], scope.material_ids))
    others = [q.text for q in draft.questions if q.id != old.id]
    counts = {"mcq": 0, "short": 0, old.type: 1}
    [new] = await write_questions(draft.course, prompts.regenerate_request(old, others, body.instruction), passages,
                                  counts, only_material, taken=[old.text, *others],
                                  difficulty=scope.difficulty)

    quiz, rows = await _lock(db, actor, quiz_id)
    row = next((r for r in rows if r.id == old.id), None)
    if row is None or not _same(row, old):
        raise _changed()
    before = _before(quiz, rows)
    quiz_questions.put(quiz, row, new)
    return await _saved(db, quiz, before)


# ── the whole draft ──────────────────────────────────────────────────────────

async def read_request(prompt: str, questions: list[QuestionOut], current_settings: dict | None = None, *,
                       add_only: bool = False) -> RefinePlan:
    try:
        return await ask(prompts.refine_plan_messages(prompt, questions, current_settings, quiz_store.clock(),
                                                       add_only=add_only),
                         lambda data: check_refine_plan(data, len(questions)),
                         max_tokens=settings.QUIZ_DRAFT_PLAN_TOKENS)
    except ValueError as exc:
        raise llm.LLMMalformedOutput(f"request: {exc}") from None


async def request_passages(course_id: int, prompt: str, plan: RefinePlan, questions: list[QuestionOut],
                           scope: AiScope, picked: bool = True) -> list[Passage]:
    """Passages for the questions the request changes and for the topics or weeks it names, taking
    turns. A week named in the request replaces the quiz's own weeks, but for its topics only; it also
    replaces the materials the draft was made from, unless the lecturer `picked` materials for this request."""
    async def find(topics: list[str], sections: list[str], material_ids: list[int] | None) -> list[Passage]:
        reply = PlanReply(topics=list(dict.fromkeys(topics)), sections=sections, only_material=scope.only_material)
        return await find_passages(course_id, prompt, reply, material_ids)

    groups = []
    changed = [_query(questions[n - 1]) for n in plan.questions][:settings.QUIZ_DRAFT_MAX_PASSAGES]
    if changed:
        own = scope.material_ids if picked else await _with_own_source(
            course_id, [questions[n - 1] for n in plan.questions], scope.material_ids)
        groups.append(await find(changed, scope.sections, own))
    if plan.topics or plan.sections or not changed:
        material_ids = scope.material_ids
        if material_ids and plan.sections and not picked:
            material_ids = await section_materials(course_id, plan.sections) or material_ids
        groups.append(await find(plan.topics, plan.sections or scope.sections, material_ids))
    group_of: dict[int, int] = {}
    unique: dict[int, Passage] = {}
    for n, group in enumerate(groups):
        for p in group:
            group_of.setdefault(p.chunk_id, n)
            unique.setdefault(p.chunk_id, p)
    return interleave(unique.values(), lambda p: group_of[p.chunk_id])[:settings.QUIZ_DRAFT_MAX_PASSAGES]


def _nothing(draft: Draft, plan: RefinePlan, add_only: bool, only_material: bool) -> HTTPException:
    """422 that says why nothing was changed and what to write instead."""
    if plan.missing_questions and not plan.questions:
        numbers, total = plan.missing_questions, len(draft.questions)
        detail = (f"There is no question {', '.join(map(str, numbers))}: this draft has {total} "
                  f"question{'' if total == 1 else 's'}.")
    else:
        detail = (f"The AI found nothing to {'add' if add_only else 'change'} for this request" +
                  (", or the course material doesn't cover it" if only_material else "") +
                  (". To change the questions you have, choose “Change existing”." if add_only
                   else ". Say which questions to change, or edit them by hand."))
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=detail)


async def write_changes(draft: Draft, prompt: str, passages: list[Passage], plan: RefinePlan, scope: AiScope,
                        add_only: bool = False) -> Changes:
    """The checked changes; empty when the AI finds nothing to do."""
    counts = None
    if plan.add_mcq_count is not None or plan.add_short_count is not None:
        counts = {"mcq": plan.add_mcq_count or 0, "short": plan.add_short_count or 0}
    turned = {} if add_only else {**dict.fromkeys(plan.extended_questions, "extended"),
                                  **dict.fromkeys(plan.material_questions, "from_material")}
    # "Nothing" is a fair answer when the new questions have to come from material that may not cover them
    may_lack_material = scope.only_material and "extended" not in plan.add_origins
    must_add = bool((counts or plan.add_origins) and not may_lack_material)
    must_change = must_add or bool(plan.questions and not add_only)
    # the answers of questions that stay as they are aren't needed
    whole = plan.questions if plan.questions or add_only else None

    def build(some: list[Passage]) -> list[dict]:
        return prompts.refine_messages(f"{draft.course.code} {draft.course.name}", prompt, draft.questions, some,
                                       only_material=scope.only_material, add_only=add_only,
                                       difficulty=scope.difficulty, expected_add_counts=counts,
                                       required_add_origins=plan.add_origins, required_origins=turned,
                                       must_add=must_add, whole=whole)

    passages = prompts.fit(passages, build, settings.QUIZ_DRAFT_PROMPT_TOKENS)
    messages = build(passages)
    texts = [q.text for q in draft.questions]
    try:
        return await ask(messages, lambda data: check_changes(
            data, passages, texts, only_material=scope.only_material, add_only=add_only, expected_add_counts=counts,
            required_add_origins=plan.add_origins, required_origins=turned, must_change=must_change),
            max_tokens=settings.QUIZ_DRAFT_OUTPUT_TOKENS)
    except NothingChanged:
        return Changes()
    except ValueError as exc:
        raise llm.LLMMalformedOutput(f"changes: {exc}") from None


async def refine(db: AsyncSession, actor: User, quiz_id: int, body: QuizRefineIn) -> QuizDetailOut:
    draft = await _read(db, actor, quiz_id)
    await db.commit()

    plan = await read_request(body.prompt, draft.questions, draft.settings, add_only=body.mode == "add")
    if plan.missing_questions and not plan.questions and body.mode == "change" and plan.add_mcq_count is None:
        raise _nothing(draft, plan, False, False)
    settings_changes = QuizUpdate.model_validate(plan.settings()).model_dump(exclude_unset=True)
    resolved_settings = quiz_store.resolve_settings(draft.settings, settings_changes) if settings_changes else None
    if resolved_settings is not None:
        quiz_store.ensure_future_close(resolved_settings)
    scope = draft.scope
    if "material_ids" in body.model_fields_set:
        scope = scope.model_copy(update={"material_ids": body.material_ids or None})
    if plan.only_material is not None:
        scope = scope.model_copy(update={"only_material": plan.only_material})
    if plan.difficulty is not None:
        scope = scope.model_copy(update={"difficulty": plan.difficulty})

    question_request = bool(plan.questions or plan.topics or plan.sections or plan.only_material is not None
                            or plan.add_mcq_count is not None or plan.add_short_count is not None or plan.add_origins)
    if (settings_changes or scope != draft.scope) and not question_request:
        quiz, rows = await _lock(db, actor, quiz_id)
        if len(rows) != len(draft.questions) or not all(map(_same, rows, draft.questions)):
            raise _changed()
        if {name: getattr(quiz, name) for name in quiz_store.SETTINGS} != draft.settings:
            raise _changed()
        before = _before(quiz, rows)
        if resolved_settings is not None:
            for name, value in resolved_settings.items():
                setattr(quiz, name, value)
        if scope != draft.scope:
            quiz.ai_scope = scope.model_dump()
        quiz.updated_at = quiz_store.clock()
        return await _saved(db, quiz, before)

    passages = await request_passages(draft.course.id, body.prompt, plan, draft.questions, scope,
                                      picked="material_ids" in body.model_fields_set)
    changes = await write_changes(draft, body.prompt, passages, plan, scope, body.mode == "add")
    if not (changes.replaced or changes.removed or changes.added):
        # a new title alone may look like a topic to write about: its details are still saved
        asked = plan.questions or plan.add_origins or plan.add_mcq_count is not None
        if asked or not settings_changes:
            raise _nothing(draft, plan, body.mode == "add", scope.only_material)

    quiz, rows = await _lock(db, actor, quiz_id)
    if len(rows) != len(draft.questions) or not all(map(_same, rows, draft.questions)):
        raise _changed()
    if {name: getattr(quiz, name) for name in quiz_store.SETTINGS} != draft.settings:
        raise _changed()
    before = _before(quiz, rows)
    kept = [row for n, row in enumerate(rows, start=1) if n not in changes.removed]
    quiz_questions.ensure_room(len(kept) + len(changes.added))
    for n, new in changes.replaced.items():
        quiz_questions.put(quiz, rows[n - 1], new)
    for n in changes.removed:
        await quiz_questions.remove(db, quiz, rows[n - 1])
    quiz_questions.renumber(quiz, kept)
    for i, new in enumerate(changes.added, start=len(kept)):
        quiz_questions.append(db, quiz, i, new)
    if scope != draft.scope:
        quiz.ai_scope = scope.model_dump()
    if resolved_settings is not None:
        for name, value in resolved_settings.items():
            setattr(quiz, name, value)
    quiz.updated_at = quiz_store.clock()
    return await _saved(db, quiz, before)
