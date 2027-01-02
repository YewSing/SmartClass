"""Regenerating one question and refining a draft with the AI (FR-604, FR-602, NFR-39).

The LLM is scripted here, or replayed from the replies the live tests recorded. Retrieval is faked,
except in the replay tests, which search the synthetic course. Access and 409s before the LLM is
called are in test_quiz_questions.py.
"""
import json
from dataclasses import replace as replace_
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import update

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.class_ import ClassOccurrence
from app.models.quiz import Quiz
from app.models.user import User
from app.schemas.quiz import AiScope, QuestionRegenerateIn, QuizRefineIn
from app.services import quiz_store
from app.services.kb import llm
from app.services.quiz import checks, draft, fake, prompts, refine
from tests import quiz_refine_cases as cases
from tests.test_quiz_crud import URL, attempt_row, call, get, insert
from tests.test_quiz_draft import FakeSearch, ScriptedLLM, mcq, passage, plan, questions, short
from tests.test_quiz_questions import approve, edit, ids, quiz_with, remove
from tests.test_quiz_questions import mcq as stored
from tests.quiz_draft_cases import NOW


@pytest.fixture
def script(monkeypatch):
    def use(*replies) -> ScriptedLLM:
        fake = ScriptedLLM(*replies)
        monkeypatch.setattr(llm, "chat", fake.chat)
        return fake
    return use


@pytest.fixture
def search(monkeypatch):
    def use(*passages) -> FakeSearch:
        fake = FakeSearch(*passages)
        monkeypatch.setattr(draft.retrieval_api, "search", fake.search)
        monkeypatch.setattr(draft, "selected_passages", fake.selected)
        monkeypatch.setattr(draft, "section_materials", fake.in_sections)
        monkeypatch.setattr(refine, "section_materials", fake.in_sections)
        return fake
    return use


def about(*numbers, **over) -> dict:
    return {"questions": list(numbers), "topics": [], "sections": [], "only_material": None, **over}


def changes(*items) -> dict:
    return {"changes": list(items)}


def replace(number, question) -> dict:
    return {"action": "replace", "number": number, "question": question}


def drop(number) -> dict:
    return {"action": "remove", "number": number}


def new(question) -> dict:
    return {"action": "add", "question": question}


async def regenerate(c, quiz, number, expect=200, **body):
    url = f"{URL}/{quiz['id']}/questions/{ids(quiz)[number - 1]}/regenerate"
    return await call(c, "POST", url, expect, json=body)


async def refine_(c, quiz, expect=200, prompt="Make question 1 harder", **body):
    return await call(c, "POST", f"{URL}/{quiz['id']}/refine", expect, json={"prompt": prompt, **body})


async def undo(c, quiz, expect=200):
    return await call(c, "POST", f"{URL}/{quiz['id']}/ai-undo", expect)


async def set_scope(quiz, **scope):
    async with AsyncSessionLocal() as db:
        await cases.set_scope(db, quiz["id"], AiScope(**scope))


async def scope_of(quiz) -> dict | None:
    async with AsyncSessionLocal() as db:
        return (await db.get(Quiz, quiz["id"])).ai_scope


async def approved_quiz(c, *bodies):
    quiz = await quiz_with(c, *(bodies or (stored("A?"), stored("B?"), stored("C?"))))
    return await approve(c, quiz["id"], ids(quiz))


def texts(quiz) -> list[str]:
    return [q["text"] for q in quiz["questions"]]


# ── regenerate ───────────────────────────────────────────────────────────────

