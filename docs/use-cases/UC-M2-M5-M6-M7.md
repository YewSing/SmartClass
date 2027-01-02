# Use Cases: Modules 2, 5, 6, 7 — Dashboard and Notifications, Classroom Interaction, AI Quiz, Learning Analytics

**Modules:** 2 (Dashboard and Notifications), 5 (Classroom Interaction), 6 (AI-Powered Quiz and Assessment), 7 (Learning Analytics and Early Warning) | **Owner:** Shino
**Requirements:** FR-201–FR-221, FR-501–FR-519, FR-601–FR-619, FR-701–FR-716, NFR-04, NFR-06, NFR-10–NFR-12, NFR-19–NFR-22, NFR-27–NFR-31, NFR-37–NFR-41, NFR-42, NFR-45, NFR-46, NFR-48

Use case IDs follow the module: UC-2xx = Module 2, UC-5xx = Module 5, and so on.

---

# Module 2 — Dashboard and Notifications

Module 2 is the front door of both apps and the messenger for every other module. Students and lecturers use the dashboard, the notification feed and class details, and events from other modules start most notifications.

## UC-201: View dashboard

- **Actor:** Student, Lecturer
- **Description:** The student or lecturer views their own dashboard, showing today's classes, important notifications and the information for their role.
- **Related requirements:** FR-201, FR-202, FR-203, FR-208, FR-217, FR-516, NFR-21, NFR-41
- **Preconditions:** The user is logged in and their courses have been synced from Moodle.
- **Postconditions:** None, the dashboard is read-only.

**Main Flow:**
1. The user opens the app and the system loads the dashboard for the user's role.
2. For a student, the system shows today's classes with attendance status, one card per course, the soonest deadlines and newest announcements from SPeCTRUM, and any live activity such as an open poll, quick question, live game or open quiz.
3. For a lecturer, the system shows the class running now or the next one, the attendance overview of the current or latest session, the participation summary, running and recent quizzes, at-risk alerts and the classes they teach.
4. Unread urgent and important notifications from the last 7 days appear at the top in a "Needs your attention" card, newest first, with "See all" opening the notification feed.
5. The user taps an item to open the related screen.

**Alternative Flows:**
- **A2.1:** A poll or quick question starts or closes while the student's dashboard is open, and its button appears or disappears without a refresh.
- **A5.1:** The lecturer taps a class, or the student taps a course card, and the class details open (UC-204).
- **A5.2:** The lecturer taps "Post announcement", picks a course and writes a title and message. The system sends an important notification to every enrolled student and posts it to the course forum in Moodle.

**Exception Flows:**
- **E1.1:** Moodle is unreachable. The dashboard still loads with the last synced announcements and deadlines and an "Updated" time.
- **E5.1:** Posting an announcement to Moodle fails. The in-app notification is still sent and the post is retried. If the last try fails, the lecturer receives an "announcement failed" notification.

---

## UC-202: Receive and read notifications

- **Actor:** Student, Lecturer
- **Description:** The user receives notifications about attendance, quizzes, announcements and deadlines in the app, by push and by email, and reads them in the notification feed.
- **Related requirements:** FR-205, FR-206, FR-207, FR-209, FR-210, FR-211, FR-213, FR-215, FR-216, FR-218, NFR-12, NFR-37
- **Preconditions:** The recipient has an account. For push, the app has registered a push token.
- **Postconditions:** The notification is in the user's feed, and pushed or emailed according to its priority.

**Main Flow:**
1. An event occurs, such as attendance being recorded or a quiz being published, and the system receives it.
2. The system builds the title, message, priority and link from the event registry, and skips the event if the same one was already sent to that user within its window.
3. The system adds the notification to each recipient's feed and shows it live if the app is open.
4. For urgent and important notifications, the system sends an Android push through the Expo service and an email, with no marks or performance figures in the text.
5. The user taps the notification in the feed, the push or the link in the email, and the related screen opens. In the feed it is also marked read. "Mark all as read" is also available.

