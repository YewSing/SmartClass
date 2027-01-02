# Functional Requirements

**Project:** Smart Classroom Management System (SmartClass) — UM FYP
**Source of scope:** `docs/private/PROJECT PROPOSAL PAPER.pdf` (local only, git-ignored) (revised scope, Nov 2026)
**Module ownership:** M1, M3, M4, M8 → Yong Yew Sing | M2, M5, M6, M7 → Chow Shino
**Last revised:** 2026-12-26 (M1, M3, M4, M8 rewritten 2026-11-08; M2, M5, M6, M7 written by Shino, last revised 2026-12-26)

IDs are numbered per module: `FR-1xx` = Module 1, `FR-2xx` = Module 2, `FR-3xx` = Module 3, and so on.
Priorities use MoSCoW. **Deferred** = in scope of the proposal but blocked on another module; not built until that module exists.

---

## Context: SPeCTRUM (Moodle) integration

UM's LMS, SPeCTRUM, runs on Moodle. Real SPeCTRUM signs users in with Microsoft 365 SSO and gets enrolments from MAYA. SmartClass can't get web-service access to the real SPeCTRUM, so it uses a **local Moodle 4.5 instance that simulates SPeCTRUM** (`backend/moodle/`). Moodle is the source of truth for:

- user accounts (students and lecturers) and their credentials,
- courses, enrolments and lecturer assignments,
- course materials uploaded by lecturers,
- the official attendance record (Moodle Attendance plugin, `mod_attendance`).

Every SmartClass feature runs in SmartClass. Moodle is only the source of data and the place finalised attendance is copied to.

---

## Module 1 — User Management (Owner: Yew Sing)

### 1A. Authentication and accounts

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-101 | The system shall authenticate students and lecturers with their SPeCTRUM (Moodle) username and password through Moodle's token-based web-service login. SmartClass shall never store the Moodle password. | Must Have | Student, Lecturer |
| FR-102 | The system shall create a SmartClass account automatically on a user's first successful Moodle login. The role (student or lecturer) shall be derived from the user's Moodle course roles. | Must Have | System |
| FR-103 | The system shall authenticate administrators with a local email and password, independent of Moodle, in the web app only. The phone apps have no administrator sign-in. | Must Have | Admin |
| FR-104 | The system shall retrieve courses, student enrolments and lecturer assignments from Moodle on login and on a manual or scheduled sync, and shall reflect enrolments added or removed in Moodle. Class lists shall not be maintained separately in SmartClass. | Must Have | System |
| FR-105 | The system shall enforce role-based access control with three roles (Student, Lecturer, Administrator), so each user can only reach the functions and data their role permits. | Must Have | System |
| FR-106 | The system shall issue a short-lived access token and a refresh token after login, and shall support logout. | Must Have | System |
| FR-107 | The system shall let users view their profile: name, matric/staff number, email, faculty and enrolled or taught courses. Moodle-sourced fields are read-only. | Should Have | All |
| FR-108 | The system shall let administrators view all accounts, deactivate or reactivate an account, and create other administrator accounts. | Should Have | Admin |

