
import json



import pytest









from app.services.kb import llm




class Grader:
    """Grades each answer by its text, e.g. "0.5 because"; "down", "junk" and "crash" fail the call."""

    def __init__(self):
        self.calls, self.confidence, self.before_reply = [], 0.9, None

    async def chat(self, messages, max_tokens=None, temperature=0.2):
        self.calls.append(messages)
        items = [json.loads(line) for line in messages[1]["content"].splitlines()[1:]]
        if self.before_reply:
            await self.before_reply()
        texts = [i["student_answer"] for i in items]
        for word, error in (
            ("down", llm.LLMUnavailable("down")),
            ("quota", llm.LLMQuotaExhausted("quota")),
            ("crash", RuntimeError("bug")),
        ):
            if word in texts:
                raise error
        if "junk" in texts:
            return "no json here"
        return json.dumps(
            {
                "grades": [
                    {
                        "number": i["number"],
                        "score": float(i["student_answer"].split()[0]),
                        "reason": "Because.",
                        "confidence": self.confidence,
                    }
                    for i in items
                ]
            }
        )


@pytest.fixture
def grader(monkeypatch):
    fake = Grader()
    monkeypatch.setattr(llm, "chat", fake.chat)
    return fake