**Alternative Flows:**
- **A1.1:** A SPeCTRUM deadline or an unsubmitted graded quiz is closing soon, and the student is reminded 24 hours and 1 hour before.
- **A3.1:** Notifications older than the retention period are deleted automatically.
- **A4.1:** On an iOS device no push is sent, and the notification appears in the app and by email.

**Exception Flows:**
- **E4.1:** Push or email fails. The action that raised the event is not affected, and failed emails are retried.

---

## UC-203: Manage notification settings

- **Actor:** Student, Lecturer
- **Description:** The user chooses whether general notifications are also sent as push and email.
- **Related requirements:** FR-212, FR-214
- **Preconditions:** The user is logged in.
- **Postconditions:** The setting is saved. Urgent and important notifications are always delivered.

**Main Flow:**
1. The user taps the bell to open the feed, then taps the settings icon.
2. The user turns push and email for general notifications on or off.
3. The system saves the choice and shows urgent and important as always on.

**Alternative Flows:**
- **A1.1:** The user signs in on a new phone, so the app registers its push token, and the token is removed again on logout.
- **A2.1:** The user taps "Send a test notification" and receives one test notification.

---

## UC-204: View class details

- **Actor:** Student, Lecturer
- **Description:** The lecturer views the details of a class, and the student views the page of a course.
- **Related requirements:** FR-204, FR-219, FR-221
- **Preconditions:** The user is logged in, and takes or teaches the course.
- **Postconditions:** None, the details are read-only.

**Main Flow:**
1. The lecturer taps a class, or the student taps a course card, on the dashboard.
2. For a lecturer, the system shows the course code and name, class type, day, time, room, weekly schedule and the list of students with their face registration status. The lecturer can search the list, edit the schedule or start the class.
3. For a student, the system shows the course's SPeCTRUM page inside the app, leaving out anything hidden from students.
4. The student taps an item. A file opens in the app, and any other item opens in SPeCTRUM.

**Exception Flows:**
- **E3.1:** The page or student list cannot be loaded, so the app says so and lets the user try again.

---

## UC-205: Open or close a class session

- **Actor:** System; Lecturer for manual changes
- **Description:** The system opens and closes one class session as a lifecycle, automatically from the schedule or through the lecturer's dashboard controls.
- **Related requirements:** FR-219, FR-220, FR-221
- **Preconditions:** The class has a weekly schedule, or the lecturer chooses to start an unscheduled or make-up class.
- **Postconditions:** The session is open, closed, or waiting for the lecturer to confirm whether an empty session was held.

**Main Flow:**
1. At the configured time before the scheduled class (default 10 minutes), the system opens the class session and links it to the room's camera device.
2. The lecturer can open the live session view from the dashboard and monitor that the session is running.
3. At the scheduled end, or when the lecturer ends the class early, the system closes the session and hands finalisation to Module 3.
4. The system stops the interaction, the room's capture path and prevents new attendance recognition once the session is closed.

**Alternative Flows:**
- **A1.1:** The lecturer taps "Start now" at the actual start time. The Late clock follows the actual start, and the change does not alter the weekly schedule.
- **A1.2:** The lecturer taps "Extend" to move the effective end later.
- **A1.3:** The lecturer starts an unscheduled or make-up class with "Start now".
- **A1.4:** The lecturer confirms that a session was held or not held when the scheduler cannot determine this from recorded activity.
- **A1.5:** The lecturer edits the weekly schedule. The change applies to the next class and not to a class already in progress.

**Exception Flows:**
- **E1.1:** The room's camera device is offline. The session still opens, and the system warns the lecturer and suggests the backup webcam.
- **E3.1:** The scheduled end arrives with no recognitions and no lecturer action. The system leaves the session waiting for confirmation; it marks nobody Absent and sends nothing to Moodle until the lecturer confirms whether the class was held.

---

# Module 5 — Classroom Interaction

