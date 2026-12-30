# UAT tasks and results (T107)

UAT-01 to UAT-10 are Shino's (FYP2 Report, Table 7.2.4). The rows below continue that table for Modules 1, 3, 4 and 8.

**Session:** not run yet. Date: [ ]. Place: [ ]. Participants: [ ] students, [ ] lecturers.

**Result** is Pass, Partly or Fail. Write it from what happened, for example "Pass (6 of 7)". A failed task is a finding, not
something to hide: note it and what was done about it.

## Tasks

| ID | User | Task | Acceptance criterion | Result | Comments |
|---|---|---|---|---|---|
| UAT-11 | Both | Sign in with your SPeCTRUM account and open your profile | Signed in, and the name, number and courses shown are right |  |  |
| UAT-12 | Student | Read the consent notice, take the selfies and the matric card photo | Finished within 3 minutes without help (NFR-43), and the result is shown |  |  |
| UAT-13 | Lecturer | Open Face verification, compare a waiting student's selfies with the card, and approve or reject | The lecturer can decide from the screen, and the student sees the result |  |  |
| UAT-14 | Student | Walk past the camera while the class is open | Marked Present or Late, and the phone shows it within 5 s (NFR-15) |  |  |
| UAT-15 | Lecturer | Open the class, watch students appear, then close it | Opened and closed within 3 taps each (NFR-42); the list updates by itself; students without a record become Absent |  |  |
| UAT-16 | Both | A student who wasn't recognised flags it; the lecturer confirms or rejects the flag | The lecturer sees the flag during the class, and the student sees the decision |  |  |
| UAT-17 | Lecturer | Change one student's status, then export the attendance as CSV and PDF | The change is saved and reaches SPeCTRUM; both files show it |  |  |
| UAT-18 | Student | Open My Attendance for a course | Own records and rate are right and clear |  |  |
| UAT-19 | Student | Ask the AI assistant two questions about WIF3001 and open a source, then ask one unrelated question | Course answers show sources that open at the right place; the unrelated answer is labelled as general knowledge |  |  |
| UAT-20 | Student | Make a summary, flashcards and practice questions for one topic | All three are made and are useful for studying |  |  |
| UAT-21 | Student | After the quiz results are released, open From your quizzes and ask why one answer was wrong | The weak topics match the mistakes, and the explanation is clear with a source |  |  |
| UAT-22 | Lecturer | Ask your own materials a question, then open Before next class | The answer shows sources, and the most-missed quiz topics match the results |  |  |
| UAT-23 | Student | Withdraw consent for face data | The status shows no face is enrolled any more |  |  |
| UAT-24 | Administrator | In the browser, find an account, check the camera's status and open the audit log | The details are right, and the session's actions are in the log |  |  |

## Which requirements each task checks

| ID | Requirements |
|---|---|
| UAT-11 | FR-101, 102, 107 |
| UAT-12 | FR-109 to 112, 115 |
| UAT-13 | FR-113, 114 |
| UAT-14 | FR-401 to 406, 301 |
| UAT-15 | FR-219, 302, 305 |
| UAT-16 | FR-314, 315 |
| UAT-17 | FR-304, 309 to 311, 313 |
| UAT-18 | FR-306 to 308 |
| UAT-19 | FR-805, 806, 809 |
| UAT-20 | FR-810, 811 |
| UAT-21 | FR-821 to 823 |
| UAT-22 | FR-815, 816, 824 |
| UAT-23 | FR-116 |
| UAT-24 | FR-103, 108, 118, 408 |

## Numbers to write down

| What | Target | Measured |
|---|---|---|
| Face enrolment time per student (UAT-12) | 3 minutes or less (NFR-43) |  |
| Submissions approved automatically, out of all submitted (UAT-12) | - |  |
| Entries recognised, out of all entries by enrolled students (UAT-14) | 95% (NFR-23) |  |
| Students marked as someone else (UAT-14) | 1% or less (NFR-23) |  |
| Seconds until the phone shows the attendance (UAT-14) | 5 s or less (NFR-15) |  |

With a few participants these are early signs, not proof of NFR-23. Say how many entries there were.

## Problems found

| # | Task | What happened | Fixed? |
|---|---|---|---|
|  |  |  |  |

## Form results

To be filled in from the Google Form: number of answers, the average for each 1 to 5 statement, and the main comments.
