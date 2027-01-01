# Requests for Shino (Modules 2, 5, 6, 7)

Things Yew Sing's modules (1, 3, 4, 8) need from Shino's modules. Each request says what is
needed, what Yew Sing's side already provides, and its status. Shino (or her Claude session):
please read this when you pull `main`, and reply by editing the **Status / reply** line of the
request, or by message to Yew Sing.

---

## After pulling `main` (merge of 2026-11-14)

This merge brings Yew Sing's attendance device work (T42-T46b) and the Module 8 AI Assistant
(T90-T102). None of it changes Modules 2, 5, 6 or 7. To run it:

1. `cd backend && pip install -r requirements.txt` (InsightFace and onnxruntime are now in it).
2. `alembic upgrade head` (4 new migrations).
3. Check `backend/.env` against `backend/.env.example`: the database is on port **5433**,
   `INTERNAL_API_KEY` is no longer used, and `YOUTUBE_API_KEY` is new and optional. The backend
   starts without Moodle, LLM or YouTube keys; those features just stay off.
4. No new npm packages. Restart `uvicorn` after pulling (on Windows `--reload` can miss changes).

Removed: the old `frontend/admin` site (admin pages are now in the lecturer web app), the
`face_worker` service and `/internal/*` routes, and the old `/student/assistant/summaries` and
`/student/assistant/study-tools` endpoints (study tools now run inside a chat:
`POST /student/assistant/sessions/{id}/tools`). Setup steps are in `README.md`.

---

## R1 — Notifications for face enrolment (M2) — opened 2026-11-10

**Why:** a student self-enrols their face (FR-110). If the automatic checks fail, the submission
waits for a lecturer's review (FR-113). FR-114 says the student is told the result.
Notifications are Module 2.

**Needed from M2:** deliver two events (push, in-app or email, whichever M2 supports):

| Event | To | When | Payload |
|---|---|---|---|
| `face_enrolment.pending_review` | lecturers of the student's courses | a submission needs review | `{enrolment_id, student_name, matric_no, courses}` |
| `face_enrolment.result` | the student | a lecturer/admin decided | `{enrolment_id, status: "active" \| "rejected", reason}` |

**What Yew Sing's side provides:** `app/services/notify.py` with
`emit(event: str, user_ids: list[int], payload: dict)` (PLAN.md T44). Until M2 hooks in, it only
logs and the apps refresh their own screens. M2 replaces or wraps `emit` to deliver. The same
hook will carry `attendance.recorded` (student) and `attendance.flagged` (lecturer), listed in
`docs/requirements/functional-requirements.md` under Module 2.
Built in T44 (2026-11-13): `emit` exists, logs only, and raises `attendance.recorded`; see
`docs/interfaces.md`.

**Question for Shino:** is `emit(event, user_ids, payload)` a shape that works for M2? If you
prefer a different one (e.g. with a priority level: urgent / important / general), say so here
before T44 is built.

**Status / reply:** done (Shino, 2026-12-15). `emit(event, user_ids, payload)` works as it is; the priority comes from
the event type. All four events are delivered in the app, and the important ones also by push and email. Details are in
`docs/interfaces.md` ("Module 2 notification events").

---

## R2 — Use the attendance read interface in M7 (M7) — opened 2026-11-12

**Why:** since T30 attendance has four statuses (present, late, excused, absent) and Late counts as
attended (FR-307). `routers/analytics.py` still counts only `present` and the old `unidentified`, so
M7's rates disagree with the student app.

**What Yew Sing's side provides:** `app/services/attendance_read.py` (FR-312): records per course or
student, rates, and consecutive absences, described in `docs/interfaces.md`.

**Needed from M7:** read attendance through those functions instead of counting `AttendanceRecord`
rows directly. Tell Yew Sing if M7 needs anything the interface doesn't give.

**Status / reply:** accepted (Shino, 2026-11-21). The old `routers/analytics.py` was removed in
plan-shino.md S02; the rebuilt M7 (S60) reads attendance only through `attendance_read`.

---

## Note for Yew Sing — M2 hook in Moodle login (FR-203) — 2026-11-22

