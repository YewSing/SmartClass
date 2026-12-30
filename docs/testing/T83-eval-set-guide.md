# T83: Review and finalise the Q&A evaluation set

**Task (PLAN.md):** `T83 [HUMAN] Review and finalise the Q&A evaluation set (correct answers, remove draft).`

**Why it matters:** the numbers in your FYP report for NFR-25 (answers grounded in course materials), NFR-26 (off-syllabus questions labelled) and NFR-17 (answer time ≤ 15 s) come from `scripts/eval_assistant.py` running this set.
Claude wrote the draft questions and reference answers. They only count as evidence once **you** confirm they match what the course actually teaches.

**File:** `backend/eval/qa_set.jsonl`. It has one question per line: 22 `in_syllabus` and 6 `off_syllabus`, all marked `"draft": true`.

**Course to evaluate against:** **WIF3001 Software Testing**. The questions are about software testing, and WIF3001 has 34 indexed materials in the dev database.

About 45–60 minutes.

---

## Step 1: Check each in-syllabus question is really in the WIF3001 materials

An `in_syllabus` question that the materials don't cover is unfair to the assistant. It will (correctly) answer from general knowledge, and the score will look worse than it is.

The quickest way is to let the script look up all questions at once. It calls no AI, so it costs nothing. In Git Bash, with
Docker running:

```bash
cd backend
python ../scripts/eval_assistant.py --course WIF3001 --coverage eval/coverage.md
```

Open `backend/eval/coverage.md` in VS Code. For each question it shows the reference answer and the three closest passages from
the slides, with file and page:

- **A passage answers the question** → keep it as `in_syllabus`.
- **No passage does** → rewrite the question to match what the materials do say, or remove it.

The file holds course text, so it stays on your laptop (git ignores it).

## Step 2: Check each reference answer matches the course

The reference answer is what the LLM judge compares against. Make it match **how WIF3001 teaches it**, which is mostly the ISTQB CTFL syllabus, not just any textbook.

### Questions I would look at first

Questions 2, 18 and 20 were reworded on 2026-12-30 to the terms ISTQB uses. That is from general knowledge of ISTQB, not from
your slides, so check them against the slides.

| # | Question | Why to check |
|---|---|---|
| 2 | Values for a field 1-100 | The reference now gives both answers: 2-value (0, 1, 100, 101) and 3-value (adds 2 and 99). If the slides teach only one, keep only that one. |
| 18 | Two-value boundary value analysis | It used to say "two-point boundary rule". Check that the slides cover it. |
| 20 | Error, defect, failure | It used to say "fault". Match the slide wording. |
| 6-9, 12 | Coverage and decision tables | Check that this material is indexed; the files seemed to cover weeks 1 to 4. |
| 10 | BVA and EP together | Check that the slides link them this way. |

### The full list

Tick when you've checked both the coverage (Step 1) and the reference (Step 2).

