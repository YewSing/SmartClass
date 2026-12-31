#!/usr/bin/env python
"""Evaluate the AI assistant over the Q&A evaluation set (T82; NFR-25, NFR-26, NFR-17).

Runs each question in `backend/eval/qa_set.jsonl` through the real assistant, throttled by
the LLM rate limiter, and reports:
  - citation support   — share of in-syllabus answers carrying at least one citation;
  - off-syllabus label — share of off-syllabus answers labelled general knowledge;
  - latency            — mean and p95 of the answer time (NFR-17 target: ≤ 15 s);
  - correctness        — an LLM-judged 1–5 score per answer against the reference; 4 or 5 is correct.
Each target is printed with PASS or FAIL. The script can only count citations: whether a citation
really supports its answer is for a person to check in the --out file.

Usage (from backend/):
    python ../scripts/eval_assistant.py --course WIF3001 --coverage eval/coverage.md   # no LLM: what the materials say
    python ../scripts/eval_assistant.py --course WIF3001 [--limit 5] [--out eval/results.json]
"""
import argparse
import asyncio
import json
import math
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND))

from sqlalchemy import select  # noqa: E402

from app.core.database import AsyncSessionLocal  # noqa: E402
from app.models.ai_chat import ChatSession  # noqa: E402
from app.models.class_ import ClassOccurrence, Course, Enrollment  # noqa: E402
from app.models.user import Student, User  # noqa: E402
from app.services.kb import llm  # noqa: E402
from app.services.kb.assistant import SOURCE_COURSE, SOURCE_GENERAL, answer_question  # noqa: E402
from app.services.kb.search import search_materials  # noqa: E402

JUDGE_MAX_TOKENS = 1000   # a thinking model spends most of this on reasoning; with 10 it often gave no score
CORRECT_SCORE = 4   # NFR-25: a judge score of 4 or 5 counts as "judged correct"

JUDGE_PROMPT = (
    "You are grading a university learning assistant. Rate how correct the assistant's "
    "answer is for the question, using the reference answer. Reply with a single integer "
    "from 1 (mostly wrong) to 5 (fully correct).\n\n"
    "Question: {question}\nReference answer: {reference}\nAssistant answer: {answer}"
)