### 1B. Face data registration (self-enrolment with student-card verification)

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-109 | The system shall require a student to accept a PDPA consent notice in the mobile app before any face data is captured, and shall record the consent version and timestamp. | Must Have | Student |
| FR-110 | The system shall let a student self-enrol their face in the mobile app by taking guided selfies (several angles) and a photo of their UM matric card. | Must Have | Student |
| FR-111 | The system shall automatically verify a submission by (a) comparing the face on the matric card with the selfies against a similarity threshold, and (b) reading the matric number (and name) from the card with OCR and checking it matches the logged-in student's account. | Must Have | System |
| FR-112 | The system shall approve the submission automatically when both checks in FR-111 pass, and shall then register the face embeddings for attendance recognition. | Must Have | System |
| FR-113 | When either check in FR-111 fails, the system shall place the submission in a verification queue for lecturers of the student's courses, showing the selfie and the card side by side with the OCR result and similarity score. The lecturer shall approve or reject it with a reason. | Must Have | Lecturer |
| FR-114 | The system shall notify the student of the verification result and let a rejected student submit again. | Should Have | Student |
| FR-115 | The system shall show the student their face enrolment status: not enrolled, pending review, active or rejected (with reason). | Should Have | Student |
| FR-116 | The system shall let a student withdraw consent, which deletes their face embeddings. | Must Have | Student |
| FR-117 | The system shall let administrators act as a fallback: perform the lecturer review in FR-113, and reset a student's face data. | Should Have | Admin |
| FR-118 | The system shall record an audit entry for every face verification decision, consent change, account deactivation and role change. | Should Have | System |
| FR-119 | The system shall let lecturers open any class they teach and view its details and full list of enrolled students, with each student's matric number and face registration status. | Should Have | Lecturer |

---

## Module 2 — Dashboard and Notifications (Owner: Shino)

Role-based dashboards, and in-app, push and email notifications.

### 2A. Dashboards

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-201 | The system shall show each student a dashboard with today's classes, their courses, Moodle deadlines and announcements, important notifications and live class activities. | Must Have | Student |
| FR-202 | The system shall show each lecturer a dashboard with today's classes, attendance, participation, quizzes, at-risk alerts and important notifications. | Must Have | Lecturer |
| FR-203 | The system shall retrieve announcements and deadlines from Moodle at login and on a schedule, and show them with a link back to Moodle. | Must Have | System |
| FR-204 | The system shall let a student open a course's Moodle main page inside the app. | Should Have | Student |

### 2B. Notification delivery

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-205 | The system shall provide one internal event interface that all modules use to raise notifications. | Must Have | System |
| FR-206 | The system shall send notifications for attendance, face enrolment, quiz, poll, quick question, confusion, at-risk, announcement and deadline events. | Must Have | System |
| FR-207 | The system shall give every notification one priority: urgent, important or general. | Must Have | System |
| FR-208 | The system shall show unread urgent and important notifications from recent days at the top of the dashboard. | Must Have | System |
| FR-209 | The system shall keep an in-app notification feed for each user, with read and unread status. | Must Have | All |
| FR-210 | The system shall send urgent and important notifications as push notifications on Android. | Must Have | System |
| FR-211 | The system shall send urgent and important notifications by email. | Should Have | System |
| FR-212 | The system shall register a device for push notifications at sign-in and remove it at logout. | Must Have | System |
| FR-213 | The system shall show new notifications in the open app without a manual refresh. | Must Have | System |
| FR-214 | The system shall let a user turn off push and email for general notifications. | Could Have | All |
| FR-215 | The system shall remind students before a Moodle deadline or an unsubmitted graded quiz closes. | Should Have | Student |
| FR-216 | The system shall not send the same notification to the same user twice. | Should Have | System |
| FR-217 | The system shall let a lecturer send an announcement to all students of a course and post it to Moodle. | Should Have | Lecturer |
| FR-218 | The system shall delete notifications after a configurable retention period. | Could Have | System |

### 2C. Class session lifecycle

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-219 | The system shall open each class's session automatically at its scheduled time, starting a configurable time before the class (default 10 minutes), and close it at the scheduled end. | Must Have | System |
| FR-220 | The system shall let a lecturer set the weekly schedule (day, time, room) of the classes they teach. Moodle doesn't supply a timetable, so the schedule is kept in SmartClass. | Must Have | Lecturer |
| FR-221 | The system shall let the lecturer start a class now, extend it, or end it early. These actions are audited and don't alter the weekly schedule. A change to the weekly schedule applies from the next class (at most one scheduled session per class per day); Start now covers an extra class. A class that didn't happen is confirmed "Not held" (FR-317). | Must Have | Lecturer |

---