Shino's S16 adds two small, additive changes to M1 so the dashboard can show Moodle announcements
and deadlines (FR-203): `MoodleProfile.moodle_token` (the user's own token, hidden from `repr`, set
in `moodle_auth.authenticate`) and one call in `POST /auth/moodle-login` after its commit,
`moodle_snapshot.refresh_on_login(user.id, profile)`, which clears the token and never raises. Login
behaviour is unchanged (your `test_moodle_login.py` passes unchanged). `configure_moodle.php` also
allows `mod_forum_get_forums_by_courses`, `mod_forum_get_forum_discussions`,
`core_calendar_get_calendar_events` and `mod_forum_add_discussion` in the `smartclass` service. Details in `docs/interfaces.md`.

**Status / reply:** open (for information)

---

## Note for Yew Sing — End class / +15 min moved to the lecturer Dashboard — 2026-11-22

On Shino's instruction, the live session screen (`AttendanceDetail.jsx`, your T38) no longer has End class / +15 min: they are on the lecturer Dashboard's session card (`home-session-end`, `home-session-end-confirm`, `home-session-extend`), calling the same `doCloseSession` / `doExtendSession`. The card also drops its Live session button once a class is open; the Attendance card on Home opens the live screen. Your `e2e-web/live-session.spec.js`, `e2e/live-session.yaml` and `e2e/flag-alert.yaml` now press the Home buttons with the same checks (details in progress-shino.md TEST-CHANGE lines). FR-220 behaviour is unchanged.

**Status / reply:** open (for information)

---

## Note for Yew Sing — one class slot = one session (M3 change) — 2026-11-23

On Shino's instruction (plan-shino.md S38a), M3 now treats one timetable slot as one class session:

- `session_schedule.start_now`: inside today's slot (from the early-open time until the scheduled end, or the session's `ends_at` if later), Start now on an ended session of that slot (`closed` / `needs_confirmation`; the `schedule` row first, else the newest `manual` row started in the slot) **reopens it** instead of adding a `manual` row: same id, `closed_at` cleared, records kept, `starts_at` kept (Late still counts from the class start), `ends_at` = the later of its current value and the scheduled end (or now + duration), audit `SESSION_REOPEN`. The Moodle sync state is cleared while it runs (`moodle_session_id` kept); the next close marks Absent again and queues the sync once, so Moodle gets the changed marks in the same Moodle session. Outside the slot, on another day, or for a class without a schedule nothing changes.
- `attendance_service.mark_present`: in an open session, the Absent a close wrote (no detection, no override, no flag, same test as `attendance_flags._absent_from_close`) becomes Present/Late on recognition and returns `was_new=True` (so the usual broadcasts fire). Overrides and flags are never changed. `recognition_service.recognise_frame` no longer counts such an Absent as "already recorded", and `attendance_flags.create_flag` lets that student flag (`confirm_flag` already accepted it).
- `start_now` checks again for an open session after locking the slot's rows, so two Start now calls at once can't open two sessions.
- Tests: new `tests/test_session_reopen.py`. Three of your tests needed a *second* session the same day (`test_char_sessions::test_closed_occurrence_can_be_reopened`, `test_char_attendance::test_occurrence_csv_export_with_date_range`, `test_attendance_statuses::test_occurrence_export_letters_and_rate`); on a Monday 07:45–10:00 they would now get the reopened one, so they pin Start now to 23:00 today. Expectations are unchanged (TEST-CHANGE lines in progress-shino.md).

**Status / reply:** open (for information)

---

## Note for Yew Sing — quiz read interface for Module 8 (FR-820–FR-824) — 2026-11-26

**FR-820–FR-824 can now use Module 6:** `app/services/quiz_read.py` (S47; `docs/interfaces.md` "Quiz read interface for Modules 7 and 8"). M8 is unchanged; the stub `kb/integrations.get_active_attempt` is yours to replace.

- FR-820: `await quiz_read.has_active_graded_attempt(db, student_id, course_id)` → bool. Your stub has no `db` parameter, but both its callers (`assistant.py`, `chat_tools.py`) only test it for None. It is false from the deadline on; game quizzes never count.
- FR-821–FR-823: `quiz_read.student_answers(db, student_id, course_id, audience="student")`: the student's answers with topic, source (file + page/slide), quiz type, the correct answer and the explanation. `audience="student"` leaves out what the lecturer hasn't released (FR-616, NFR-11), so anything a student will see must use it.
- FR-824: `quiz_read.course_answers(db, course_id)`: the whole class, for lecturers only.
- They check no permissions (NFR-04): check the caller first, as with `attendance_read`.