Module 5 covers everything that happens live while a class is running. Students ask, vote, answer, and signal, the lecturer moderates and runs polls, and the system opens and closes the interaction together with the class and raises confusion alerts.

## UC-501: Run an interaction session

- **Actor:** Lecturer, System
- **Description:** The live interaction tools open by themselves when a class starts and close when it ends. The lecturer can pause them in between.
- **Related requirements:** FR-501, FR-502, FR-513
- **Preconditions:** The lecturer teaches the course.
- **Postconditions:** Enrolled students can join, or the session is closed and read-only.

**Main Flow:**
1. The class session starts through UC-205, and the system treats its interaction session as open.
2. The system shows "Join live class" on the dashboards of the course's students.
3. The lecturer opens the live interaction screen from the dashboard and students join from theirs.
4. Lecturer and students use questions, polls, quick questions and reactions (UC-502 to UC-505).
5. The class ends, the system closes the interaction session and the screens become read-only.
6. The interaction summary becomes available (UC-506).

**Alternative Flows:**
- **A4.1:** The lecturer pauses the interaction. Students can still read but not post until it is resumed.
- **A5.1:** The class is started again within the same time slot. The same interaction session opens again with its earlier questions and polls, and open screens go back to live by themselves.

**Exception Flows:**
- **E3.1:** A student who is not enrolled in the course tries to join and is refused.

---

## UC-502: Ask a live question

- **Actor:** Student
- **Description:** The student sends a question to the lecturer during class, optionally anonymously.
- **Related requirements:** FR-503, FR-504, FR-505, FR-516, NFR-10, NFR-19
- **Preconditions:** An interaction session is open for the student's course.
- **Postconditions:** The question appears in the lecturer's list.

**Main Flow:**
1. The student opens the live class from the dashboard.
2. The student types a question under "Ask a question" and chooses whether to send it anonymously.
3. The system adds the question to the list and the lecturer's screen updates at once.
4. Other students can upvote the question, once each.

**Alternative Flows:**
- **A2.1:** If anonymous, nobody sees who asked, and the author is stored only for class totals.

**Exception Flows:**
- **E2.1:** The interaction is paused or the class has ended, so the question cannot be sent.

---

## UC-503: Manage live questions

- **Actor:** Lecturer
- **Description:** The lecturer reads incoming questions and marks them answered, pins them or hides unsuitable ones.
- **Related requirements:** FR-505, FR-506, FR-516, NFR-06
- **Preconditions:** An interaction session is open.
- **Postconditions:** The question status is updated, and hidden questions are audited.

**Main Flow:**
1. The lecturer sees the newest unanswered questions on the live screen, and "See all" opens the full list ordered by pins, votes and time.
2. The lecturer reads a question and answers it in class.
3. The lecturer marks it as answered or pins it.
4. The system shows the new status to students at once.

**Alternative Flows:**
- **A3.1:** For an unsuitable question, the lecturer hides it and the system writes an audit entry.

---

## UC-504: Run a live poll or quick question

- **Actor:** Lecturer (primary), Student
- **Description:** The lecturer asks a poll, or a quick question answered in a few words, and watches the answers come in.
- **Related requirements:** FR-507, FR-508, FR-509, FR-510, NFR-45, NFR-46
- **Preconditions:** An interaction session is open.
- **Postconditions:** The results are saved with the session.

**Main Flow:**
1. The lecturer taps "Create a poll", types the question and 2 to 6 options, and chooses single or multiple choice and whether students see the results.
2. The lecturer taps "Start now". The system closes any poll still open and sends students a "poll started" notification, and the poll shows on the live class screen and as a button on their dashboard.
3. Each student votes once and can change the vote until the poll closes.
4. The lecturer watches the results update live.
5. The lecturer taps "Close poll". Students see the results only if the lecturer shows them, and this can be changed at any time during the class.