## Module 3 — Attendance Management (Owner: Yew Sing)

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-301 | The system shall record a student as **Present**, with a timestamp, when Module 4 submits a verified recognition for that student during an open session. If that recognition comes more than a configurable time (default 15 minutes) after the class's effective start time, the status is **Late** instead. Only the first recognition counts. | Must Have | System |
| FR-302 | The system shall mark every enrolled student without a Present or Late record as **Absent** when the session closes. | Must Have | System |
| FR-303 | The system shall use four attendance statuses: Present, Late, Excused and Absent. Excused is set only by a lecturer's override (for example, for a medical certificate). | Must Have | System |
| FR-304 | The system shall let the lecturer manually override a student's status for a session, with an optional reason. Each override shall be logged with actor, old status, new status, reason (if given) and timestamp. | Must Have | Lecturer |
| FR-305 | The system shall show the lecturer a live view of an open session: who is present or late, who is not yet recognised, and the counts. It shall update without a manual refresh. | Must Have | Lecturer |
| FR-306 | The system shall keep the attendance history of every student for every session of each course. | Must Have | System |
| FR-307 | The system shall calculate each student's attendance rate per course ((Present + Late sessions) ÷ (closed sessions − Excused sessions)), so Late counts as attended and Excused doesn't count against the student. | Must Have | System |
| FR-308 | The system shall let a student view their own attendance history and attendance rate per course. | Must Have | Student |
| FR-309 | The system shall let a lecturer generate attendance reports for a session, or for a course over a date range, and export them as CSV. | Should Have | Lecturer |
| FR-310 | The system shall copy the finalised attendance of a closed session to the matching session of the course's Moodle Attendance activity (`mod_attendance`). Failed syncs shall be retried automatically. | Must Have | System |
| FR-311 | The system shall re-sync a session to Moodle when its attendance is overridden after the first sync, and shall show the lecturer each session's sync status (pending, synced, failed). A closed or overridden session is sent at once and its new status appears on the lecturer's screen without a refresh; the queue and retries remain for when Moodle is down. | Should Have | Lecturer |
| FR-312 | The system shall expose attendance records and rates through an internal read interface for Module 7 (Learning Analytics). | Must Have | System |
| FR-313 | The system shall export attendance reports as PDF. | Could Have | Lecturer |
| FR-314 | The system shall let an enrolled student with no attendance record flag in the app, during an open session, that they are in class but weren't recognised, and shall alert the lecturer in the app. | Must Have | Student |
| FR-315 | The system shall let the lecturer confirm a flag, recording Present or Late from the flag time, or reject it with a reason. The decision is audited and shown to the student. An unresolved flag leaves the student Absent and stays in the lecturer's list. | Must Have | Lecturer |
| FR-316 | The system shall compare synced sessions with Moodle and never silently overwrite a status changed there. It shall show the lecturer both values and let them choose. Student self-marking in Moodle stays off for these sessions. | Should Have | Lecturer |
| FR-317 | When a session reaches its end with no recognitions and no lecturer action, the system shall not mark anyone Absent or sync to Moodle until the lecturer confirms whether the class was held. | Must Have | System, Lecturer |

---

## Module 4 — Facial Recognition Attendance Verification (Owner: Yew Sing)

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-401 | The system shall use a Raspberry Pi with a USB webcam (Logitech) at the classroom entrance, which captures frames only while an attendance session is open for its room. | Must Have | System |
| FR-402 | The Raspberry Pi shall detect faces locally and send only the cropped face images to the backend over an authenticated connection (per-device key). | Must Have | System |
| FR-403 | The backend shall extract a face embedding from each crop and match it against the registered embeddings of students enrolled in the session's course, accepting a match only at or above a configurable similarity threshold. | Must Have | System |
| FR-404 | The system shall confirm a student only after they are matched consistently across a configurable number of consecutive frames (default 3). | Must Have | System |
| FR-405 | The system shall submit each confirmed recognition, with timestamp and device ID, to Module 3 to record attendance. | Must Have | System |
| FR-406 | The system shall give feedback on recognition: the student is told on their phone that attendance was recorded, and the lecturer's live session view shows them as present or late. | Must Have | Student, Lecturer |
| FR-407 | The system shall keep faces that are detected but not matched as supporting evidence, not as a task for the lecturer. When a student flags (FR-314), the lecturer sees the closest unmatched face with its similarity. Lecturers are never asked to identify a face from memory. | Must Have | Lecturer |
| FR-408 | The system shall let administrators register camera devices, assign each to a room, and regenerate a device's key. Each device's online or offline status (heartbeat) shall be shown. | Should Have | Admin |
| FR-409 | The system shall support a USB webcam (Logitech) on a laptop as a backup capture device, using the same pipeline. | Should Have | System |
| FR-410 | The system shall delete unrecognised-face crops once they are resolved, or after a retention period. | Should Have | System |