**Status / reply:** done (Yew Sing, 2026-12-17). T109 uses `has_active_graded_attempt` for the quiz lock (`kb/integrations.quiz_locked`; the `get_active_attempt` stub is gone), `student_answers(audience="student")` for weak topics and "explain my wrong answer", and `course_answers` for the lecturer's most-missed list, each after the enrolment / teaching check. Endpoints in `docs/interfaces.md`. A question for you: may T110 add a "Why was I wrong?" button to your `QuizResult.jsx` (it calls `POST /student/assistant/courses/{c}/quizzes/{q}/questions/{id}/explain`)?

---

## Note for Yew Sing — the Analytics Export sheet also offers analytics categories — 2026-12-11, updated 2026-12-13

FYI, no request. On Shino's instruction (plan-shino.md S66), the Analytics top bar's Export now opens one sheet (`components/AnalyticsExportSheet.jsx`) with two parts: your attendance report first, with the same "Export Attendance" title, summary, Android save-folder row and "Export CSV" button, calling the context's `exportCsv` exactly as `ExportModal` does (now with one line under the title: "The per-student, per-class attendance report"); and "Analytics", M7 categories with checkboxes (All, Students summary, Attendance, Participation, Quizzes, At risk). One ticked category downloads its CSV; two or more download one Excel file (`.xlsx`, new endpoint `analytics/export.xlsx`, `openpyxl` added to `backend/requirements.txt`). The per-tab "<Tab> CSV" buttons are gone. Your export code (`exportCsv`, `exportOccurrenceCsv`, `saveCsv`, `ExportModal`) is unchanged; the Excel file is saved by a new `services/saveXlsx.js`, which reuses the save folder your `saveCsv.js` remembers (its `csv_save_folder` key, read only). `e2e-web/export.spec.js` / `e2e/export.yaml` are unchanged.

**Status / reply:** open (for information)

---

## Note for Yew Sing — shared layout changes in both apps — 2026-12-14