**Alternative Flows:**
- **A1.1:** The lecturer taps "Ask the class" and types a quick question with a length limit. The students are notified in the app. They answer in a few words and the lecturer reads the answers as a list with each student's name. The students are told that the lecturer sees their name, and never see each other's answers.
- **A2.1:** The lecturer saves the poll as a draft and starts it later.

---

## UC-505: Send a reaction or press "I Don't Understand"

- **Actor:** Student, System, Lecturer
- **Description:** The student signals that they are lost or reacts to the pace, and the lecturer sees the overall level of confusion in the class.
- **Related requirements:** FR-511, FR-512, FR-514, FR-515, FR-517, NFR-45
- **Preconditions:** An interaction session is open.
- **Postconditions:** The signal is recorded for the session and for Module 7.

**Main Flow:**
1. The student taps "I Don't Understand" and can add a topic.
2. The system turns the student's signal on and records the press. A second press within the cooldown (2 minutes by default) is not counted again.
3. The lecturer's screen shows how many students have it on right now and a timeline, with no names.
4. If enough students press within the time window, the system raises a "confusion spike" notification to the lecturer.
5. The lecturer slows down or explains again.
6. The student taps again to take the signal back, or the lecturer clears everyone's.

**Alternative Flows:**
- **A1.1:** The student turns on a quick reaction such as "Too fast". Tapping it again takes it back and tapping another switches. The lecturer sees how many of each are on and can clear them.

**Exception Flows:**
- **E1.1:** The interaction is paused or the class has ended, so the buttons are off and every signal goes down when the class ends.

---

## UC-506: Review the interaction summary

- **Actor:** Lecturer
- **Description:** The lecturer reviews what happened during an interaction session.
- **Related requirements:** FR-518, FR-519
- **Preconditions:** The class session has interaction data.
- **Postconditions:** None, or a CSV file is downloaded.

**Main Flow:**
1. The lecturer opens the Interaction tab, which lists class sessions with interaction data, newest first.
2. The lecturer can filter by course and time range, then opens a session.
3. The system shows its summary under Questions, Polls, Quick questions, Reactions and Confusion, including questions asked and answered, results and the confusion timeline.
4. The lecturer can export the summary as CSV, where anonymous questions appear without identity.

**Alternative Flows:**
- **A1.1:** The lecturer opens the same summary from the live screen during or right after the class.

---

# Module 6 — AI-Powered Quiz and Assessment

Module 6 has the most use cases because it covers the whole life of a quiz, from drafting with AI through publishing, playing or attempting, grading, and releasing results.

## UC-601: Draft a quiz from a prompt

- **Actor:** Lecturer (primary), System
- **Description:** The lecturer describes the quiz in plain language. The AI drafts questions from the course materials and fills in the quiz settings it finds in the prompt.
- **Related requirements:** FR-601, FR-602, FR-603, NFR-20, NFR-39
- **Preconditions:** The lecturer teaches the course and its materials are indexed by Module 8.
- **Postconditions:** A saved draft quiz with unapproved questions exists.

**Main Flow:**
1. The lecturer taps "Create quiz", then "Draft with AI", picks the class, level and materials and types a prompt such as "game quiz, 10 MCQ and 2 short-answer on week 5 slides, 20 seconds per question".
2. The system reads the quiz details from the prompt and fills the settings.
3. The system retrieves passages from the materials through Module 8's retrieval interface and asks the AI to write the questions.
4. Every question is labelled "from material" or "extended", tagged with a topic and source page or slide, and given an explanation of the correct answer.
5. The system shows the draft for review (UC-602).

**Alternative Flows:**
- **A2.1:** The prompt has no quiz details, so the settings stay at their defaults.
- **A5.1:** The lecturer refines the draft with a further prompt, for example "make question 3 harder".

**Exception Flows:**
- **E3.1:** The AI fails or times out. A clear error is shown, nothing is saved, and the lecturer can add questions manually.
- **E3.2:** The chosen materials have no extractable text, so the system says so and asks for other materials.

---

