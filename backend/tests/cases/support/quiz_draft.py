import json



import pytest








from app.services.kb import llm

from app.services.kb.search import Passage

from app.services.quiz import draft



def passage(
    chunk_id,
    *,
    material_id=1,
    title="Week 5 Testing.pptx",
    section="Week 5",
    kind="slide",
    start=3,
    end=None,
    text="Boundary values are the edges of a range.",
) -> Passage:
    return Passage(
        chunk_id=chunk_id,
        material_id=material_id,
        title=title,
        section_name=section,
        location_type=kind,
        location_start=start,
        location_end=end or start,
        heading=None,
        text=text,
        score=0.1,
        vector_similarity=0.8,
    )


class ScriptedLLM:
    """Answers `llm.chat` calls in order: dicts are sent as JSON, exceptions are raised."""

    def __init__(self, *replies):
        self.replies, self.calls = list(replies), []

    async def chat(self, messages, max_tokens=None, temperature=0.2):
        self.calls.append(messages)
        assert self.replies, "unexpected LLM call"
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, str) else json.dumps(reply)


class FakeSearch:
    def __init__(self, *passages):
        self.passages, self.calls = list(passages), []

    async def search(self, course_id, query, k=8):
        self.calls.append((course_id, query, k))
        return self.passages[:k]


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
        return fake

    return use


def plan(**over) -> dict:
    return {
        "title": "Boundary values",
        "type": "graded",
        "mcq_count": 1,
        "short_count": 1,
        "timer_mode": None,
        "timer_seconds": None,
        "opens_at": None,
        "closes_at": None,
        "shuffle": None,
        "only_material": False,
        "topics": ["boundary values"],
        "sections": [],
        **over,
    }


def mcq(text="Which value is a boundary?", **over) -> dict:
    return {
        "type": "mcq",
        "text": text,
        "options": ["50", "100", "42", "7"],
        "answer": 1,
        "answer_text": "100",
        "topic": "Boundary values",
        "origin": "from_material",
        "source": 1,
        "explanation": "It is the edge.",
        **over,
    }


def questions(*items) -> dict:
    return {"questions": list(items)}
