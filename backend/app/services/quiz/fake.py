"""Canned AI replies for the quiz prompts when `LLM_FAKE=1` (E2E runs only).

M8's `llm.fake_chat` knows nothing of the quiz prompts, so `draft.ask` answers them here instead of
calling the LLM. Each reply has the shape the real prompt asks for and passes the same checks
(`checks.py`); nothing here is used outside `LLM_FAKE`.

- settings: read from the request with a few patterns ("game", "10 MCQ", "2 short-answer",
  "20 seconds", "only the material", "on <topic>").
- questions: exactly the counts the prompt asks for, citing passage 1; the last multiple-choice one is
  "extended" unless the lecturer wants only the material, so both labels show.
- a refine request changes the questions it names ("question 2") and adds one when it says "add".
Every question text carries a running number, so a regenerated or added question is always new.
- grades: by the suggested answer's words the answer has (all, some, none); "some" is flagged.
"""
from __future__ import annotations

import itertools
import json
import re

_counter = itertools.count(1)

_NUMBER_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
                 "nine": 9, "ten": 10}
_N = r"\b(\d+|" + "|".join(_NUMBER_WORDS) + r")"


def _int(word: str) -> int:
    return int(word) if word.isdigit() else _NUMBER_WORDS[word]


def _request(messages: list[dict]) -> str:
    """The lecturer's request: the user message after its last "Lecturer's request:" line."""
    first_user = next(m["content"] for m in messages if m["role"] == "user")
    return first_user.rsplit("Lecturer's request:\n", 1)[-1]


def _topic(request: str) -> str | None:
    m = re.search(r"\b(?:on|about)\s+([A-Za-z][A-Za-z0-9 \-]{2,40}?)(?=[,.;:!?]|\s+(?:from|with|in|using|for|only)\b|$)",
                  request, flags=re.IGNORECASE)
    return " ".join(m.group(1).split()).capitalize() if m else None


def plan(request: str) -> dict:
    text = request.casefold()
    mcq = re.search(_N + r"\s*(?:multiple[- ]choice|mcqs?)\b", text)
    short = re.search(_N + r"\s*short", text)
    total = re.search(_N + r"\s*questions?\b", text)
    seconds = re.search(r"(\d+)\s*(?:s|sec|secs|seconds?)\b", text)
    minutes = re.search(r"(\d+)\s*(?:min|mins|minutes?)\b", text)
    topic = _topic(request)
    reply: dict = {
        "title": f"{topic} quiz" if topic else "Practice quiz",
        "type": "game" if "game" in text else ("graded" if "graded" in text else None),
        "mcq_count": _int(mcq.group(1)) if mcq else None,
        "short_count": _int(short.group(1)) if short else None,
        "timer_mode": None, "timer_seconds": None, "opens_at": None, "closes_at": None,
        "shuffle": True if "shuffle" in text else None,
        "only_material": "only the material" in text or "only material" in text,
        "topics": [topic] if topic else [],
        "sections": [m.group(0) for m in re.finditer(r"\bweek\s*\d+", text)],
    }
    if reply["mcq_count"] is None and reply["short_count"] is None and total:
        reply["mcq_count"] = _int(total.group(1))
    if reply["mcq_count"] is not None and reply["short_count"] is None:
        reply["short_count"] = 0
    if reply["short_count"] is not None and reply["mcq_count"] is None:
        reply["mcq_count"] = 0
    if seconds:
        reply |= {"timer_mode": "question", "timer_seconds": int(seconds.group(1))}
    elif minutes:
        reply |= {"timer_mode": "quiz", "timer_seconds": int(minutes.group(1)) * 60}
    return reply


def _question(kind: str, *, origin: str = "from_material", topic: str = "Course basics") -> dict:
    n = next(_counter)
    if kind == "mcq":
        options = [f"Option A{n}", f"Option B{n}", f"Option C{n}", f"Option D{n}"]
        answer = n % 4
        return {"type": "mcq", "text": f"Practice question {n}: which option is right?", "options": options,
                "answer": answer, "answer_text": options[answer], "topic": topic, "origin": origin, "source": 1,
                "explanation": f"Option {'ABCD'[answer]}{n} is right."}
    return {"type": "short", "text": f"Practice question {n}: explain it in a sentence.",
            "suggested_answer": f"Model answer {n}.", "topic": topic, "origin": origin, "source": 1,
            "explanation": f"Model answer {n} is the expected point."}