---

## Module 5 — Classroom Interaction (Owner: Shino)

Non-graded real-time interaction during a class: questions, polls, quick questions, reactions and an "I Don't Understand" button.

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-501 | The system shall open and close the interaction session together with the class session, and let the lecturer pause it. | Must Have | Lecturer, System |
| FR-502 | The system shall let only the course's enrolled students and lecturers join its interaction session. | Must Have | System |
| FR-503 | The system shall let a student submit a live question, with an option to stay anonymous. | Must Have | Student |
| FR-504 | The system shall never show a lecturer or other students who asked an anonymous question. | Must Have | System |
| FR-505 | The system shall let students upvote each question once. | Should Have | Student |
| FR-506 | The system shall let a lecturer mark a question as answered, pin it or hide it. | Must Have | Lecturer |
| FR-507 | The system shall let a lecturer create, start and close a live poll. | Must Have | Lecturer |
| FR-508 | The system shall let each student vote once per poll and change the vote until it closes. | Must Have | Student |
| FR-509 | The system shall show the lecturer live poll results and let them choose whether students see the results. | Must Have | Lecturer |
| FR-510 | The system shall let a lecturer ask a live quick question and collect short text answers, showing the lecturer which student wrote each one. Other students never see them. | Should Have | Lecturer, Student |
| FR-511 | The system shall let students send quick reactions during the class. | Should Have | Student |
| FR-512 | The system shall provide an "I Don't Understand" button that students can turn on and off. | Must Have | Student |
| FR-513 | The system shall not grade any interaction in this module. | Must Have | System |
| FR-514 | The system shall notify the lecturer when a configurable share of the class presses "I Don't Understand" within a short time. | Should Have | System |
| FR-515 | The system shall show lecturers confusion only as class totals, never by student name. | Must Have | System |
| FR-516 | The system shall update the lecturer's and students' interaction screens in real time. | Must Have | System |
| FR-517 | The system shall store every interaction event for Module 7. | Must Have | System |
| FR-518 | The system shall show the lecturer a summary of each interaction session. | Should Have | Lecturer |
| FR-519 | The system shall let a lecturer export a session summary as Excel or CSV. | Could Have | Lecturer |

---

## Module 6 — AI-Powered Quiz and Assessment (Owner: Shino)

Lecturers draft quizzes with AI from the course materials, and students take them in the app as live games or graded quizzes.

### 6A. Drafting and review

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-601 | The system shall let a lecturer describe the quiz in a natural-language prompt, optionally with selected materials. | Must Have | Lecturer |
| FR-602 | The system shall draft multiple-choice and short-answer questions from the prompt and the course materials. | Must Have | System |
| FR-603 | The system shall tag each question with its topic and source, and explain the correct answer. | Must Have | System |
| FR-604 | The system shall let a lecturer edit, regenerate and approve the draft questions before publishing. | Must Have | Lecturer |