def load_set(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


async def get_or_create_student(db, course: Course) -> int:
    """A synthetic student enrolled in `course`, so the assistant answers on their behalf."""
    email = "eval.student@siswa.um.edu.my"
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is None:
        user = User(email=email, role="student", name="Eval Student", status="active")
        db.add(user)
        await db.flush()
        db.add(Student(user_id=user.id, matric_no="EVAL0001", programme="Software Engineering"))
        await db.flush()
    student = (await db.execute(select(Student).where(Student.user_id == user.id))).scalar_one()
    occ = (await db.execute(select(ClassOccurrence).where(
        ClassOccurrence.course_id == course.id).limit(1))).scalar_one_or_none()
    if occ is not None:
        enrolled = (await db.execute(select(Enrollment).where(
            Enrollment.student_id == student.id, Enrollment.occurrence_id == occ.id))).first()
        if enrolled is None:
            db.add(Enrollment(student_id=student.id, occurrence_id=occ.id))
    await db.commit()
    return student.id


async def judge_correctness(question: str, reference: str, answer: str) -> int | None:
    if not reference or not answer:
        return None
    try:
        raw = await llm.chat([{"role": "user", "content": JUDGE_PROMPT.format(
            question=question, reference=reference, answer=answer)}], max_tokens=JUDGE_MAX_TOKENS, temperature=0)
        digits = [int(c) for c in raw if c.isdigit()]
        return max(1, min(5, digits[0])) if digits else None
    except llm.LLMUnavailable as exc:
        print(f"  (judge unavailable: {exc})", file=sys.stderr)
        return None


def summarise(results: list[dict]) -> list[str]:
    """The summary lines, one per target of NFR-25, NFR-26 and NFR-17."""
    in_syl = [r for r in results if r["kind"] == "in_syllabus"]
    off_syl = [r for r in results if r["kind"] == "off_syllabus"]
    lines = []

    def share(label, part, whole, target, unknown=0):
        if not whole:
            lines.append(f"{label}: n/a (no such questions)")
            return
        # An answer the judge couldn't score may be right or wrong, so it only settles a clear result
        verdict = "PASS" if part >= target * whole else "FAIL"
        if verdict == "FAIL" and part + unknown >= target * whole:
            verdict = "UNDECIDED"
        note = f", {unknown} not scored" if unknown else ""
        lines.append(f"{label}: {100 * part / whole:.1f}%  ({part}/{whole}{note})  target >= {target:.0%}  {verdict}")

    share("in-syllabus judged correct (NFR-25)  ",
          sum(1 for r in in_syl if (r["correctness"] or 0) >= CORRECT_SCORE), len(in_syl), 0.80,
          unknown=sum(1 for r in in_syl if r["correctness"] is None))
    share("in-syllabus with a citation (NFR-25) ",
          sum(1 for r in in_syl if r["source"] == SOURCE_COURSE and r["citations"]), len(in_syl), 0.90)
    share("off-syllabus labelled general (NFR-26)",
          sum(1 for r in off_syl if r["source"] == SOURCE_GENERAL), len(off_syl), 1.0)

    lats = sorted(r["latency_s"] for r in results)
    if lats:
        p95 = lats[math.ceil(0.95 * len(lats)) - 1]
        lines.append(f"answer time (NFR-17): mean {sum(lats) / len(lats):.1f} s, 95th percentile {p95:.1f} s  "
                     f"target <= 15 s  {'PASS' if p95 <= 15 else 'FAIL'}")
    scores = [r["correctness"] for r in results if r["correctness"] is not None]
    if scores:
        lines.append(f"mean judge score (1-5): {sum(scores) / len(scores):.2f}")
    return lines


async def write_coverage(db, course: Course, items: list[dict], path: Path) -> None:
    """For each question, the passages the assistant would get. Calls no LLM and saves nothing in the database."""
    out = [f"# What the {course.code} materials say for each question", "",
           "Course text: keep this file on your computer, don't commit it.", ""]
    for n, item in enumerate(items, start=1):
        out += [f"## {n}. {item['question']}", "", f"Kind: `{item['kind']}`", "",
                f"Reference answer: {item.get('reference', '')}", ""]
        passages = await search_materials(db, course.id, item["question"], k=3)
        if not passages:
            out += ["No passages found.", ""]
        for p in passages:
            text = " ".join(p.text.split())
            out += [f"- **{p.title}, {p.location_label}** (similarity {p.vector_similarity:.2f}): {text[:700]}", ""]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(out), encoding="utf-8")


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--course", required=True, help="course code to evaluate, e.g. WIA2005")
    parser.add_argument("--set", type=Path, default=BACKEND / "eval" / "qa_set.jsonl")
    parser.add_argument("--limit", type=int, default=0, help="evaluate only the first N questions")
    parser.add_argument("--out", type=Path, default=None, help="write detailed results to this JSON file")
    parser.add_argument("--coverage", type=Path, default=None,
                        help="only write what the materials say for each question to this file, then stop (no LLM)")
    args = parser.parse_args()

    items = load_set(args.set)
    if args.limit:
        items = items[: args.limit]

    async with AsyncSessionLocal() as db:
        course = (await db.execute(select(Course).where(Course.code == args.course))).scalar_one_or_none()
        if course is None:
            print(f"No course with code {args.course} (index it first, or run scripts/kb_sync.py).")
            return 1
        if args.coverage:
            await write_coverage(db, course, items, args.coverage)
            print(f"{len(items)} questions written to {args.coverage}")
            return 0
        drafts = sum(1 for i in items if i.get("draft"))
        if drafts:
            print(f"Note: {drafts} of {len(items)} questions are still marked draft, so these numbers are a trial run.\n")
        if 0 < llm.settings.LLM_RPM < 60:
            print(f"Note: LLM_RPM is {llm.settings.LLM_RPM}, so answers wait for the request limit and the answer "
                  "times come out too long. If your AI provider allows it, run with LLM_RPM=60.\n")
        student_id = await get_or_create_student(db, course)

        results = []
        for item in items:
            session = ChatSession(student_id=student_id, course_id=course.id)
            db.add(session)
            await db.flush()
            start = time.perf_counter()
            reply = await answer_question(db, session, course, item["question"])
            latency = time.perf_counter() - start
            score = await judge_correctness(item["question"], item.get("reference", ""), reply.content)
            results.append({
                "question": item["question"], "kind": item["kind"], "source": reply.source_type,
                "citations": len(reply.citations or []), "latency_s": round(latency, 2),
                "correctness": score, "reference": item.get("reference", ""), "answer": reply.content,
                "cited": [f"{c['title']}, {c['location']}: {c['snippet']}" for c in reply.citations or []],
            })
            print(f"[{item['kind'][:3]}] {item['question'][:60]:<60} {reply.source_type:<7} "
                  f"{len(reply.citations or [])} cit  {latency:.1f}s  score={score}")

    print("\n=== Summary ===")
    print("\n".join(summarise(results)))

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"results written to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