@pytest.mark.db
async def test_regenerate_replaces_one_question_in_its_place_unapproved(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    fake, found = script(questions(mcq("New?"))), search(passage(1, start=7))
    after = await regenerate(c, quiz, 2)
    assert ids(after) == ids(quiz) and texts(after) == ["A?", "New?", "C?"]
    assert [q["approved"] for q in after["questions"]] == [True, False, True]
    changed = after["questions"][1]
    assert (changed["source_file"], changed["source_page"]) == ("Week 5 Testing.pptx", 7)
    assert changed["explanation"] == "It is the edge.\n(Source: Week 5 Testing.pptx, slide 7)"
    assert [after["questions"][0], after["questions"][2]] == [quiz["questions"][0], quiz["questions"][2]]
    assert found.calls == [(c.course_id, "Sums B?", draft.SEARCH_K)]
    [messages] = fake.calls
    assert "exactly 1 \"mcq\" and 0 \"short\"" in messages[0]["content"]
    assert '"text": "B?"' in messages[1]["content"] and "- A?\n- C?" in messages[1]["content"]
    assert await get(c, quiz["id"]) == after


@pytest.mark.db
async def test_regenerate_keeps_the_type_and_follows_the_instruction(test_class, script, search):
    c = test_class
    quiz = await quiz_with(c, {"type": "short", "text": "Why?", "suggested_answer": "Because"})
    fake, found = script(questions(short("How?"))), search(passage(1))
    after = await regenerate(c, quiz, 1, instruction=" about edges ")
    assert (after["questions"][0]["type"], texts(after)) == ("short", ["How?"])
    assert [q for _, q, _ in found.calls] == ["Why?", "about edges"]
    assert "What the new question should be like:\nabout edges" in fake.calls[0][1]["content"]


@pytest.mark.db
@pytest.mark.parametrize("same", [" a? ", "B?"])
async def test_a_regenerated_question_is_never_one_already_in_the_quiz(test_class, script, search, same):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    fake = script(questions(mcq(same)), questions(mcq("New?")))
    assert texts(await regenerate(c, quiz, 2)) == ["A?", "New?", "C?"]
    assert "already in the quiz" in fake.calls[1][-1]["content"]
    script(questions(mcq("C?")), questions(mcq("C?")))
    await regenerate(c, quiz, 2, expect=502)


@pytest.mark.db
async def test_regenerate_keeps_to_the_drafts_scope(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, only_material=True, material_ids=[2])
    search(passage(1, material_id=1, title="Other.pdf"), passage(2, material_id=2, title="Chosen.pdf"))
    fake = script(questions(mcq("New?", origin="extended", source=None)), questions(mcq("New?")))
    after = await regenerate(c, quiz, 1)
    assert (after["questions"][0]["origin"], after["questions"][0]["source_file"]) == ("from_material", "Chosen.pdf")
    assert "Other.pdf" not in fake.calls[0][1]["content"] and "ONLY the material" in fake.calls[0][0]["content"]

    script(questions())
    assert "doesn't cover" in (await regenerate(c, quiz, 1, expect=422))["detail"]
    search(passage(1, material_id=1))
    assert "selected materials" in (await regenerate(c, quiz, 1, expect=422))["detail"]
    assert await get(c, quiz["id"]) == after


@pytest.mark.db
async def test_regenerate_keeps_to_the_drafts_week(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, only_material=True, sections=["week 5"])
    search(passage(1, section="Week 4", title="Four.pdf"), passage(2, section="Week 5", title="Five.pdf"))
    script(questions(mcq("New?")))
    assert (await regenerate(c, quiz, 1))["questions"][0]["source_file"] == "Five.pdf"


# ── refine ───────────────────────────────────────────────────────────────────

@pytest.mark.db
async def test_refine_makes_only_the_listed_changes(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    a, b, d = ids(quiz)
    fake = script(about(2, 1), changes(drop(1), replace(2, mcq("B harder?")), new(short("Added?"))))
    search(passage(1))
    after = await refine_(c, quiz, prompt="Make 2 harder, drop 1, add a short one")
    assert texts(after) == ["B harder?", "C?", "Added?"] and ids(after)[:2] == [b, d]
    assert [q["position"] for q in after["questions"]] == [0, 1, 2]
    assert [q["approved"] for q in after["questions"]] == [False, True, False]
    assert {**after["questions"][1], "position": 2} == quiz["questions"][2]
    assert after["questions"][0]["source_file"] == "Week 5 Testing.pptx"
    assert after["questions"][2]["origin"] == "extended"
    assert (after["question_count"], after["approved_count"]) == (3, 1)
    for messages in fake.calls:
        assert '"number": 2, "type": "mcq", "text": "B?"' in messages[1]["content"]
        assert "Make 2 harder, drop 1" in messages[1]["content"]
    assert "SH101 Test Course" in fake.calls[1][0]["content"]
    assert await get(c, quiz["id"]) == after


@pytest.mark.db
async def test_refine_can_fill_an_empty_draft(test_class, script, search):
    c = test_class
    quiz = await quiz_with(c)
    fake, found = script(about(topics=["edges"]), changes(new(mcq("A?")), new(short()))), search(passage(1))
    assert texts(await refine_(c, quiz, prompt="Add two")) == ["A?", "What is a boundary?"]
    assert "(none yet)" in fake.calls[0][1]["content"] and [q for _, q, _ in found.calls] == ["edges"]


@pytest.mark.db
async def test_add_mode_retries_until_the_requested_count_type_and_origin_match(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    fake = script(about(add_mcq_count=0, add_short_count=2, add_origins=["extended"]),
                  changes(new(short("One extended question?", origin="extended"))),
                  changes(new(short("How do boundary values expose defects?", origin="extended")),
                          new(short("Why test the edge of a range?", origin="extended"))))
    search(passage(1))
    after = await refine_(c, quiz, mode="add", prompt="extended question 2 short ans about boundary values")
    assert after["questions"][:3] == quiz["questions"] and len(after["questions"]) == 5
    assert all(q["type"] == "short" and q["origin"] == "extended" for q in after["questions"][3:])
    assert "Add exactly 0 multiple-choice and 2 short-answer questions." in fake.calls[1][1]["content"]
    assert "exactly 0 multiple-choice and 2 short-answer questions to be added" in fake.calls[2][-1]["content"]


@pytest.mark.db
async def test_extended_questions_can_be_added_to_a_quiz_kept_to_the_material(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, only_material=True)
    search(passage(1))
    fake = script(about(add_mcq_count=0, add_short_count=1, add_origins=["extended"]),
                  changes(new(short("Apply it?", origin="extended"))))
    after = await refine_(c, quiz, mode="add", prompt="Add 1 extended short answer")
    assert [q["origin"] for q in after["questions"][3:]] == ["extended"]
    assert "ONLY the material" not in fake.calls[1][0]["content"]
    assert (await scope_of(quiz))["only_material"] is True      # the quiz itself stays kept to the material


@pytest.mark.db
async def test_an_existing_question_can_be_made_extended_in_a_quiz_kept_to_the_material(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, only_material=True)
    search(passage(1))
    extended = changes(replace(1, mcq("Apply it?", origin="extended")))
    # nothing, then a question with the wrong origin, is not what was asked for
    for bad in (changes(), changes(replace(1, mcq("Apply it?")))):
        fake = script(about(extended_questions=[1]), bad, extended)
        after = await refine_(c, quiz, prompt="make question 1 as extended")
        assert [q["origin"] for q in after["questions"]] == ["extended", *(q["origin"] for q in quiz["questions"][1:])]
        assert texts(after) == ["Apply it?", "B?", "C?"] and fake.replies == []
        assert "the new version of question 1 may be" in fake.calls[1][0]["content"]
        assert 'Replace question 1 by an "extended" question' in fake.calls[1][1]["content"]
        assert (await scope_of(quiz))["only_material"] is True
        await undo(c, quiz)


@pytest.mark.db
async def test_a_question_number_that_is_not_in_the_draft_is_said(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    fake = script(about(12))
    assert (await refine_(c, quiz, expect=422, prompt="make question 12 harder"))["detail"] == \
        "There is no question 12: this draft has 3 questions."
    assert len(fake.calls) == 1


@pytest.mark.db
async def test_new_questions_the_material_does_not_cover_are_422(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, only_material=True)
    search(passage(1))
    script(about(add_mcq_count=2), changes())
    assert "doesn't cover" in (await refine_(c, quiz, expect=422, mode="add", prompt="Add 2 MCQ on plants"))["detail"]


@pytest.mark.db
async def test_a_title_that_reads_like_a_topic_is_still_saved(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    script(about(title="Software testing", topics=["software testing"]), changes())
    after = await refine_(c, quiz, prompt="Change the title to Software testing")
    assert after["title"] == "Software testing" and after["questions"] == quiz["questions"]


@pytest.mark.db
async def test_regenerating_may_go_beyond_the_material_when_asked(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, only_material=True)
    search(passage(1))
    script(about(extended_questions=[1]), questions(mcq("Apply it?", origin="extended")))
    after = await regenerate(c, quiz, 2, instruction="make it extended")
    assert after["questions"][1]["origin"] == "extended" and after["ai_scope"]["only_material"] is True


@pytest.mark.db
async def test_a_long_request_is_cut_to_what_the_provider_takes(test_class, script, search, monkeypatch):
    c = test_class
    quiz = await approved_quiz(c)
    monkeypatch.setattr(settings, "QUIZ_DRAFT_PROMPT_TOKENS", 5500)
    found = search(*(passage(n) for n in range(1, 17)))
    found.passages = [replace_(p, text=f"Passage {p.chunk_id}. " + "4, 10, 9, " * 60) for p in found.passages]
    fake = script(about(1), changes(replace(1, mcq("Harder?"))))
    assert texts(await refine_(c, quiz))[0] == "Harder?"
    system, user = (m["content"] for m in fake.calls[1])
    assert prompts.tokens(system) + prompts.tokens(user) <= 5500
    assert "Passage 1." in user and "Passage 16." not in user
    a, b = (next(line for line in user.splitlines() if f'"text": "{t}"' in line) for t in ("A?", "B?"))
    assert '"options"' in a and '"options"' not in b        # only the question to change comes whole


def test_the_token_estimate_follows_the_kind_of_text():
    prose, numbers = "The requirement is elicited from the stakeholders. ", "8, 4, 10, 9, 11, 2, 5, "
    assert len(prose) / prompts.tokens(prose) > 3 and len(numbers) / prompts.tokens(numbers) < 2
    assert prompts.tokens("\U0001d434") == 4 and prompts.tokens("") == 0


class _ProviderError(Exception):
    def __init__(self, status_code, wait=None):
        self.status_code = status_code
        self.response = SimpleNamespace(headers={"retry-after": wait} if wait else {})


def unavailable(status_code, wait=None):
    exc = llm.LLMUnavailable("AI provider error")
    exc.__cause__ = _ProviderError(status_code, wait)
    return exc


@pytest.mark.db
async def test_the_per_minute_limit_is_waited_for_once(test_class, script, search, monkeypatch):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    waits = []

    async def sleep(seconds):
        waits.append(seconds)

    monkeypatch.setattr(draft, "_sleep", sleep)
    script(about(1), unavailable(429, "7"), changes(replace(1, mcq("Harder?"))))
    assert texts(await refine_(c, quiz))[0] == "Harder?" and waits == [8]

    script(about(1), unavailable(429, "7"), unavailable(429, "7"))
    assert "Wait a minute" in (await refine_(c, quiz, expect=503))["detail"]
    script(unavailable(429, "3600"))                        # too long to keep the lecturer waiting
    assert "Wait a minute" in (await refine_(c, quiz, expect=503))["detail"] and waits == [8, 8]
    script(unavailable(413))
    assert "too long" in (await refine_(c, quiz, expect=503))["detail"]
    script(llm.LLMQuotaExhausted("used up"))
    assert "usage limit" in (await refine_(c, quiz, expect=503))["detail"]


def test_the_plan_keeps_the_numbers_of_the_draft():
    p = checks.check_refine_plan(about(9, 1, extended_questions=[2, 9], material_questions=[2, 1],
                                       add_mcq_count=0, add_short_count=0), 3)
    assert (p.questions, p.extended_questions, p.material_questions, p.missing_questions) == ([1, 2], [2], [1], [9])
    assert (p.add_mcq_count, p.add_short_count) == (None, None)


def test_only_added_questions_may_go_beyond_the_material():
    def check(*items):
        return checks.check_changes(changes(*items), [passage(1)], ["A?", "B?"], only_material=True,
                                    required_add_origins=["extended"])

    extended = short("Apply it?", origin="extended")
    assert check(new(extended)).added[0].origin == "extended"
    with pytest.raises(ValueError, match="only the material"):
        check(replace(1, short("Other?", origin="extended")), new(extended))


def test_e2e_fake_understands_two_extended_short_answers():
    qs = [cases.QuestionOut(id=1, position=0, approved=False, **cases.QUESTIONS[0].model_dump())]
    request = cases.TWO_EXTENDED_SHORT
    plan_messages = prompts.refine_plan_messages(request, qs, add_only=True)
    plan = fake.refine_plan(plan_messages)
    assert (plan["add_mcq_count"], plan["add_short_count"], plan["add_origins"]) == (0, 2, ["extended"])
    writer_messages = prompts.refine_messages(
        "SH101", request, qs, [passage(1)], only_material=False, add_only=True,
        expected_add_counts={"mcq": 0, "short": 2}, required_add_origins=["extended"],
    )
    output = fake.changes(writer_messages)["changes"]
    assert [(change["question"]["type"], change["question"]["origin"]) for change in output] == [
        ("short", "extended"), ("short", "extended"),
    ]


@pytest.mark.db
@pytest.mark.parametrize("bad", [
    [replace(4, mcq("X?"))], [replace(0, mcq("X?"))], [replace(None, mcq("X?"))], [drop(9)], [drop(None)],
    [drop(1), replace(1, mcq("X?"))], [drop(1), drop(1)], [replace(1, mcq("X?")), replace(1, mcq("Y?"))],
    [replace(1, None)], [new(None)], [{"action": "move", "number": 1}],
    [replace(1, mcq("b?"))],                                    # question 2, which stays
    [new(mcq("X?")), new(mcq(" x? "))],
    [new(mcq("X?", answer=9))], [replace(1, mcq("X?", source=5))], [new(short(suggested_answer=None))],
    [new(mcq("X?", explanation=""))],
    [drop(1), drop(2), drop(3)],                                # nothing left
    ["a change"],
])
async def test_bad_changes_get_one_corrected_try_then_502(test_class, script, search, bad):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    fake = script(about(1), changes(*bad), changes(*bad))
    assert "usable changes" in (await refine_(c, quiz, expect=502))["detail"]
    assert fake.replies == [] and "can't be used" in fake.calls[2][-1]["content"]
    assert await get(c, quiz["id"]) == quiz

    script(about(1), changes(*bad), changes(replace(1, mcq("Good?"))))
    assert texts(await refine_(c, quiz)) == ["Good?", "B?", "C?"]


def test_a_replaced_or_removed_text_may_be_used_again():
    out = checks.check_changes(changes(drop(1), replace(2, mcq("B?", answer=0, answer_text="50")), new(mcq("A?"))),
                               [passage(1)], ["A?", "B?"], only_material=False)
    assert out.removed == {1} and out.replaced[2].answer == 0 and [q.text for q in out.added] == ["A?"]


@pytest.mark.db
@pytest.mark.parametrize("only", [False, True])
async def test_nothing_to_change_is_422(test_class, script, search, only):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, only_material=only)
    quiz = await get(c, quiz["id"])
    search(passage(1))
    script(about(), changes())
    detail = (await refine_(c, quiz, expect=422, prompt="20 seconds each"))["detail"]
    assert "nothing to change" in detail and ("doesn't cover" in detail) is only
    assert await get(c, quiz["id"]) == quiz


@pytest.mark.db
async def test_change_with_ai_updates_quiz_details_and_undo_restores_them(test_class, script, search, monkeypatch):
    c = test_class
    quiz = await approved_quiz(c)
    monkeypatch.setattr(quiz_store, "clock", lambda: NOW)
    fake = script(about(title="Revised title", shuffle=True, release="on_close", release_marks=False,
                        release_answers=True, closes_at="2027-01-02T12:00:00"))
    after = await refine_(c, quiz, prompt="Change the title to Revised title, shuffle, release answers on close")
    assert (after["title"], after["shuffle"], after["release"], after["release_marks"],
            after["release_answers"], after["closes_at"]) == (
        "Revised title", True, "on_close", False, True, "2027-01-02T12:00:00")
    assert after["questions"] == quiz["questions"] and after["can_undo_ai"]
    assert len(fake.calls) == 1
    assert (await undo(c, quiz))["title"] == quiz["title"]
    restored = await get(c, quiz["id"])
    assert (restored["shuffle"], restored["release"], restored["release_marks"], restored["release_answers"],
            restored["closes_at"]) == (False, "manual", True, True, None)


@pytest.mark.db
async def test_change_with_ai_rejects_a_close_before_publish(test_class, script, monkeypatch):
    c = test_class
    quiz = await approved_quiz(c)
    monkeypatch.setattr(quiz_store, "clock", lambda: NOW)
    script(about(closes_at="2026-11-25T09:00:00"))
    detail = (await refine_(c, quiz, expect=422, prompt="Close today at 9 am"))["detail"]
    assert "after the opening or publishing time" in detail
    assert await get(c, quiz["id"]) == quiz


@pytest.mark.db
async def test_refine_may_not_go_over_the_question_limit(test_class, script, search, monkeypatch):
    c = test_class
    quiz = await approved_quiz(c)
    monkeypatch.setattr(settings, "QUIZ_MAX_QUESTIONS", 3)
    search(passage(1))
    script(about(), changes(new(mcq("X?"))))
    assert "at most 3" in (await refine_(c, quiz, expect=422))["detail"]
    script(about(), changes(drop(1), new(mcq("X?"))))
    assert texts(await refine_(c, quiz)) == ["B?", "C?", "X?"]


@pytest.mark.db
async def test_only_the_material_is_kept_from_the_draft_and_can_be_changed_by_the_request(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, only_material=True, sections=["Week 5"])
    search(passage(1))
    extended, grounded = changes(new(short("X?"))), changes(new(short("X?", origin="from_material", source=1)))
    fake = script(about(), extended, grounded)
    assert (await refine_(c, quiz))["questions"][3]["origin"] == "from_material"
    assert "only the material" in fake.calls[2][-1]["content"] and '{"changes": []}' in fake.calls[1][0]["content"]

    script(about(only_material=False), changes(new(short("Y?"))))
    assert (await refine_(c, quiz, prompt="Add one beyond the slides"))["questions"][4]["origin"] == "extended"
    assert await scope_of(quiz) == {
        "only_material": False, "material_ids": None, "sections": ["Week 5"], "difficulty": "intermediate"}

    script(about(only_material=True), changes(new(short("Z?"))), changes(new(short("Z?"))))
    await refine_(c, quiz, expect=502, prompt="Add one, only the slides")
    assert (await scope_of(quiz))["only_material"] is False     # nothing was saved


@pytest.mark.db
async def test_a_draft_remembers_its_scope(test_class, script, search):
    c = test_class
    script(plan(short_count=0, only_material=True, sections=["week 5"]), questions(mcq()))
    search(passage(1, material_id=2))
    quiz = await call(c, "POST", f"{URL}/draft", 201,
                      json={"course_id": c.course_id, "prompt": "Quiz", "material_ids": [2]})
    assert await scope_of(quiz) == {
        "only_material": True, "material_ids": [2], "sections": ["week 5"], "difficulty": "intermediate"}
    assert await scope_of(await quiz_with(c)) is None           # written by hand: no limit


# ── only adding questions ────────────────────────────────────────────────────

@pytest.mark.db
async def test_the_add_mode_never_touches_the_questions_there_are(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    for bad in ([replace(1, mcq("X?"))], [drop(2)], [new(mcq("X?")), drop(3)]):
        fake = script(about(), changes(*bad), changes(*bad))
        await refine_(c, quiz, expect=502, prompt="Give me 2 MCQ", mode="add")
        assert "only wants new questions" in fake.calls[2][-1]["content"]
        assert await get(c, quiz["id"]) == quiz

    fake = script(about(), changes(replace(1, mcq("X?"))), changes(new(mcq("X?"))))
    after = await refine_(c, quiz, prompt="Give me 1 MCQ", mode="add")
    assert after["questions"][:3] == quiz["questions"] and texts(after)[3:] == ["X?"]
    assert 'only "action" allowed is "add"' in fake.calls[1][0]["content"]


@pytest.mark.db
async def test_the_add_mode_says_where_to_change_questions(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    script(about(1), changes())
    detail = (await refine_(c, quiz, expect=422, mode="add"))["detail"]
    assert "nothing to add" in detail and "Change existing" in detail
    await refine_(c, quiz, expect=422, mode="replace")


# ── undo ─────────────────────────────────────────────────────────────────────

@pytest.mark.db
async def test_undo_brings_the_draft_back(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    assert quiz["can_undo_ai"] is False
    await set_scope(quiz, sections=["Week 5"])
    script(about(2, 1, only_material=False), changes(drop(1), replace(2, mcq("B harder?")), new(short("Added?"))))
    search(passage(1))
    after = await refine_(c, quiz, material_ids=[1])
    assert after["can_undo_ai"] is True and (await scope_of(quiz))["material_ids"] == [1]

    back = await undo(c, quiz)
    assert back["questions"] == quiz["questions"] and back["can_undo_ai"] is False
    assert await scope_of(quiz) == {
        "only_material": False, "material_ids": None, "sections": ["Week 5"], "difficulty": "intermediate"}
    assert await get(c, quiz["id"]) == back
    assert "no AI change to undo" in (await undo(c, quiz, expect=409))["detail"]
    # the draft works as before: a question added now gets its own id and place
    script(about(), changes(new(mcq("X?"))))
    assert texts(await refine_(c, quiz, mode="add")) == ["A?", "B?", "C?", "X?"]


@pytest.mark.db
async def test_undo_takes_back_the_last_ai_change_only(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    script(questions(mcq("B2?")), questions(mcq("C2?")))
    await regenerate(c, quiz, 2)
    await regenerate(c, quiz, 3)
    back = await undo(c, quiz)
    assert texts(back) == ["A?", "B2?", "C?"] and [q["approved"] for q in back["questions"]] == [True, False, True]
    await undo(c, quiz, expect=409)


@pytest.mark.db
async def test_undo_keeps_approvals_given_after_the_ai_change(test_class, script, search):
    c = test_class
    quiz = await quiz_with(c, stored("A?"), stored("B?"))
    search(passage(1))
    script(about(2), changes(replace(2, mcq("B2?"))))
    await approve(c, quiz["id"], ids(await refine_(c, quiz)))
    back = await undo(c, quiz)
    assert texts(back) == ["A?", "B?"] and [q["approved"] for q in back["questions"]] == [True, False]


@pytest.mark.db
@pytest.mark.parametrize("what", ["edited", "added", "deleted", "reordered"])
async def test_undo_never_loses_the_lecturers_own_changes(test_class, script, search, what):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    script(about(1), changes(replace(1, mcq("New?"))))
    await refine_(c, quiz)
    if what == "edited":
        after = await edit(c, quiz["id"], ids(quiz)[1], stored("Mine?"))
    elif what == "added":
        after = await call(c, "POST", f"{URL}/{quiz['id']}/questions", 201, json=stored("Mine?"))
    elif what == "deleted":
        after = await remove(c, quiz["id"], ids(quiz)[1])
    else:
        after = await call(c, "PUT", f"{URL}/{quiz['id']}/questions/order", 200,
                           json={"question_ids": ids(quiz)[::-1]})
    assert after["can_undo_ai"] is False
    await undo(c, quiz, expect=409)
    assert await get(c, quiz["id"]) == after


@pytest.mark.db
async def test_a_failed_ai_change_keeps_the_undo_of_the_one_before(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    search(passage(1))
    script(about(1), changes(replace(1, mcq("New?"))), about(), changes())
    await refine_(c, quiz)
    await refine_(c, quiz, expect=422, prompt="20 seconds each")
    assert texts(await undo(c, quiz)) == ["A?", "B?", "C?"]


# ── requests and questions in other languages ────────────────────────────────

@pytest.mark.db
async def test_a_question_in_another_script_is_searched_by_its_topic(test_class, script, search):
    c = test_class
    quiz = await quiz_with(c, stored("什么是边界值？"))
    found_, fake = search(passage(1)), script(about(topics=["integration testing"]), questions(mcq("集成测试？")))
    after = await regenerate(c, quiz, 1, instruction="关于集成测试")
    assert [q for _, q, _ in found_.calls] == ["Sums", "integration testing"] and texts(after) == ["集成测试？"]
    assert "关于集成测试" in fake.calls[1][1]["content"]       # the writer still gets the lecturer's own words


def test_search_words_are_asked_for_in_english():
    for messages in (prompts.plan_messages("x", NOW), prompts.refine_plan_messages("x", [])):
        assert "in English whatever the language of the request" in messages[0]["content"]


# ── passages of a refine request ─────────────────────────────────────────────

async def found(monkeypatch, by_query, request, scope=None, texts=("A?", "B?")):
    calls = []

    async def fake(course_id, query, k=8):
        calls.append(query)
        return by_query.get(query, [])

    async def no_section(course_id, sections):
        return []

    monkeypatch.setattr(draft.retrieval_api, "search", fake)
    monkeypatch.setattr(draft, "section_materials", no_section)
    qs = [cases.QuestionOut(id=i, position=i, approved=False, **{**cases.QUESTIONS[0].model_dump(), "text": t,
                                                                 "topic": None}) for i, t in enumerate(texts)]
    p = checks.check_refine_plan(request, len(qs))
    return calls, [x.chunk_id for x in await refine.request_passages(7, "the prompt", p, qs, scope or AiScope())]


async def test_the_changed_questions_and_the_new_topics_take_turns(monkeypatch):
    calls, got = await found(monkeypatch, {"B?": [passage(1), passage(2)], "x": [passage(2), passage(3)]},
                             about(2, topics=["x"]))
    assert calls == ["B?", "x"] and got == [1, 3, 2]


async def test_without_questions_or_topics_the_request_is_searched(monkeypatch):
    calls, got = await found(monkeypatch, {"the prompt": [passage(1)]}, about(7))     # no question 7
    assert calls == ["the prompt"] and got == [1]


async def test_a_week_named_in_the_request_is_for_its_new_topics_only(monkeypatch):
    four, five = passage(1, section="Week 4"), passage(2, section="Week 5")
    scope = AiScope(sections=["week 4"])
    _, got = await found(monkeypatch, {"A?": [five, four], "x": [five, four]}, about(1, topics=["x"]), scope)
    assert got == [1]
    _, got = await found(monkeypatch, {"A?": [five, four], "x": [five, four]},
                         about(1, topics=["x"], sections=["week 5"]), scope)
    assert got == [1, 2]
    with pytest.raises(HTTPException) as none:
        await found(monkeypatch, {"x": [five, four]}, about(topics=["x"], sections=["week 9"]),
                    AiScope(only_material=True))
    assert none.value.status_code == 422 and "week 9" in none.value.detail


async def test_chosen_materials_stay_a_hard_limit(monkeypatch):
    _, got = await found(monkeypatch, {"x": [passage(1, material_id=1), passage(2, material_id=2)]},
                         about(topics=["x"]), AiScope(material_ids=[2]))
    assert got == [2]


async def test_a_changed_question_may_use_the_file_it_came_from(monkeypatch, search):
    search(passage(1, material_id=1), passage(2, material_id=2))

    async def titled(course_id, titles):
        return [1] if titles == {cases.BVA} else []

    monkeypatch.setattr(refine, "titled_materials", titled)
    qs = [cases.QuestionOut(id=1, position=0, approved=False, **cases.QUESTIONS[0].model_dump())]
    p, scope = checks.check_refine_plan(about(1), 1), AiScope(material_ids=[2])

    async def ids(**kw):
        return sorted(x.chunk_id for x in await refine.request_passages(7, "make 1 extended", p, qs, scope, **kw))

    assert await ids(picked=False) == [1, 2]
    assert await ids(picked=True) == [2]        # materials chosen for this request are a hard limit


async def test_a_named_section_replaces_the_materials_the_draft_was_made_from(search):
    search(passage(1, material_id=1, section="Week 4", title="a.pdf"),
           passage(2, material_id=2, section="Week 5", title="b.pdf"))
    p = checks.check_refine_plan(about(sections=["week 5"], add_mcq_count=5), 0)
    scope = AiScope(material_ids=[1])

    async def ids(**kw):
        return [x.chunk_id for x in await refine.request_passages(7, "add 5 mcq from week 5", p, [], scope, **kw)]

    assert await ids(picked=False) == [2]
    assert await ids(picked=True) == [1]        # materials chosen for this request win


@pytest.mark.parametrize("bad", [{"questions": "all"}, {"questions": ["x"]}, {"only_material": "maybe"},
                                 {"topics": "x"}])
def test_a_bad_refine_plan_is_refused(bad):
    with pytest.raises(ValueError):
        checks.check_refine_plan({**about(), **bad}, 3)


def test_a_refine_plan_is_tidied():
    p = checks.check_refine_plan({"questions": [3, 1, 3, 9, 0, -1], "topics": None, "sections": [" week  5 "]}, 3)
    assert (p.questions, p.topics, p.sections, p.only_material) == ([3, 1], [], ["week 5"], None)


# ── failures save nothing (NFR-39) ───────────────────────────────────────────

@pytest.mark.db
@pytest.mark.parametrize("replies,status", [
    (["not json", "still not json"], 502),
    ([{"questions": "all"}, {"questions": "all"}], 502),
    ([about(1), "not json", "still not json"], 502),
    ([about(1), {"questions": []}, {"questions": []}], 502),
    ([llm.LLMUnavailable("down: secret-host")], 503),
    ([about(1), llm.LLMQuotaExhausted("quota")], 503),
    ([about(1), changes(drop(9)), llm.LLMUnavailable("down")], 503),
])
async def test_refine_llm_failures(test_class, script, search, replies, status):
    c = test_class
    quiz = await approved_quiz(c)
    fake = script(*replies)
    search(passage(1))
    assert "secret-host" not in (await refine_(c, quiz, expect=status))["detail"]
    assert fake.replies == [] and await get(c, quiz["id"]) == quiz


@pytest.mark.db
@pytest.mark.parametrize("replies,status", [
    (["not json", "still not json"], 502),
    ([questions(mcq("X?", answer=9)), questions(mcq("X?", answer=9))], 502),
    ([questions(short("X?")), questions(short("X?"))], 502),        # the wrong type
    ([questions(), questions()], 502),
    ([llm.LLMUnavailable("down")], 503),
])
async def test_regenerate_llm_failures(test_class, script, search, replies, status):
    c = test_class
    quiz = await approved_quiz(c)
    fake = script(*replies)
    search(passage(1))
    await regenerate(c, quiz, 1, expect=status)
    assert fake.replies == [] and await get(c, quiz["id"]) == quiz


@pytest.mark.db
async def test_a_course_without_materials_is_422(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    search()
    script()
    assert "no indexed materials" in (await regenerate(c, quiz, 1, expect=422))["detail"]
    script(about(1))
    assert "no indexed materials" in (await refine_(c, quiz, expect=422))["detail"]
    assert await get(c, quiz["id"]) == quiz


@pytest.mark.db
async def test_refine_can_choose_the_materials_from_now_on(test_class, script, search):
    c = test_class
    quiz = await approved_quiz(c)
    await set_scope(quiz, material_ids=[1])
    search(passage(1, material_id=1, title="Old.pdf"), passage(2, material_id=2, title="Chosen.pdf"))
    fake = script(about(topics=["chosen file"]), changes(new(short("X?", origin="from_material", source=1))))
    body = {"prompt": "Add one on the chosen file", "material_ids": [2]}
    after = await call(c, "POST", f"{URL}/{quiz['id']}/refine", 200, json=body)
    assert after["questions"][3]["source_file"] == "Chosen.pdf"
    assert "Old.pdf" not in fake.calls[1][-1]["content"]                  # only the chosen material reaches the AI
    assert (await scope_of(quiz))["material_ids"] == [2]
    # an empty list goes back to every material; leaving it out keeps the choice
    script(about(), changes(new(short("Y?"))))
    await call(c, "POST", f"{URL}/{quiz['id']}/refine", 200, json={"prompt": "Add one", "material_ids": []})
    assert (await scope_of(quiz))["material_ids"] is None
    await set_scope(quiz, material_ids=[2])
    script(about(), changes(new(short("Z?"))))
    await refine_(c, quiz, prompt="Add another")
    assert (await scope_of(quiz))["material_ids"] == [2]


@pytest.mark.db
@pytest.mark.parametrize("body", [{}, {"prompt": ""}, {"prompt": "  "}, {"prompt": "x" * 2001}, {"prompt": None},
                                  {"prompt": "a\x00b"}, {"prompt": "x", "extra": 1},
                                  {"prompt": "x", "material_ids": [0]}, {"prompt": "x", "material_ids": list(range(1, 52))}])
async def test_bad_refine_input_is_422(test_class, script, body):
    c = test_class
    quiz = await quiz_with(c)
    script()
    await call(c, "POST", f"{URL}/{quiz['id']}/refine", 422, json=body)


@pytest.mark.db
@pytest.mark.parametrize("body", [{"instruction": "x" * 2001}, {"instruction": "a\x00b"}, {"extra": 1}])
async def test_bad_regenerate_input_is_422(test_class, script, body):
    c = test_class
    quiz = await quiz_with(c, stored("A?"))
    script()
    await regenerate(c, quiz, 1, expect=422, **body)


# ── the draft changes while the LLM works ────────────────────────────────────

@pytest.fixture
def meanwhile(monkeypatch):
    """Run an action while the passages are being searched."""
    def use(action):
        async def fake(course_id, query, k=8):
            await action()
            return [passage(1)]
        monkeypatch.setattr(draft.retrieval_api, "search", fake)
    return use


REGENERATE, REFINE = [questions(mcq("New?"))], [about(1), changes(replace(1, mcq("New?")))]


@pytest.mark.db
@pytest.mark.parametrize("what", ["edited", "deleted"])
async def test_regenerate_never_overwrites_a_question_changed_meanwhile(test_class, script, meanwhile, what):
    c = test_class
    quiz = await approved_quiz(c)
    a = ids(quiz)[0]

    async def action():
        if what == "edited":
            await edit(c, quiz["id"], a, stored("Mine?"))
        else:
            await remove(c, quiz["id"], a)

    script(*REGENERATE)
    meanwhile(action)
    assert "while the AI was working" in (await regenerate(c, quiz, 1, expect=409))["detail"]
    assert texts(await get(c, quiz["id"])) == (["Mine?", "B?", "C?"] if what == "edited" else ["B?", "C?"])


@pytest.mark.db
async def test_regenerate_allows_changes_to_other_questions_meanwhile(test_class, script, meanwhile):
    c = test_class
    quiz = await approved_quiz(c)
    script(*REGENERATE)

    async def action():
        await edit(c, quiz["id"], ids(quiz)[1], stored("Mine?"))
    meanwhile(action)
    assert texts(await regenerate(c, quiz, 1)) == ["New?", "Mine?", "C?"]


@pytest.mark.db
@pytest.mark.parametrize("what", ["edited", "deleted", "reordered"])
async def test_refine_never_mixes_with_changes_made_meanwhile(test_class, script, meanwhile, what):
    c = test_class
    quiz = await approved_quiz(c)
    _, b, d = ids(quiz)

    async def action():
        if what == "edited":
            await edit(c, quiz["id"], b, stored("Mine?"))
        elif what == "deleted":
            await remove(c, quiz["id"], d)
        else:
            await call(c, "PUT", f"{URL}/{quiz['id']}/questions/order", 200,
                       json={"question_ids": ids(quiz)[::-1]})

    script(*REFINE)
    meanwhile(action)
    await refine_(c, quiz, expect=409)
    assert "New?" not in texts(await get(c, quiz["id"]))


@pytest.mark.db
@pytest.mark.parametrize("which", ["regenerate", "refine"])
@pytest.mark.parametrize("what,status", [("published", 409), ("attempted", 409), ("lost the course", 403)])
async def test_state_and_access_are_checked_again_after_the_llm(test_class, script, meanwhile, which, what, status):
    c = test_class
    quiz = await approved_quiz(c)

    async def action():
        if what == "attempted":
            await insert(attempt_row(quiz["id"], c.student_ids[0]))
            return
        async with AsyncSessionLocal() as db:
            if what == "published":
                await db.execute(update(Quiz).where(Quiz.id == quiz["id"]).values(status="published"))
            else:
                await db.execute(update(ClassOccurrence).where(ClassOccurrence.id == c.occurrence_id)
                                 .values(lecturer_id=c.other_lecturer_id))
            await db.commit()

    meanwhile(action)
    if which == "regenerate":
        script(*REGENERATE)
        await regenerate(c, quiz, 1, expect=status)
    else:
        script(*REFINE)
        await refine_(c, quiz, expect=status)
    async with AsyncSessionLocal() as db:
        assert [q.text for q in await quiz_store.questions_of(db, quiz["id"])] == ["A?", "B?", "C?"]


@pytest.mark.db
async def test_no_transaction_is_held_while_the_llm_works(test_class, search, monkeypatch):
    c = test_class
    quiz = await approved_quiz(c)
    states, replies = [], [*REGENERATE, about(1), changes(replace(1, mcq("Newer?")))]
    search(passage(1))
    async with AsyncSessionLocal() as db:
        async def chat(messages, max_tokens=None, temperature=0.2):
            states.append(db.in_transaction())
            return json.dumps(replies.pop(0))

        monkeypatch.setattr(llm, "chat", chat)
        actor = await db.get(User, c.lecturer_user_id)
        await refine.regenerate(db, actor, quiz["id"], ids(quiz)[0], QuestionRegenerateIn())
        await db.commit()
        await refine.refine(db, actor, quiz["id"], QuizRefineIn(prompt="x"))
        await db.commit()
    assert states == [False, False, False]
    assert texts(await get(c, quiz["id"])) == ["Newer?", "B?", "C?"]


def test_the_prompts_say_that_questions_and_passages_are_data():
    qs = [cases.QuestionOut(id=1, position=0, approved=False, **cases.QUESTIONS[0].model_dump())]
    for messages in (prompts.refine_plan_messages("my request", qs),
                     prompts.refine_messages("SH101 <<course>>", "my request", qs, [passage(1)], only_material=False)):
        assert "are data" in messages[0]["content"] and "my request" in messages[1]["content"]
        assert cases.QUESTIONS[0].text in messages[1]["content"]
    assert "not the language the lecturer used to write the request" in messages[0]["content"]
    assert "Only use another language when the lecturer explicitly asks" in messages[0]["content"]
    assert messages[0]["content"].count("<<") == 1      # a course name is never a placeholder
    assert "[1] Week 5 Testing.pptx, slide 3 (Week 5)" in messages[1]["content"]
    plan_messages = prompts.refine_plan_messages("extended question 2 short ans", qs, add_only=True)
    assert '"add_short_count": null' in plan_messages[0]["content"]
    assert "Request mode: Add questions" in plan_messages[1]["content"]
    assert '"2 short ans" means 2 short-answer questions' in plan_messages[0]["content"]


# ── replay of the real LLM's replies (recorded by the live tests) ────────────

@pytest.mark.db
@pytest.mark.parametrize("name", cases.ADD)
async def test_replay_the_add_mode(synthetic_kb, users, db_session, recorded_llm, name):
    recorded_llm.use(name)
    quiz = await cases.make_quiz(db_session, users, synthetic_kb)
    cases.check_added(quiz, await cases.run_refine(db_session, users, quiz, cases.ADD[name], "add"))


@pytest.mark.db
async def test_replay_two_extended_short_answers(synthetic_kb, users, db_session, recorded_llm):
    recorded_llm.use("refine_add_two_extended_short")
    quiz = await cases.make_quiz(db_session, users, synthetic_kb)
    after = await cases.run_refine(db_session, users, quiz, cases.TWO_EXTENDED_SHORT, "add")
    cases.check_two_extended_short(quiz, after)


@pytest.mark.db
async def test_replay_a_request_that_does_not_say_to_replace(synthetic_kb, users, db_session, recorded_llm):
    recorded_llm.use("refine_vague")
    quiz = await cases.make_quiz(db_session, users, synthetic_kb)
    cases.check_added(quiz, await cases.run_refine(db_session, users, quiz, cases.ADD["refine_add_english"]))


async def test_replay_search_words_are_english_for_a_chinese_request(recorded_llm):
    recorded_llm.use("draft_plan_chinese")
    cases.check_chinese_plan(await draft.read_plan(cases.CHINESE_DRAFT))


@pytest.mark.db
async def test_replay_regenerate(synthetic_kb, users, db_session, recorded_llm):
    recorded_llm.use("regenerate_question")
    quiz = await cases.make_quiz(db_session, users, synthetic_kb)
    cases.check_regenerated(quiz, await cases.run_regenerate(db_session, users, quiz, 1, cases.EASIER))


@pytest.mark.db
async def test_replay_refine(synthetic_kb, users, db_session, recorded_llm):
    recorded_llm.use("refine_changes")
    quiz = await cases.make_quiz(db_session, users, synthetic_kb)
    cases.check_harder(quiz, await cases.run_refine(db_session, users, quiz, cases.HARDER))


@pytest.mark.db
async def test_replay_refine_with_only_the_material(synthetic_kb, users, db_session, recorded_llm):
    recorded_llm.use("refine_only_material")
    quiz = await cases.make_quiz(db_session, users, synthetic_kb)
    cases.check_only_material(quiz, await cases.run_refine(db_session, users, quiz, cases.ONLY_MATERIAL))


@pytest.mark.db
async def test_replay_extended_questions_on_a_quiz_kept_to_the_material(synthetic_kb, users, db_session, recorded_llm):
    recorded_llm.use("refine_extended_only_material")
    quiz = await cases.make_quiz(db_session, users, synthetic_kb, scope=AiScope(only_material=True))
    after = await cases.run_refine(db_session, users, quiz, cases.TWO_EXTENDED_SHORT, "add")
    cases.check_two_extended_short(quiz, after)


@pytest.mark.db
async def test_replay_a_question_made_extended(synthetic_kb, users, db_session, recorded_llm):
    recorded_llm.use("refine_make_extended")
    quiz = await cases.make_quiz(db_session, users, synthetic_kb, scope=AiScope(only_material=True))
    cases.check_made_extended(quiz, await cases.run_refine(db_session, users, quiz, cases.MAKE_EXTENDED))


@pytest.mark.db
async def test_replay_refine_not_covered(synthetic_kb, users, db_session, recorded_llm):
    recorded_llm.use("refine_not_covered")
    quiz = await cases.make_quiz(db_session, users, synthetic_kb, scope=AiScope(only_material=True))
    with pytest.raises(HTTPException) as refused:
        await cases.run_refine(db_session, users, quiz, cases.NOT_COVERED)
    assert refused.value.status_code == 422