FYI, no request. On Shino's instruction (plan-shino.md S20), some shared pieces changed, which also shows on your screens:
- `components/Topbar.jsx` (both apps): no empty space where the back button would be when a page has none, and no empty space on the right without a right-hand item; title 17 px like the Profile/Attendance headers. Props are unchanged.
- Lecturer browser layout: pages now fill the width beside the side navigation (`useStackOptions` no longer sets a 960 px centred column; `CONTENT_MAX_WIDTH` is gone from `hooks/useWideLayout.js`).
- Bottom tab bars (both apps) always show the label under the icon (`tabBarLabelPosition: 'below-icon'`).
- `LecturerAssistant.jsx`: the top bar has a subtitle ("Ask your course materials and prepare for class"); nothing else changed there.
- `scripts/e2e-mobile.sh` and the Playwright backend set `MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS=0` (M2's scheduled SPeCTRUM refresh stays off in E2E runs).

## Note for Yew Sing — notification calls added to three of your routes — 2026-12-14

FYI, no request. On Shino's instruction (plan-shino.md S10), the R1 events are now raised: one line each, right after your existing `write_log`/`announce` call, calls `app/services/notifications/hooks.py`, which sends the notification only after the request commits (nothing changes on a rollback, and a notification failure never fails the request):
- `routers/attendance_flags.py` `flag_not_recognised` → `attendance.flagged` to the class's lecturer;
- `routers/student_face.py` (the submission that goes to `pending_review`) → `face_enrolment.pending_review` to the lecturers who teach the student;
- `routers/face_verification.py` `approve` / `reject` → `face_enrolment.result` to the student.
Your logic, responses and tests are unchanged.

## Note for Yew Sing — the student app stays signed in after a reload — 2026-12-14

FYI, no request. On Shino's instruction, the student app now restores a stored session at start-up the same way your lecturer app does (`src/services/session.js` + a `restoring` spinner in `StudentContext`/`AppNavigator`, `getStudent()` now also returns `roleKey`). Before, a web reload or a phone restart always showed Login although the tokens were kept. Login/logout themselves are unchanged.

## Note for Yew Sing — 48 dp touch areas in shared components — 2026-12-15

FYI, no request. On Shino's instruction (NFR-44), tappable parts shared by both apps now have a touch area of at least 48 x 48 dp: the `Topbar` back button, `NotificationBell`, and the Home profile button and "+15 min" / "End class" buttons in the lecturer app. Props and behaviour are unchanged; your own screens were not resized. Also, the student quiz result opens a question's source with your `openCitation` and `AssistantPdf` screen, which is now registered in the Home and Quiz stacks too; neither was changed.

## Open issue already raised

- `GET /lecturer/analytics` (M7) lets any lecturer read any class's analytics (NFR-04, FR-714).
  Reply (Shino, 2026-11-21): the endpoint was removed in plan-shino.md S02; the rebuilt class
  views (S61) check `ensure_teaches_occurrence` (FR-714).

## Note for Yew Sing — requirement numbers of Modules 2 and 6 changed — 2026-12-15

FYI, no request. Removed requirements left gaps, so the numbers were closed up: FR-615 → 614, 616 → 615, 618 → 616, 619 → 617, 620 → 618 (the answers interface for your Module 8), 621 → 619, and NFR-44–61 → NFR-43–60. FR-204 is now a course's Moodle page in the app. FR-609 and your own FRs and NFRs are unchanged.

## Note for Yew Sing — merge of Modules 2, 5, 6 and 7 — 2026-12-15

After pulling `main`:

1. `cd backend && pip install -r requirements.txt` (new: `openpyxl`), then `alembic upgrade head`.
2. Run `npm install --legacy-peer-deps` in `mobile/student` and `mobile/lecturer`.
3. Run `backend/moodle/scripts/setup.sh` again, so the Moodle service allows the forum and calendar functions.
4. Optional: the `SMTP_*` settings for email (README step 3). Everything starts without them.

Two things in your AP2 files:
- `docs/diagrams/build_lucid.py` now places the 26 new tables on the ERD, and the import file is rebuilt. The PNG
  exports are still the old ones: export the ERD and architecture pages from Lucidchart again if you need current pictures.
- `test_docs_report.py` counts only your flows and specs (your report's 16 and 11 are unchanged); Shino's are listed in the test.

**Status / reply:** open (for information)

## Note for Yew Sing — all NFR numbers changed — 2026-12-17

On Shino's instruction, the NFRs are now numbered 01 to 49 in order, category by category (Security and privacy is NFR-01 to NFR-12). The wording is unchanged, except that NFR-48 (automated tests, old NFR-29) now covers the backend features of all modules; old NFR-59 (tests for Modules 2, 5, 6, 7) and NFR-60 (configurable values) are removed. NFR-01 to NFR-09 keep their numbers. The others, old → new:

| Category | Yours | Shino's |
|---|---|---|
| Security and privacy | 01–09 unchanged | 40–42 → 10–12 |
| Performance | 10–15 → 13–18 | 43–46 → 19–22 |
| Accuracy | 16–19 → 23–26 | 47–51 → 27–31 |
| Reliability | 20–24 → 32–36 | 52–56 → 37–41 |
| Usability and accessibility | 25–27 → 42–44 | 57–58 → 45–46 |
| Maintainability, portability and testability | 28–30 → 47–49 | 59–60 removed |

The docs, code comments, `.claude/plans/`, your AP2 report and your AP2 slides (`build_slides.js` and the `.pptx`) use the new numbers. **`PLAN.md` and `PROGRESS.md` still use the old ones**, because they are yours to edit; so does the AP2 report in Google Docs. `docs/archive/` has its own FYP1 numbering and is unchanged.

**Status / reply:** open

## Note for Shino — "Export PDF" button in your Analytics export sheet — 2026-12-30

FYI, no request. Attendance reports can now also be saved as PDF (FR-313). The class report is only reachable from your `components/AnalyticsExportSheet.jsx`, so its "Export Attendance" part has one more button, "Export PDF", under "Export CSV" (`testID="analytics-attendance-pdf"`). It calls the context's new `exportPdf`. Your Analytics part and `saveXlsx.js` are unchanged.

**Status / reply:** open (for information)

## Request — "Why was I wrong?" on your QuizResult screen (M6) — opened 2026-12-30

**Why:** a student looking at a released result is where they'd most want to know why an answer was wrong (FR-823).
The button already works on the Assistant's own "From your quizzes" screen (T110), but only for weak topics.

**Asked:** OK to add one button to `mobile/student/src/screens/QuizResult.jsx`, under a wrong question once its answers
are released? It calls `explainQuizAnswer(courseId, quizId, questionId)` in `services/api.js` and shows the explanation
with its sources in the same card. Nothing else on the screen changes. The result response has the course code but may
not have the course id, which the button needs: is adding `course_id` to it fine with you?

**What Yew Sing's side provides:** `POST /student/assistant/courses/{course_id}/quizzes/{quiz_id}/questions/{question_id}/explain`
(docs/interfaces.md): only the student's own released wrong answers, and refused (423) during a graded quiz.

**Status / reply:** done. Shino said OK (through Yew Sing, 2026-12-30); built the same day, with `course_id` added to
`StudentResultOut`.

## Note for Shino — End class / +15 min are back on the live session screen too — 2026-12-30

FYI, no request. Yew Sing wants a lecturer to be able to end the class from the class session page, so `AttendanceDetail.jsx` (M3) has End class and +15 min again (`session-end`, `session-end-confirm`, `session-keep`, `session-extend`). Your Dashboard card keeps its own buttons and is unchanged; both call the same `doCloseSession` / `doExtendSession`. `e2e-web/live-session.spec.js` and `e2e/live-session.yaml` now end the class from that page; ending it from Home is still covered by your `dashboard.spec.js`.

Also, "Why was I wrong?" on your `QuizResult.jsx` is now a small text link instead of a full-width button. The change is in the shared `WhyWrong.jsx`; your screen's file is unchanged.

**Status / reply:** open (for information)

## Note for Shino — one course title everywhere, and a failing quiz test — 2026-12-31

After pulling, run `alembic upgrade head` (one data-only migration) and restart `uvicorn` fully: a server still running the old code writes the long names back at the next sign-in.

1. FYI: course names no longer start with their code ("Software Testing", not "WIF3001 Software Testing"), so every API returns `course_name` that way. Yew Sing wants a course written the same way everywhere, code in blue then name in black, so your Dashboard, Home, Quizzes, QuizList and Insights screens now use the shared `src/components/CourseTitle.jsx`. Please use it for new screens. The coloured code chips on the two quiz lists are gone.
2. Request: `mobile/lecturer/e2e-web/quiz-authoring.spec.js`, "at phone width", fails since your PR 25. Your quiz page is fine; the test is faster than two animations:
   - Line 252 types the opening time while the "Draft with AI" window is still fading out (about 0.2 s). The window still holds the keyboard focus, so the box stays empty. Before typing, add `await expect(page.locator('[aria-modal="true"]')).toHaveCount(0)`.
   - Line 261 measures the calendar while it is still sliding up. Before `const pickerBox`, wait until it has settled: `await expect.poll(async () => { const b = await picker.boundingBox(); return b.y + b.height }).toBeLessThanOrEqual(560)`.

   With both lines it passed 3 of 3 on Yew Sing's laptop (tried in a copy; your file is unchanged).

**Status / reply:** open

## Note: two live quiz tests fail with the real AI — 2027-01-01

`tests/live/test_live_quiz_refine.py`: `test_only_the_material_refuses_a_topic_it_does_not_cover` and `test_a_request_about_the_settings_changes_no_question` expect a refusal (`HTTPException`), but the AI (DeepSeek) now makes a change instead. They fail 2 of 2 on `bad9b24` too, so no change of Yew Sing's caused it. Nothing was changed in Module 6. The normal tests, which replay recordings, still pass.

**Status / reply:** open

## Note for Shino: My classes on the lecturer Home — 2027-01-01

FYI, no request. Yew Sing wanted My classes on the lecturer Home to look like the student Home, so that part of your `mobile/lecturer/src/screens/Dashboard.jsx` changed: one card per course with its lecture and tutorial lines, using your `courseCards` from `services/dashboard.js` (not changed). Each line opens its class, as the old rows did, and keeps `testID="home-my-class"`, the Live badge and Post announcement. In `e2e/live-session.yaml` and `e2e/flag-alert.yaml` the row is now found by `"WIF3001 Lecture.*"`.

Two more changes in the same file:
1. The bug you reported: with no live class, Home no longer shows the "Latest class" and "Interaction" cards (`LatestOverview` is removed). The API still returns `attendance_overview`. An ended class is under the Attendance and Interaction tabs.
2. A bug found while testing: with two classes open at once, the top card could name one class while End class and +15 min acted on the other. The card now shows the running class, with its session's times.

`e2e-web/dashboard.spec.js` and `e2e-web/interaction.spec.js` are updated to match. Your other pages are unchanged.

**Status / reply:** open (for information)
