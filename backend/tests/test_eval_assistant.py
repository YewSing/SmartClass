"""scripts/eval_assistant.py: the pass/fail summary for NFR-25, NFR-26 and NFR-17, and the coverage file."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "eval_assistant.py"
spec = importlib.util.spec_from_file_location("eval_assistant", SCRIPT)
ev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ev)


def _result(kind="in_syllabus", score=5, source="course", citations=1, latency=2.0):
    return {"kind": kind, "correctness": score, "source": source, "citations": citations, "latency_s": latency}


def _line(results, label):
    return next(line for line in ev.summarise(results) if label in line)


def test_four_and_five_count_as_correct_and_80_percent_passes():
    results = [_result(score=s) for s in (5, 4, 4, 5, 3)]
    assert "80.0%  (4/5)" in _line(results, "judged correct") and _line(results, "judged correct").endswith("PASS")
    results.append(_result(score=1))
    assert _line(results, "judged correct").endswith("FAIL")


def test_answers_the_judge_could_not_score_are_not_dropped():
    results = [_result(score=s) for s in (5, 5, 5, None, None)]
    assert "(3/5, 2 not scored)" in _line(results, "judged correct")
    assert _line(results, "judged correct").endswith("UNDECIDED")
    assert _line([_result(score=1), _result(score=None)], "judged correct").endswith("FAIL")


async def test_the_judge_leaves_a_thinking_model_room_to_answer(monkeypatch):
    async def chat(messages, max_tokens, temperature):
        if max_tokens < 500:
            raise ev.llm.LLMUnavailable("The AI ran out of room before answering.")
        return "4"

    monkeypatch.setattr(ev.llm, "chat", chat)
    assert await ev.judge_correctness("What is BVA?", "Edges.", "Testing the edges.") == 4


def test_citations_need_90_percent_and_off_syllabus_labels_need_all():
    results = [_result() for _ in range(9)] + [_result(source="general", citations=0)]
    assert _line(results, "with a citation").endswith("PASS")
    off = [_result("off_syllabus", source="general", citations=0) for _ in range(5)]
    assert _line(off, "labelled general").endswith("PASS")
    assert _line(off + [_result("off_syllabus")], "labelled general").endswith("FAIL")


def test_answer_time_uses_the_95th_percentile():
    results = [_result(latency=2.0) for _ in range(18)] + [_result(latency=16.0), _result(latency=40.0)]
    line = _line(results, "answer time")
    assert "95th percentile 16.0 s" in line and line.endswith("FAIL")


def test_the_question_set_is_complete():
    items = ev.load_set(ev.BACKEND / "eval" / "qa_set.jsonl")
    assert {i["kind"] for i in items} == {"in_syllabus", "off_syllabus"}
    assert all(i["question"] and i["reference"] for i in items)
    assert len({i["question"] for i in items}) == len(items)


async def test_coverage_file_shows_the_passages_without_calling_the_llm(tmp_path, monkeypatch):
    async def search(db, course_id, query, k):
        return [SimpleNamespace(title="Week 3.pdf", location_label="page 7", vector_similarity=0.81,
                                text="Boundary\nvalues")] if "BVA" in query else []

    async def no_llm(*args, **kwargs):
        raise AssertionError("coverage must not call the LLM")

    monkeypatch.setattr(ev, "search_materials", search)
    monkeypatch.setattr(ev.llm, "chat", no_llm)
    out = tmp_path / "coverage.md"
    await ev.write_coverage(None, SimpleNamespace(id=1, code="WIF3001"), [
        {"kind": "in_syllabus", "question": "What is BVA?", "reference": "Edges."},
        {"kind": "off_syllabus", "question": "Capital of France?", "reference": "Paris."}], out)
    text = out.read_text(encoding="utf-8")
    assert "**Week 3.pdf, page 7** (similarity 0.81): Boundary values" in text
    assert text.count("No passages found.") == 1
