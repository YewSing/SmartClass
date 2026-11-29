"""S50: canned quiz replies for E2E runs (`LLM_FAKE=1`, `app/services/quiz/fake.py`).

The lecturer web E2E (`quiz-authoring.spec.js`) drafts, regenerates and refines with the fake; these
tests check its replies pass the same checks as the real LLM's, through the real endpoints, and that
the LLM itself is never called.
"""
import pytest

from app.core.config import settings
from app.services.kb import llm
from app.services.kb.search import Passage
from app.services.quiz import draft, fake


def passage(chunk_id: int) -> Passage:
    return Passage(chunk_id=chunk_id, material_id=1, title="Testing notes.pdf", section_name="Week 1",
                   location_type="page", location_start=chunk_id, location_end=chunk_id, heading=None,
                   text="Boundary values are the edges of a range.", score=0.1, vector_similarity=0.8)


@pytest.fixture
def faked(monkeypatch):
    async def no_llm(*_a, **_k):
        raise AssertionError("the LLM was called with LLM_FAKE on")

    async def search(course_id, query, k=8):
        return [passage(1), passage(2)][:k]

    monkeypatch.setattr(settings, "LLM_FAKE", True)
    monkeypatch.setattr(llm, "chat", no_llm)
    monkeypatch.setattr(draft.retrieval_api, "search", search)


# ── settings read from the request ───────────────────────────────────────────

def test_plan_reads_the_example_prompt():
    p = fake.plan("Game quiz, 3 MCQ and 1 short-answer on boundary values, 20 seconds per question")
    assert p | {"title": None} == {
        "title": None, "type": "game", "mcq_count": 3, "short_count": 1, "timer_mode": "question",
        "timer_seconds": 20, "opens_at": None, "closes_at": None, "shuffle": None, "only_material": False,
        "topics": ["Boundary values"], "sections": []}
    assert p["title"] == "Boundary values quiz"


@pytest.mark.parametrize("prompt, expected", [
    ("Five questions about testing", {"mcq_count": 5, "short_count": 0, "type": None}),
    ("2 short answer questions, graded, only the material", {"mcq_count": 0, "short_count": 2, "type": "graded",
                                                            "only_material": True}),
    ("A quiz, 10 minutes for the whole quiz", {"timer_mode": "quiz", "timer_seconds": 600, "mcq_count": None}),
    ("Quiz on week 5, shuffle", {"sections": ["week 5"], "shuffle": True}),
    ("Done well", {"mcq_count": None}),         # "one" inside a word isn't a number
    ("Graded quiz, 2 questions on E2E partitions, only the material", {"topics": ["E2e partitions"],
                                                                      "title": "E2e partitions quiz"}),
])
def test_plan_patterns(prompt, expected):
    p = fake.plan(prompt)
    assert {k: p[k] for k in expected} == expected


def test_unknown_prompt_is_refused():
    with pytest.raises(ValueError):
        fake.reply([{"role": "system", "content": "something else"}, {"role": "user", "content": "x"}])


# ── through the endpoints ────────────────────────────────────────────────────

async def _post(api, url, body, expect):
    r = await api.post(url, json=body)
    assert r.status_code == expect, r.text
    return r.json()


@pytest.mark.db
async def test_draft_regenerate_and_refine_with_the_fake(shino_class, faked):
    c = shino_class
    async with c.client(c.lecturer_user_id, "lecturer") as api:
        quiz = await _post(api, "/lecturer/quizzes/draft", {
            "course_id": c.course_id,
            "prompt": "Game quiz, 3 MCQ and 1 short-answer on boundary values, 20 seconds per question"}, 201)
        assert (quiz["type"], quiz["timer_mode"], quiz["timer_seconds"]) == ("game", "question", 20)
        assert quiz["title"] == "Boundary values quiz"
        qs = quiz["questions"]
        assert [q["type"] for q in qs] == ["mcq", "mcq", "mcq", "short"]
        assert [q["origin"] for q in qs] == ["from_material", "from_material", "extended", "from_material"]
        assert all(q["topic"] == "Boundary values" and not q["approved"] for q in qs)
        assert qs[0]["source_file"] == "Testing notes.pdf" and qs[0]["source_page"] == 1
        assert "(Source: Testing notes.pdf, " in qs[0]["explanation"]
        assert len({q["text"] for q in qs}) == 4

        url = f"/lecturer/quizzes/{quiz['id']}"
        again = await _post(api, f"{url}/questions/{qs[1]['id']}/regenerate", {}, 200)
        new = again["questions"][1]
        assert new["type"] == "mcq" and new["text"] not in {q["text"] for q in qs}
        assert new["topic"] == "Boundary values"          # a regenerated question keeps its topic

        refined = await _post(api, f"{url}/refine", {"prompt": "Make question 4 harder and add one more"}, 200)
        texts = [q["text"] for q in refined["questions"]]
        assert len(texts) == 5 and texts[:3] == [q["text"] for q in again["questions"][:3]]
        assert refined["questions"][3]["type"] == "short" and texts[3] != again["questions"][3]["text"]

        # nothing named and nothing to add: the AI found nothing to change
        await _post(api, f"{url}/refine", {"prompt": "Make it nicer"}, 422)


@pytest.mark.db
async def test_only_the_material_has_no_extended_question(shino_class, faked):
    c = shino_class
    async with c.client(c.lecturer_user_id, "lecturer") as api:
        quiz = await _post(api, "/lecturer/quizzes/draft", {
            "course_id": c.course_id, "prompt": "4 questions on testing, only the material"}, 201)
    assert {q["origin"] for q in quiz["questions"]} == {"from_material"} and len(quiz["questions"]) == 4