### 6B. Publishing and taking quizzes

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-605 | The system shall support two quiz types: a live game quiz that does not count toward marks, and a private graded quiz. | Must Have | Lecturer |
| FR-606 | The system shall let a lecturer set the quiz's timer, schedule and result release, then publish it to the enrolled students. | Must Have | Lecturer |
| FR-607 | The system shall let a student start or resume a quiz of their enrolled courses, with one attempt per graded quiz. | Must Have | Student |
| FR-608 | The system shall enforce the quiz timer on the server and submit automatically when the time is up. | Must Have | System |
| FR-609 | The system shall tell Module 8 whether a student has an active graded quiz attempt. | Must Have | System |

### 6C. Live game and leaderboards

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-610 | The system shall let a lecturer run a game quiz live in class, one question at a time. | Must Have | Lecturer, Student |
| FR-611 | The system shall reveal the correct answer, the class's answers and the explanation after each live question. | Must Have | System |
| FR-612 | The system shall award points for correct answers in a game quiz, with an optional speed bonus. | Must Have | System |
| FR-613 | The system shall show a leaderboard with the top five and the student's own rank in game quizzes only. | Must Have | Student |
| FR-614 | The system shall give game quizzes visual feedback, such as a countdown, answer streaks and a final podium. | Should Have | Student |

### 6D. Grading and results

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-615 | The system shall grade multiple-choice answers automatically and short answers with AI. | Must Have | System |
| FR-616 | The system shall show students only the marks and answers that the lecturer has released. | Must Have | Student |
| FR-617 | The system shall show the lecturer the quiz's submissions, score distribution, average and most-missed questions. | Must Have | Lecturer |
| FR-618 | The system shall give Module 8 each student's quiz answers with their topic, source and quiz type. | Must Have | System |
| FR-619 | The system shall give Module 7 each student's quiz scores, topics and participation. | Must Have | System |

---

## Module 7 — Learning Analytics and Early Warning (Owner: Shino)

Turns attendance, participation and quiz results into dashboards and rule-based at-risk alerts.

### 7A. Indicators and dashboards

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-701 | The system shall read attendance, interaction and quiz data from Modules 3, 5 and 6 without changing it. | Must Have | System |
| FR-702 | The system shall calculate each student's attendance, participation, confusion signals, quiz score trend and topic mastery per course. | Must Have | System |
| FR-703 | The system shall show the lecturer a course dashboard with attendance, participation, quiz performance and the number of at-risk students. | Must Have | Lecturer |
| FR-704 | The system shall show the lecturer each student's indicators, trends and alerts. | Must Have | Lecturer |
| FR-705 | The system shall let a student view only their own attendance, engagement, quiz performance and topic mastery. | Must Have | Student |
| FR-706 | The system shall show "not enough data" instead of an indicator or alert when there is too little data to judge. | Should Have | System |
| FR-707 | The system shall let a lecturer export course analytics as CSV or Excel. | Could Have | Lecturer |

### 7B. Early warning

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-708 | The system shall flag a student as at-risk for (a) low attendance, (b) consecutive absences, (c) declining quiz scores or (d) a drop in participation. | Must Have | System |
| FR-709 | The system shall let a lecturer change the at-risk thresholds of their courses and turn each rule on or off. | Should Have | Lecturer |
| FR-710 | The system shall check the at-risk rules after each class, after each graded quiz and at least once a day. | Must Have | System |
| FR-711 | The system shall notify the lecturer once when students newly become at-risk, as one summary per course. | Must Have | System |
| FR-712 | The system shall show the lecturer the at-risk students of a course and let them record a follow-up. | Must Have | Lecturer |
| FR-713 | The system shall count anonymous questions only in class totals, never for an individual student. | Must Have | System |
| FR-714 | The system shall let a lecturer open analytics only for the classes they teach. | Must Have | System |
| FR-715 | The system shall audit every alert follow-up and threshold change. | Should Have | System |
| FR-716 | The system shall show lecturers the most-missed quiz topics and the least engaged classes. | Could Have | Lecturer |

---

## Module 8 — Personalized Learning: AI Learning Assistant (Owner: Yew Sing)

