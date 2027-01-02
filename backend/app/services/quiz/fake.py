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
    reply.update(_settings(request))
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


def _settings(request: str) -> dict:
    text = request.casefold()
    out: dict = {}
    title = re.search(r"\b(?:title|name)\s+(?:to|as)\s+['\"“]?(.+?)['\"”]?(?=[,.;]|$)", request,
                      flags=re.IGNORECASE)
    if title:
        out["title"] = title.group(1).strip(" '\"“”")
    if "game" in text:
        out["type"] = "game"
    elif "graded" in text or "assessment" in text:
        out["type"] = "graded"
    seconds = re.search(r"(\d+)\s*(?:s|sec|secs|seconds?)\b", text)
    minutes = re.search(r"(\d+)\s*(?:min|mins|minutes?)\b", text)
    if seconds:
        out.update(timer_mode="question", timer_seconds=int(seconds.group(1)))
    elif minutes:
        out.update(timer_mode="quiz", timer_seconds=int(minutes.group(1)) * 60)
    for field, term in (("opens_at", r"\bopen(?:s|ing)?\s+(?:at\s+)?"),
                        ("closes_at", r"\bclos(?:e|es|ing)\s+(?:at\s+)?")):
        match = re.search(term + r"(\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2})", request, flags=re.IGNORECASE)
        if match:
            out[field] = match.group(1).replace(" ", "T") + ":00"
    if re.search(r"\b(?:do not|don't|no)\s+shuffle\b", text):
        out["shuffle"] = False
    elif "shuffle" in text or "randomise" in text or "randomize" in text:
        out["shuffle"] = True
    if "when it closes" in text or "on close" in text or "when the quiz closes" in text:
        out["release"] = "on_close"
    elif "manually release" in text or "manual release" in text:
        out["release"] = "manual"
    for field, terms in (("release_marks", ("mark", "score")), ("release_answers", ("answer", "solution"))):
        if any(term in text for term in terms) and ("release" in text or "show" in text):
            out[field] = not bool(re.search(r"\b(?:do not|don't|not|no)\s+(?:show|release)\b", text))
    if "speed bonus" in text:
        out["speed_bonus"] = not bool(re.search(
            r"\b(?:do not|don't|no|not)\s+(?:use|give|enable|include)?\s*speed bonus\b", text))
    level = re.search(r"\b(?:level\s*:\s*)?(beginner|intermediate|advanced)\b", text)
    if level:
        out["difficulty"] = level.group(1)
    return out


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
    mcq_count, short_count = _requested_add_counts(request)
    add_only = "Request mode: Add questions" in messages[1]["content"]
    question_numbers = [] if add_only and (mcq_count is not None or short_count is not None) \
        else _named(request, len(_current(messages)))
    origins = _requested_origins(request)
    counted = mcq_count is not None or short_count is not None
    turn = question_numbers if origins and not counted and not add_only else []
    return {"questions": question_numbers, "topics": [], "sections": [],
            "add_mcq_count": mcq_count, "add_short_count": short_count, "add_origins": [] if turn else origins,
            "extended_questions": turn if "extended" in origins else [],
            "material_questions": turn if origins == ["from_material"] else [],
            "only_material": None, **_settings(request)}


def _requested_add_counts(request: str) -> tuple[int | None, int | None]:
    text = request.casefold()
    mcq = re.search(_N + r"\s*(?:multiple[- ]choice|mcqs?)\b", text)
    short = re.search(_N + r"\s*short(?:[- ]answer)?(?:\s+ans(?:wer)?)?\b", text)
    total = re.search(_N + r"\s+(?:new\s+)?questions?\b", text)
    if mcq or short:
        return (_int(mcq.group(1)) if mcq else 0, _int(short.group(1)) if short else 0)
    if total:
        return _int(total.group(1)), 0
    return None, None


def _requested_origins(request: str) -> list[str]:
    text = request.casefold()
    origins = []
    if "from material" in text or "from the material" in text:
        origins.append("from_material")
    if re.search(r"\bextended\b", text):
        origins.append("extended")
    return origins


def changes(messages: list[dict]) -> dict:
    request = _request(messages)
    current = _current(messages)
    add_only = 'chose "Add questions"' in messages[0]["content"]
    turned = re.search(r'Replace question [\d, ]+ by an? "(\w+)"', messages[1]["content"])
    out: list[dict] = [{"action": "replace", "number": n,
                        "question": _question(current[n - 1]["type"], origin=turned.group(1) if turned else "from_material",
                                              topic=current[n - 1].get("topic") or "Course basics")}
                       for n in _named(request, len(current)) if not add_only]
    mcq_count, short_count = _requested_add_counts(request)
    if mcq_count is None and short_count is None:
        number = re.search(r"\b(\d+) (?:more )?(?:mcq|questions?)\b", request.casefold())
        more = int(number.group(1)) if number else int(bool(re.search(r"\badd\b", request.casefold())))
        out += [{"action": "add", "question": _question("mcq")} for _ in range(more)]
    else:
        origins = _requested_origins(request)
        out += [{"action": "add", "question": _question("mcq", origin=_origin_for(i, origins))}
                for i in range(mcq_count or 0)]
        out += [{"action": "add", "question": _question("short", origin=_origin_for(i + (mcq_count or 0), origins))}
                for i in range(short_count or 0)]
    return {"changes": out}


def _origin_for(index: int, origins: list[str]) -> str:
    if len(origins) > 1:
        return origins[index % len(origins)]
    return origins[0] if origins else "from_material"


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