## UC-602: Review and publish a quiz

- **Actor:** Lecturer
- **Description:** The lecturer checks and edits the draft, confirms the settings and publishes the quiz to the class.
- **Related requirements:** FR-603, FR-604, FR-605, FR-606
- **Preconditions:** A draft quiz exists.
- **Postconditions:** The quiz is published to the enrolled students, who are notified.

**Main Flow:**
1. The lecturer opens the draft, where each question shows its source, label, answer and explanation.
2. The lecturer edits, deletes, reorders, regenerates or adds questions.
3. The lecturer approves the questions, and only approved questions can be published.
4. The lecturer reviews the title, type (game or graded), timer, open and close time, shuffle and result release.
5. The lecturer chooses the classes and taps "Publish", and the system sends a "quiz published" notification to the enrolled students.

**Alternative Flows:**
- **A5.1:** The lecturer taps "Save as draft" and continues later from the Draft list.
- **A5.2:** From the results page the lecturer can close the quiz now or move it back to draft, but a quiz with attempts cannot go back to draft or be edited.

**Exception Flows:**
- **E4.1:** A live game is chosen with a whole-quiz timer, so the system switches to per-question timers.

---

## UC-603: Run a live game quiz

- **Actor:** Lecturer (primary), Student
- **Description:** The lecturer plays a game quiz live in class. Students answer on their phones against a countdown and compete on a leaderboard.
- **Related requirements:** FR-610, FR-611, FR-612, FR-614, NFR-11, NFR-22, NFR-40, NFR-46
- **Preconditions:** A game quiz is published and the lecturer and students are in the app.
- **Postconditions:** Points and answers are saved and the leaderboard is shown. The game does not count toward marks.

**Main Flow:**
1. The lecturer opens the game quiz and taps "Start game". Students get a "game started" notification and tap "Join game" in the lobby.
2. The lecturer releases question 1 and students see it with a countdown.
3. Students answer and the lecturer sees live answer counts.
4. When the timer ends, or the lecturer taps "Show answer", answers are locked.
5. The system reveals the correct answer, how the class answered and the explanation. The answer is only sent at this moment.
6. The system awards base points plus a speed bonus.
7. The system shows the leaderboard with the top five and the student's own rank.
8. Steps 2 to 7 repeat for each question, and the game ends with a podium.

**Alternative Flows:**
- **A1.1:** A student who joins late enters at the current question.
- **A3.1:** The lecturer pauses, skips or ends the game and every screen follows. A skipped question gives no points.
- **A8.1:** With "Go on by itself" switched on, the next question comes a few seconds after each answer is shown.

**Exception Flows:**
- **E3.1:** A student loses connection and rejoins at the current question once reconnected.

---

## UC-604: Attempt a graded quiz

- **Actor:** Student
- **Description:** The student takes a graded quiz in the app within its time limit.
- **Related requirements:** FR-607, FR-608, FR-609, NFR-22, NFR-38
- **Preconditions:** The quiz is published and open, and the student is enrolled.
- **Postconditions:** The answers are submitted and graded, and the student has used their one attempt.

**Main Flow:**
1. The student opens the quiz card and taps "Start". The system records an active graded attempt for Module 8.
2. The system shows the questions with the timer, either for the whole quiz or per question.
3. The student selects or types answers, and each answer is saved within 5 seconds.
4. The student submits, or the timer ends and the system submits automatically.
5. The system grades multiple-choice answers at once and short answers through UC-605.
6. The student sees "Submitted", and the results appear after the lecturer releases them (UC-606).

**Alternative Flows:**
- **A3.1:** The connection drops or the app is closed. The student reopens the quiz and continues, saved answers are kept, and the time is not extended.

**Exception Flows:**
- **E1.1:** The student has already attempted the quiz, so the card opens the result instead.
- **E1.2:** The quiz is closed or not yet open, so it cannot be started and the card says when it opens or that it is closed.

---

## UC-605: Grade short answers automatically