Module 8 turns each course's lecturer materials into a course knowledge base. Students learn from it through a cited AI assistant (similar to NotebookLM). Help based on quiz results (FR-820–FR-824) reads Module 6 through `quiz_read` (backend T109; app screens T110, T111).

### 8A. Course knowledge base

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-801 | The system shall read course materials directly from the course's Moodle page (no re-upload to SmartClass), and shall detect new, changed and removed files on each sync. | Must Have | System |
| FR-802 | The system shall extract text from supported materials (PDF, PowerPoint, Word, plain text), split it into passages, create embeddings and store them in a per-course knowledge base. Each passage keeps its source file and page or slide number. | Must Have | System |
| FR-803 | The system shall let a lecturer trigger a sync of their course's materials, and shall sync automatically on a schedule. | Must Have | Lecturer |
| FR-804 | The system shall show the lecturer each material's processing status: indexed, no extractable text (e.g. scanned), unsupported or error. | Should Have | Lecturer |

### 8B. Student learning assistant

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-805 | The system shall let a student ask questions about a course they are enrolled in, and shall answer from that course's materials with citations (file and page or slide) for each claim. | Must Have | Student |
| FR-806 | When the materials do not cover a question, the system shall answer from general knowledge and clearly label the answer as not from the course materials. A question unrelated to the course and its field shall get only a short answer (one or two sentences) and a pointer back to the course. | Must Have | Student |
| FR-807 | The system shall restrict each student to the knowledge bases of the courses they are enrolled in. | Must Have | System |
| FR-808 | The system shall save chat sessions per student, let the student list, rename and delete them, and use the conversation history for follow-up questions. | Must Have | Student |
| FR-809 | The system shall let a student open a cited source straight from the citation: a cited PDF opens in the app at the cited page; other cited files (PowerPoint, Word) open in another app, with the citation showing the slide or section number. (Changed 2026-11-13: no passage screen in between.) | Should Have | Student |
| FR-810 | The system shall generate a summary or study guide for a selected material or topic, with citations. (The student app offers the summary only; study guide left its menu on 2026-11-14 because it read like a normal answer. The API still accepts it.) | Should Have | Student |
| FR-811 | The system shall generate non-graded flashcards and practice questions, with answers and citations, from a selected material or topic. | Should Have | Student |
| FR-812 | The system shall suggest external learning resources (YouTube videos and search keywords) for a topic the student is studying. | Could Have | Student |

### 8C. Lecturer view and integration

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-813 | The system shall show lecturers anonymised aggregates of what students ask the assistant (most-asked topics, the materials cited most often, and most-asked topics the materials don't cover). A topic is shown only when at least 5% of the enrolled students, and never fewer than 3, asked about it. Lecturers shall never be able to read individual students' chats. | Should Have | Lecturer |
| FR-814 | The system shall provide an internal retrieval interface over a course's knowledge base for Module 6 (quiz generation). | Should Have | System |
| FR-815 | The system shall let a lecturer ask questions over the materials of a course they teach, through the same assistant students use and with citations, so they can check what students are told. These chats are private to the lecturer and are not counted in question trends. | Should Have | Lecturer |
| FR-816 | The system shall generate a short "before next class" summary for the lecturer from the question trends (FR-813): what to revisit, with material sections, and what the materials don't cover. It shall use only the aggregates (topics that reach the FR-813 minimum), never individual chats. | Should Have | Lecturer |

### 8D. Deferred — depends on Module 6 quiz results

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-820 | The system shall refuse course-content help in the assistant while the student has an active graded quiz attempt in that course. | Must | System |
| FR-821 | The system shall analyse a student's incorrect quiz answers to identify weak topics or concepts. | Must | System |
| FR-822 | The system shall recommend the relevant sections of the lecturer's materials (and external resources, FR-812) for each weak topic, personalised per student. | Must | Student |
| FR-823 | The system shall explain why a student's quiz answer was wrong, citing the materials. | Should | Student |
| FR-824 | The system shall summarise, for lecturers, the topics and questions the class most often answers incorrectly, with the related material sections to revisit. A topic or question is shown only when at least 20% of the students who answered it, and never fewer than 3, got it wrong. | Should | Lecturer |

### 8E. App help and attendance answers (on by default; `ASSISTANT_APP_ANSWERS_ENABLED=false` turns them off)

Read-only answers inside the existing assistant chats. A language model only sorts the question; the answers are fixed text or figures filled in by code.

| ID | Description | Priority | Actor |
|----|-------------|----------|-------|
| FR-825 | The system shall answer questions about using the SmartClass app only from a fixed app guide for the user's role, and shall say so when the guide does not cover the question. | Could Have | Student, Lecturer |
| FR-826 | The system shall answer a student's questions about their own attendance (rate, counts, missed and recent classes, for one or all of their courses) with the same figures as the Attendance page, and shall refuse questions about another student. | Could Have | Student |
| FR-827 | The system shall answer a lecturer's questions about the attendance of courses they teach (class rate, students below the course's minimum attendance, students absent several times in a row) with the same figures as the Attendance and Analytics services, and shall refuse other courses. | Could Have | Lecturer |
| FR-828 | The system shall label these answers "App help" or "From your SmartClass data", shall never send attendance data or an answer holding student names to the language model provider, shall hide the names and matric numbers of the user's course mates or students in the question it sorts, shall leave them out of the question trends (FR-813), and shall give no course help through them during a graded quiz (FR-820). | Could Have | System |