def questions(system: str, request: str) -> dict:
    mcq = int(re.search(r'Write exactly (\d+) "mcq"', system).group(1))
    short = int(re.search(r'and (\d+) "short"', system).group(1))
    only = "ONLY the material" in system
    if request.startswith("Write one new question to replace this one:\n"):   # regenerate: keep its topic
        old = json.loads(request.split("\n", 2)[1])
        topic = old.get("topic") or "Course basics"
    else:
        topic = _topic(request) or "Course basics"
    out = [_question("mcq", topic=topic, origin="extended" if (i == mcq - 1 and mcq > 1 and not only)
                     else "from_material") for i in range(mcq)]
    return {"questions": out + [_question("short", topic=topic) for _ in range(short)]}


def _current(messages: list[dict]) -> list[dict]:
    """The draft's questions as the refine prompts list them (one JSON object per line)."""
    user = next(m["content"] for m in messages if m["role"] == "user")
    block = user.split("Current questions:\n", 1)[-1].split("\n\nLecturer's request:", 1)[0]
    return [json.loads(line) for line in block.splitlines() if line.startswith("{")]


def _named(request: str, total: int) -> list[int]:
    return [n for n in dict.fromkeys(int(m) for m in re.findall(r"question\s*(\d+)", request.casefold()))
            if 1 <= n <= total]


def refine_plan(messages: list[dict]) -> dict:
    request = _request(messages)
    return {"questions": _named(request, len(_current(messages))), "topics": [], "sections": [],
            "only_material": None}


def changes(messages: list[dict]) -> dict:
    request = _request(messages)
    current = _current(messages)
    add_only = 'chose "Add questions"' in messages[0]["content"]
    out: list[dict] = [{"action": "replace", "number": n,
                        "question": _question(current[n - 1]["type"], topic=current[n - 1].get("topic") or "Course basics")}
                       for n in _named(request, len(current)) if not add_only]
    number = re.search(r"\b(\d+) (?:more )?(?:mcq|questions?)\b", request.casefold())
    more = int(number.group(1)) if number else int(bool(re.search(r"\badd\b", request.casefold())))
    out += [{"action": "add", "question": _question("mcq")} for _ in range(more)]
    return {"changes": out}


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", text.casefold()) if len(w) >= 3}


def grades(messages: list[dict]) -> dict:
    """A grade for each short answer, by the words it shares with the suggested answer. Every key word
    → 1 (sure); some → 0.5 with a low confidence, so it is flagged for the lecturer; none → 0 (sure)."""
    user = next(m["content"] for m in messages if m["role"] == "user")
    out = []
    for item in (json.loads(line) for line in user.splitlines() if line.startswith("{")):
        key, said = _words(item["suggested_answer"]), _words(item["student_answer"])
        if key and key <= said:
            grade = (1, "Gives every key point of the suggested answer.", 0.95)
        elif key & said:
            grade = (0.5, "Gives part of the suggested answer.", 0.4)
        else:
            grade = (0, "Does not give the suggested answer.", 0.9)
        out.append({"number": item["number"], "score": grade[0], "reason": grade[1], "confidence": grade[2]})
    return {"grades": out}


def reply(messages: list[dict]) -> dict:
    """The canned reply to one of the quiz prompts (`prompts.py`)."""
    system = messages[0]["content"]
    if "You grade one university student's short answers" in system:
        return grades(messages)
    if "turn it into quiz settings" in system:
        return plan(_request(messages))
    if "say what it is about" in system:
        return refine_plan(messages)
    if '"changes"' in system:
        return changes(messages)
    if "You write quiz questions" in system:
        return questions(system, _request(messages))
    raise ValueError("LLM_FAKE has no reply for this quiz prompt")