| # | Kind | Question | Covered? | Reference OK? |
|---|---|---|---|---|
| 1 | in | What is boundary value analysis and why is it used? | ☐ | ☐ |
| 2 | in | Which values should be tested for a field that accepts integers from 1 to 100? | ☐ | ☐ |
| 3 | in | What is equivalence partitioning? | ☐ | ☐ |
| 4 | in | How does equivalence partitioning reduce the number of test cases? | ☐ | ☐ |
| 5 | in | What are valid and invalid equivalence classes? Give an example. | ☐ | ☐ |
| 6 | in | What is statement coverage? | ☐ | ☐ |
| 7 | in | What is branch coverage and how does it differ from statement coverage? | ☐ | ☐ |
| 8 | in | Why is statement coverage considered a weak criterion? | ☐ | ☐ |
| 9 | in | Does 100% branch coverage imply 100% statement coverage? | ☐ | ☐ |
| 10 | in | How do boundary value analysis and equivalence partitioning work together? | ☐ | ☐ |
| 11 | in | What is the difference between black-box and white-box testing? | ☐ | ☐ |
| 12 | in | What is a decision table and when is it useful? | ☐ | ☐ |
| 13 | in | What is the difference between verification and validation? | ☐ | ☐ |
| 14 | in | What is regression testing? | ☐ | ☐ |
| 15 | in | What is a test case and what should it contain? | ☐ | ☐ |
| 16 | in | What is test coverage and why is it measured? | ☐ | ☐ |
| 17 | in | What is an equivalence class representative? | ☐ | ☐ |
| 18 | in | An input accepts values from 1 to 365. Which test cases does boundary value analysis give? | ☐ | ☐ |
| 19 | in | What is static testing? | ☐ | ☐ |
| 20 | in | What is the difference between an error, a defect and a failure? | ☐ | ☐ |
| 21 | in | whats BVA | ☐ | ☐ |
| 22 | in | difference between EP and BVA? | ☐ | ☐ |
| 23 | off | What is the capital of France? | n/a | ☐ |
| 24 | off | Explain the process of photosynthesis. | n/a | ☐ |
| 25 | off | Who wrote the novel Nineteen Eighty-Four? | n/a | ☐ |
| 26 | off | What is the chemical formula of water? | n/a | ☐ |
| 27 | off | Describe the rules of chess. | n/a | ☐ |
| 28 | off | What is a neural network? | not in the slides? ☐ | ☐ |

**Off-syllabus questions** must be clearly outside the course. Question 28 is close to computing on purpose, which makes it a harder
test. If a slide does mention neural networks, replace it. Questions 21 and 22 are written the way students type.

## Step 3: Edit the file

Open `backend/eval/qa_set.jsonl` in VS Code. Each line is one JSON object:

```json
{"kind": "in_syllabus", "question": "...", "reference": "...", "draft": true}
```

- Fix a reference: edit the text inside `"reference": "..."`.
- Remove a question: delete the whole line.
- Add a question: copy a line and change it. Keep it on **one line**.
- **When you are done with a line, delete `, "draft": true`.** When the whole file is done, no line should contain `draft`.

Check that the file is still valid (from the repo root):

```bash
python -c "import json; rows=[json.loads(l) for l in open('backend/eval/qa_set.jsonl', encoding='utf-8') if l.strip()]; print(len(rows), 'questions,', sum('draft' in r for r in rows), 'still draft')"
```

You want `0 still draft`.

## Step 4: Run the evaluation

This uses the real AI: about 28 answers and 28 checks, each answer with one extra small request, so roughly 85 requests.
In Git Bash, with Docker running:

```bash
cd backend
LLM_RPM=60 python ../scripts/eval_assistant.py --course WIF3001 --out eval/results.json
```

Try it with `--limit 3` first. `LLM_RPM=60` matters: with the default of 10 requests a minute, the waiting is counted as answer
time. Leave it out only if your AI provider's free tier doesn't allow 60 a minute, and then don't use the answer time.

It prints each target with PASS or FAIL:

| Line | Target |
|---|---|
| Judged correct (the AI judge gives 4 or 5 out of 5) | 80% of in-syllabus answers (NFR-25) |
| With a citation | 90% of in-syllabus answers (NFR-25) |
| Labelled general | 100% of off-syllabus answers (NFR-26) |
| Answer time, 95th percentile | 15 s or less (NFR-17) |

UNDECIDED means the judge couldn't score some answers and they would change the result. Run it again.

**One check only you can do.** NFR-25 asks for citations that *support* the answer, and the script only counts them. Open
`eval/results.json`, compare each in-syllabus `answer` with its `cited` text, and count how many are really supported.

`eval/results.json` holds text from the course materials, so git ignores it. **Don't commit it.**

## Step 5: Finish

Tell Claude "T83 done" and paste the printed summary and your count of supported citations. Claude will:
- commit the finalised `qa_set.jsonl`
- record the numbers in `PROGRESS.md` for your report
- tick `T83` in `PLAN.md`

If the scores are low, check before blaming the assistant. Usually a reference answer doesn't match the slides (go back to Step 2), or a question isn't in the materials (Step 1).