- **Actor:** System (primary), Lecturer
- **Description:** The AI grades each short answer by comparing it with the suggested answer. The lecturer can change any score.
- **Related requirements:** FR-615, NFR-20, NFR-28, NFR-39
- **Preconditions:** A student has submitted an attempt with short-answer questions.
- **Postconditions:** Every short answer has a final score and a short reason.

**Main Flow:**
1. The system sends the student's short answers to the AI together with the suggested answers.
2. The AI returns a score, a short reason and how confident it is, and the score is final without lecturer approval.
3. The lecturer opens a student's attempt from the quiz results, reads the answer, score and reason, and can change the score and add feedback.
4. The system logs the change with the actor, old score, new score and time.

**Exception Flows:**
- **E2.1:** The AI fails, so the short answers stay "being marked" and are graded when the provider recovers. Multiple-choice grading is not affected.

---

## UC-606: View results and review answers (student)

- **Actor:** Student
- **Description:** The student sees their marks and reviews each question once the lecturer releases the results.
- **Related requirements:** FR-616, FR-603, NFR-11
- **Preconditions:** The student submitted the quiz and the lecturer released the results.
- **Postconditions:** None, the result is read-only.

**Main Flow:**
1. The student receives a "quiz graded" notification and taps it, or opens the quiz card.
2. The system shows the marks, and for each question the student's answer, the correct answer and the explanation, as far as the lecturer released them.
3. Where answers are released, each question names its course material and page or slide, and tapping it opens the material.

**Alternative Flows:**
- **A2.1:** The lecturer has not released marks or answers, so those parts stay hidden and the server does not send them to the app.
- **A3.1:** The material was removed, so only its name is shown.

---

## UC-607: View quiz results and release them (lecturer)

- **Actor:** Lecturer
- **Description:** The lecturer reviews how the class did and decides what students can see.
- **Related requirements:** FR-616, FR-617
- **Preconditions:** The quiz is published.
- **Postconditions:** Results are released to students as chosen.

**Main Flow:**
1. The lecturer opens the quiz results.
2. The system shows submissions, score distribution, average and the correct rate of each question, including the most-missed questions.
3. The lecturer taps "Release results" and chooses marks, answers, both or neither.
4. The system makes the chosen parts visible to students and sends a "quiz graded" notification.

**Alternative Flows:**
- **A3.1:** If the lecturer chose release on close, the system releases the results by itself when the quiz closes.

---

## UC-608: View a game leaderboard

- **Actor:** Student, Lecturer
- **Description:** Shows how students rank in one game quiz.
- **Related requirements:** FR-613
- **Preconditions:** At least one game quiz has been played.
- **Postconditions:** None, the leaderboard is read-only.

**Main Flow:**
1. The user opens a game quiz.
2. The system shows its leaderboard with the top five and the student's own rank.

**Alternative Flows:**
- **A2.1:** For a graded quiz no leaderboard is shown at all.

---

# Module 7 — Learning Analytics and Early Warning

Module 7 serves two audiences. Lecturers see class and student analytics and handle at-risk alerts, while students see only their own progress. The system evaluates the rules in the background.

## UC-701: View class analytics

- **Actor:** Lecturer
- **Description:** The lecturer sees how a course is doing in attendance, participation and quiz performance over time.
- **Related requirements:** FR-701, FR-703, FR-706, FR-707, FR-714, FR-716
- **Preconditions:** The lecturer teaches the course.
- **Postconditions:** None, or an export file is downloaded.

**Main Flow:**
1. The lecturer opens the Analytics tab and picks the class, and the figures cover the whole course.
2. The system checks that the lecturer teaches the course.
3. The lecturer can pick a time range such as the whole semester, week, month or a custom range.
4. The system shows the attendance trend by session, participation trend, quiz performance by quiz and by topic, and the number of at-risk students, under Overview, Attendance, Participation, Quizzes, Students and At risk.
5. The system also shows the most-missed quiz topics and the least engaged sessions.
6. The lecturer can tap "Export" and tick categories, where one category downloads as CSV and several download as one Excel file.

