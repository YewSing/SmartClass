# Use Cases: Module 8 — Personalized Learning (AI Learning Assistant)

**Module:** 8 | **Owner:** Yew Sing
**Requirements:** FR-801–FR-816, FR-820–FR-824 (over Module 6's `quiz_read`), FR-825–FR-828, NFR-08, NFR-09, NFR-11, NFR-17, NFR-18, NFR-25, NFR-26, NFR-33, NFR-47

---

## UC-801: Sync course materials into the knowledge base

- **Actor:** System (scheduled), Lecturer (manual)
- **Description:** SmartClass reads the materials the lecturer already put on the Moodle course page and indexes them. Nothing is uploaded twice.
- **Preconditions:** Course exists in SmartClass and Moodle; Moodle service token configured.
- **Postconditions:** Each material has a status; indexed passages are searchable with their source file and page or slide.

**Main Flow:**
1. Triggered on a schedule or when the lecturer taps "Sync materials" (FR-803).
2. System lists the course's files from Moodle and compares them with what is indexed (new, changed, removed) (FR-801).
3. For each new or changed file: download, extract text, split into passages, embed, store with source location (FR-802).
4. Passages of removed files are deleted.
5. System records each material's status: indexed, no text, unsupported or error (FR-804).

**Exception Flows:**
- *Scanned PDF with no text layer:* status "no text"; lecturer sees it in the materials list.
- *Moodle unreachable:* keep the existing knowledge base, record the failure, retry next cycle.

---

## UC-802: Ask the assistant a question

- **Actor:** Student
- **Preconditions:** Student is enrolled in the course; the course has indexed materials.
- **Postconditions:** Question and answer saved in the chat session with citations.

**Main Flow:**
1. Student picks a course and opens or creates a chat session (FR-808).
2. Student types a question.
3. System rewrites follow-up questions into stand-alone queries using the chat history.
4. System retrieves the most relevant passages from that course's knowledge base only (FR-807).
5. LLM answers from the passages. Each claim carries a citation (file + page/slide) (FR-805).
6. App shows the answer. Tapping a citation opens the source directly: a PDF opens in the app at that page; PowerPoint and Word files open in another app (FR-809).

**Alternative Flows:**
- *Not covered by the materials:* the answer comes from general knowledge and is labelled "Not from your course materials" (FR-806, NFR-26). If the question has nothing to do with the course or its field, the answer is only one or two sentences and points back to the course.
- *Student has an active graded quiz in this course:* refuse (FR-820). Weak topics come back empty and "explain" is refused (423) too.

**Exception Flows:**
- *LLM error or timeout:* show "The assistant is unavailable, try again"; the question is not lost (NFR-33).
- *Course has no indexed materials:* say so, and still allow general-knowledge answers, labelled.

---

## UC-803: Manage chat sessions

- **Actor:** Student
- **Main Flow:** Student lists, renames or deletes their chat sessions for a course (FR-808). Only the student can see them (NFR-09).

---

## UC-804: Generate a summary or study guide

- **Actor:** Student
- **Main Flow:**
1. Student chooses "Summarise" from the study tools menu and types a topic.
2. System retrieves the relevant passages and generates a structured summary with citations (FR-810).
3. The summary is saved as a message in the chat, so it stays in the history.

(The student app dropped "Study guide" from the menu on 2026-11-14; the API still supports it.)

---

## UC-805: Practise with flashcards and practice questions

- **Actor:** Student
- **Main Flow:**
1. Student picks a material or topic and chooses "Flashcards" or "Practice questions" (FR-811).
2. System generates cards or questions with answers and citations. They are not graded and not seen by the lecturer.
3. Student flips cards or answers questions and sees the explanation with the source.

**Alternative Flows:**
- *Student asks for related videos:* system suggests YouTube videos and search keywords for the topic (FR-812, Could Have).

---

## UC-806: View anonymised question trends

- **Actor:** Lecturer
- **Preconditions:** Lecturer teaches the course.
- **Main Flow:**
1. Lecturer opens **AI Assistant**, chooses the course and taps **Insights**, which shows "What students ask".
2. System shows the most-asked topics and most-cited materials over a chosen period. Only topics asked by at least 5% of the enrolled students, and never fewer than 3, appear, with no names or chat text (FR-813, NFR-09).
3. Lecturer can open the cited material sections to decide what to revisit in class.

---

## UC-810: Lecturer asks their own materials

- **Actor:** Lecturer
- **Main Flow:**
1. Lecturer opens **AI Assistant**, which starts a new chat, and chooses a course they teach. Older chats are behind the clock icon.
2. Lecturer asks a question and gets the same cited answer a student would (FR-815).
3. Lecturer can spot a wrong answer or a gap, then fix or add materials in SPeCTRUM.

---

## UC-811: Read the "before next class" summary

- **Actor:** Lecturer
- **Main Flow:**
1. Lecturer taps **Before next class** in a new chat, or on the **Insights** page.
2. System shows a short summary of what to revisit, with material sections, and what the materials don't cover (FR-816).

**Alternative Flows:**
- *Too few questions so far:* system says there aren't enough questions yet.

---

## Quiz-based help (FR-820–FR-824; backend T109, screens T110/T111)

- **UC-807 Weak-area recommendations** (FR-821, FR-822): after a quiz, the system works out each student's weak topics from their wrong answers and recommends material sections (and external resources).
- **UC-808 Explain a wrong answer** (FR-823).
- **UC-809 Class-level most-missed topics for the lecturer** (FR-824).

They read Module 6 through `app/services/quiz_read.py` (docs/interfaces.md): a student only ever sees quizzes whose marks and answers the lecturer has released. Weak topics: under 70% right (a game answer weighs half) with at least one graded or two game questions missed; sections come from the course search. FR-824 lists only what at least 20% of the students who answered, and never fewer than 3, missed, with counts and no names.

---

## UC-812: Ask about the app or attendance (FR-825–FR-828; on unless `ASSISTANT_APP_ANSWERS_ENABLED=false`)

- **Actor:** Student, Lecturer
- **Main Flow:**
1. User asks in the assistant chat, for example "What's my attendance?" or "How do I extend a class?".
2. System sorts the question, reads the user's own attendance (or a taught course's) or the app guide, and fills in a fixed answer.
3. System shows it labelled "From your SmartClass data" or "App help", with the page to open.

**Alternative Flows:**
- *Another student, or a course that isn't theirs:* politely refused.
- *The guide doesn't cover it:* the system says so.
- *Sorting fails or is unsure:* the normal course answer; during a graded quiz, the quiz lock message (FR-820).