---

## Notes and assumptions

- **Moodle simulation:** FR-101 uses the simulated SPeCTRUM's username and password. Real SPeCTRUM uses Microsoft 365 SSO, so signing in against the live system would need Microsoft OAuth and approval from UM IT. This is recorded as a scope limitation and future work.
- **Face privacy:** selfies and card photos are used only for verification and are then deleted. Only embeddings are kept (NFR-01, NFR-02). Lecturers never approve a face from memory: FR-113 always shows the card next to the selfie, and attendance flags (FR-315) are checked in the room.
- **Attendance statuses:** Present, Late, Excused and Absent (FR-304), which map one-to-one to Moodle's Attendance plugin.
- **No liveness detection** (proposal §4.9). The camera is at the entrance under the lecturer's supervision.
- **No offline buffering at the camera** (former FR-411, Could Have; moved to future work by decision, 2027-01-02). While the server is unreachable the camera keeps retrying and frames in that gap are dropped; the lecturer can mark attendance by hand. Saving crops and sending them later with their original time is future work.
- **Assistant language:** English only. An LLM API is required (provider set in configuration). Answers prefer course materials (FR-805) over general knowledge (FR-806).
- **Thresholds** (face similarity, consecutive frames, card-match similarity, aggregate minimum group size, retention periods, attendance minimum, consecutive absences, decline window, cooldowns, quiz reminder times, scoring points and speed bonus) are configuration values, not hard-coded.
- **Interfaces to other modules:** M2 receives events from FR-113, FR-114, FR-314, FR-406 (Yew Sing's modules). M5 and M6 feed M7. M6 reads M8's retrieval (FR-814) and exposes FR-609 and FR-618 to M8.
- **Anonymity (M5):** anonymous questions are hidden from lecturers, but their author is stored for class totals only.
- **iOS push:** per proposal §4.9, iOS gets in-app and email notifications only.
- **Quizzes are not synced to Moodle.** Proposal §4.6 says the quiz set syncs back to Moodle. This is dropped by decision (2026-11-20), because students play and are graded in SmartClass. Record it as a scope change.
- **Game vs graded quizzes (M6):** only graded quizzes count toward M7 score trends and trigger M8's FR-820 restriction. Game quiz answers feed M7 topic mastery and participation, and M8 as a lower-weight signal, but never the at-risk score-decline rule.
- **AI grading** of short answers is automatic; the lecturer can change a score (FR-615).