**Exception Flows:**
- **E2.1:** The lecturer does not teach the class, so the request is rejected.
- **E4.1:** There are too few sessions or quizzes, so the indicator shows "not enough data" and no alert is raised from it.

---

## UC-702: View a student's analytics

- **Actor:** Lecturer
- **Description:** The lecturer opens one student's indicators and trends.
- **Related requirements:** FR-702, FR-704, FR-713
- **Preconditions:** The lecturer teaches the course and the student is enrolled in it.
- **Postconditions:** None, the view is read-only.

**Main Flow:**
1. The lecturer opens a student from the Students or At risk tab, or from the list of students with the most absences.
2. The system shows the attendance rate, quiz average and participation first, then any at-risk rules the student meets.
3. The lecturer opens or folds the Attendance, Graded quizzes, Live games and Participation sections, which show absences, consecutive absences, scores and their trend, participation counts and topic mastery with line charts.
4. Anonymous questions are never included in the student's figures.

---

## UC-703: View my own progress

- **Actor:** Student
- **Description:** The student sees their own attendance, engagement and quiz performance.
- **Related requirements:** FR-702, FR-705, FR-706, FR-616
- **Preconditions:** The student is logged in.
- **Postconditions:** None, the view is read-only.

**Main Flow:**
1. The student opens the Insights tab.
2. The student picks a course and, if they like, a time range.
3. The system shows the student's attendance, engagement summary, quiz performance and topic mastery for that course, counting only released quiz results.
4. Topic mastery from graded quizzes and from class games is shown on separate tabs.

**Alternative Flows:**
- **A3.1:** There are too few sessions or quizzes, so the indicator shows "not enough data".

**Exception Flows:**
- **E3.1:** A student tries to read another student's data. This is impossible by design, since the student is always the caller.

---

## UC-704: Receive an at-risk alert and follow up

- **Actor:** System (primary), Lecturer
- **Description:** The system flags a student who meets a warning rule and tells the lecturer, who then records what they did.
- **Related requirements:** FR-708, FR-710, FR-711, FR-712, FR-715, NFR-31, NFR-06
- **Preconditions:** Early-warning rules are on, using defaults or the lecturer's settings.
- **Postconditions:** The alert has a follow-up status and is audited.

**Main Flow:**
1. The system evaluates the rules after each attendance session is finalised, after each graded quiz is graded and once a day.
2. A student meets a rule, for example attendance below the minimum, absent several sessions in a row, graded-quiz scores declining, or participation dropping sharply.
3. The system sends one at-risk summary per course to the lecturer, saying how many students are newly at risk and naming up to three with the rule that fired.
4. The lecturer taps the notification or opens Analytics, At risk, to see the students with their rules and figures.
5. The lecturer contacts the student, then marks the alert Acknowledged, Followed up or Dismissed, with an optional note.
6. The system writes an audit entry.

**Alternative Flows:**
- **A2.1:** The same rule fires again for the same student, and no second alert is sent until the rule clears and comes back.

**Exception Flows:**
- **E1.1:** The student has too little data, so no alert is raised.

---

## UC-705: Configure early-warning rules

- **Actor:** Lecturer
- **Description:** The lecturer changes the warning thresholds for a course they teach or turns individual rules off.
- **Related requirements:** FR-709, FR-715
- **Preconditions:** The lecturer teaches the course.
- **Postconditions:** The new thresholds apply from the next evaluation and the change is audited.

**Main Flow:**
1. The lecturer opens the course's Analytics, Thresholds tab.
2. The system shows each rule with its threshold, by default an attendance minimum of 80%, 3 consecutive absences, 3 declining quizzes and a 50% participation drop.
3. The lecturer changes a value or turns a rule on or off.
4. The lecturer taps "Save thresholds" and the system saves it and writes an audit entry.
