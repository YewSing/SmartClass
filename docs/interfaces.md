# Interfaces between the modules

This page lists the Python functions and endpoints one person's modules offer the other's, and the
API of Shino's modules (2, 5, 6, 7). It is plain English on purpose: the code is the source of truth, this page says what to
expect from it. Fields may be added; names are not changed without a note in
`docs/requests-for-shino.md`.

Contents:

- **Access checks** every caller uses first (NFR-04) — below.
- **Attendance read interface for Module 7 (FR-312)** — below.
- **Course knowledge base retrieval for Module 6 (FR-814, T88)** — below.
- **Notification hook for Module 2 (FR-406, T44)** and the live WebSocket channels — below.
- **Module 2** (notifications, dashboards, announcements), **Module 5** (interaction), **Module 6** (quizzes,
  live games) and **Module 7** (analytics) — after the notification hook.
- **What Module 8 can use from Module 6** (FR-820–FR-824) — at the end.

---

## Access checks (NFR-04)

**File:** `backend/app/core/deps.py`

| Helper | Use | Result |
|---|---|---|
| `get_current_user` | FastAPI dependency | the signed-in, active `User`; 401 otherwise |
| `require_role(*roles)` | `Depends(require_role("lecturer", "admin"))` | the `User`; 403 if their role is not listed |
| `ensure_teaches_occurrence(db, actor, occurrence_id)` | `await` it inside a handler | the caller's `Lecturer` row; 403 unless they are the class's assigned lecturer |

`ensure_teaches_occurrence` refuses admins too, so a handler that also lets admins in calls it only
when `actor.role == "lecturer"`. The interfaces below do no permission checks of their own.

---

## Attendance read interface for Module 7 (FR-312)

`app/services/attendance_read.py` gives M7 attendance records, attendance rates and
consecutive absences, so M7 does not have to count `AttendanceRecord` rows itself.

### How to call it

```python
from app.services.attendance_read import course_rates, consecutive_absences

@router.get("/lecturer/analytics/...")
async def handler(course_id: int, db: AsyncSession = Depends(get_db),
                  actor: User = Depends(require_role("lecturer"))):
    # check access first (NFR-04): ensure_teaches_occurrence / your own course check
    rates = await course_rates(db, course_id)
```

The functions take an `AsyncSession` and read only; they never commit.

### Rules

These are the same rules the student app and the lecturer reports use (FR-307):

- Only **closed** sessions count. Open, scheduled, cancelled and `needs_confirmation` sessions
  are left out.
- A student enrolled in a class with no record in one of its closed sessions is **absent**.
- **Late** counts as attended. **Excused** is left out of the rate.
- The rate is `(present + late) ÷ (closed − excused)` as a percentage with one decimal.
  When nothing counts (`closed − excused` is 0) the rate is `None`, not 0.
- Enrolment is per class (occurrence), so a tutorial session lists only that group's students.
  A course result joins all its classes (lecture and tutorials) together, the same way the
  student app groups a course.
- Dates are the MYT date of the class. Date ranges are inclusive.

### Functions

| Function | Arguments | Returns | Order |
|---|---|---|---|
| `course_records` | `db, course_id, from_date=None, to_date=None` | `list[AttendanceRow]` — every enrolled student in every closed session of the course | oldest session first, then matric no |
| `student_records` | `db, student_id, course_id=None, from_date=None, to_date=None` | `list[AttendanceRow]` — one student in every closed session of their classes | oldest first |
| `course_rates` | `db, course_id, from_date=None, to_date=None` | `list[AttendanceRate]` — one row per enrolled student | matric no |
| `student_rates` | `db, student_id, from_date=None, to_date=None` | `list[AttendanceRate]` — one row per course | course code |
| `consecutive_absences` | `db, course_id, min_current=0` | `list[AbsenceStreak]` — one row per enrolled student with `current >= min_current` | highest `current` first, then matric no |
| `absence_streak` | `statuses: list[str]` (oldest first) | `tuple[int, int]` — `(current, longest)` | pure helper, no DB |

A date range whose `from_date` is after `to_date` raises `ValueError`. Unknown course or
student ids return an empty list.

### Returned fields

`AttendanceRow` — one student's status in one closed session:

| Field | Meaning |
|---|---|
| `session_id` | attendance session id |
| `occurrence_id` | class (occurrence) id |
| `class_type` | `LECTURE` or `TUTORIAL` |
| `class_label` | the class's label, or `None` |
| `course_id`, `course_code` | the course |
| `student_id`, `matric_no`, `name` | the student (`students.id`, matric no, full name) |
| `date` | MYT date of the class |
| `starts_at` | session start time (`starts_at`, else `opened_at`) |
| `status` | `present`, `late`, `excused` or `absent` |
| `detected_at` | when the record was detected, or `None` |
| `overridden` | `True` when a lecturer changed the status |

`AttendanceRate` — one student's counts and rate for one course:

| Field | Meaning |
|---|---|
| `student_id`, `matric_no`, `name` | the student |
| `course_id`, `course_code`, `course_name` | the course |
| `present`, `late`, `excused`, `absent` | session counts |
| `closed_sessions` | all four counts added together |
| `counted_sessions` | `closed_sessions - excused` |
| `rate` | percentage 0–100 with one decimal, or `None` when nothing counts |

`AbsenceStreak` — consecutive absences of one student in one course:

| Field | Meaning |
|---|---|
| `student_id`, `matric_no`, `name` | the student |
| `course_id`, `course_code` | the course |
| `current` | absences in a row up to the latest closed session (0 if they last attended) |
| `longest` | longest run of absences so far |
| `last_attended` | date of the latest present/late session, or `None` if never |

### Statuses

The four statuses are `present | late | excused | absent` (`ATTENDANCE_STATUSES` in
`app/models/attendance.py`). `ATTENDED_STATUSES` is `("present", "late")`. The old
`unidentified` status no longer exists.

### No permission checks

The interface does not check who is asking. Callers must check the user may see the course
(NFR-04) before calling it, because it returns names and matric numbers.

### Stability

Fields may be added, but never renamed or removed without a note in
`docs/requests-for-shino.md`.

### Why switch

`app/routers/analytics.py` (M7) counts only `present` (around lines 75–76, 151–152 and 206) and
still treats the removed `unidentified` status as absent. Since T30, Late counts as attended
(FR-307), so in M7 Late students look absent and its rate disagrees with the student app's
`/student/me/attendance/courses`. Suggested fix: build the counts from `student_rates`,
`course_rates` or `course_records` instead of counting `AttendanceRecord` rows directly.
Yew Sing did not edit `analytics.py` because M7 belongs to Shino.
(2026-11-21: `analytics.py` was removed in plan-shino.md S02; the rebuilt M7 reads `attendance_read`.)

---

## Module 8 → Module 6 — course knowledge base retrieval (FR-814)

**File:** `backend/app/services/kb/retrieval_api.py`

```python
async def search(course_id: int, query: str, k: int = 8) -> list[Passage]
```

`search` returns the top-k passages for `query` within one course. Module 6 (AI quiz generation)
uses this to draft questions from a course's materials without parsing them itself.

Each `Passage` (from `app.services.kb.search`) carries its source so citations and quiz
question references can point at the material:

| Field | Meaning |
|---|---|
| `material_id`, `title` | the source file |
| `section_name` | the Moodle section (e.g. "Week 3") |
| `location_type` | `page`, `slide` or `section` |
| `location_start`, `location_end` | the page/slide/section number(s) |
| `heading`, `text` | the passage itself |
| `score`, `vector_similarity` | retrieval confidence (RRF score, cosine similarity) |

The search is hybrid (vector + keyword) and is scoped to `course_id`, so Module 6 gets
only the materials of the course it is generating for. The function owns its own
database session; the caller passes no session.

---

## Notification hook for Module 2 (FR-406, T44)

**File:** `backend/app/services/notify.py`

```python
async def emit(event: str, user_ids: Iterable[int], payload: dict) -> None
```

Yew Sing's modules raise a notification event here and Module 2 delivers it (push, in-app or
email). Since S10 it **stores an in-app notification** per recipient (`notifications`, see
"Module 2 notification events" below) and sends urgent and important ones by push and email. It **never raises**, so a
notification can never fail the request that raised it. `user_ids` are `users.id`, not
`students.id` or `lecturers.id`. The payload is never logged: it holds names and matric numbers
(NFR-02 / PDPA).

### Events currently raised

| Event | To | Payload fields |
|---|---|---|
| `attendance.recorded` | the student | `session_id`, `course_code`, `course_name`, `status` (`present` \| `late`), `detected_at`, `source` (`recognition` \| `student_flag`), `message` |
| `attendance.flagged` | the class's lecturer | `session_id`, `course_code`, `flag_id` |
| `face_enrolment.pending_review` | lecturers of the student's courses | `enrolment_id` |
| `face_enrolment.result` | the student | `enrolment_id`, `status` (`approved` \| `rejected`) |

The last three are raised through `app/services/notifications/hooks.py` (see below). Modules 2, 5, 6 and 7
raise the other events of the next table.

### Module 2 notification events (S10, Shino)

`emit` calls `app/services/notifications/store.py::deliver`, which opens its **own** DB session, so
call `emit` after your commit (an `after_commit` callback). The event registry is
`app/services/notifications/registry.py`:

- The **priority** comes from the event type only (FR-207); a `priority` in the payload is ignored.
- `title`, `message`, `link` in the payload override the defaults (FR-205). Otherwise they are
  filled from the payload fields below; a missing field falls back to fixed text (link: none).
- `link` must be an app-relative path (`/quizzes/7`); external URLs, `//`, `..`, schemes or odd
  characters are rejected and **nothing is stored** (logged as `UnsafeLink`).
- **De-duplication (FR-216):** same event + recipient + subject inside the event's window is
  dropped. Without the subject fields, identical title/message/link count as the same subject.
- Unknown events and unknown recipients are logged and skipped. Only the rendered title,
  message and link are stored, never the payload.

| Event | Priority | Payload fields used | Subject | Window |
|---|---|---|---|---|
| `attendance.recorded` | general | `session_id`, `course_code`, `status` | `session_id` | 24 h |
| `attendance.flagged` | important | `session_id`, `course_code`, `flag_id` | `flag_id` | 24 h |
| `face_enrolment.pending_review` | important | `enrolment_id` | `enrolment_id` | 24 h |
| `face_enrolment.result` | important | `enrolment_id`, `status` | `enrolment_id` + `status` | 24 h |
| `quiz.published` | important | `quiz_id`, `quiz_title`, `course_code` | `quiz_id` | 24 h |
| `quiz.deadline_reminder` | urgent | `quiz_id`, `quiz_title`, `course_code`, `remaining`, `reminder` (S81) | `quiz_id` + `reminder` | 3 d |
| `quiz.graded` | important | `quiz_id`, `quiz_title` | `quiz_id` | 24 h |
| `game.started` | urgent | `game_id`, `quiz_title`, `course_code` | `game_id` | 6 h |
| `poll.started` | general | `poll_id`, `attendance_session_id`, `course_code` | `poll_id` | 6 h |
| `quick_question.started` | general | `quick_question_id`, `attendance_session_id`, `course_code` | `quick_question_id` | 6 h |
| `confusion.spike` | urgent | `attendance_session_id`, `spike_id`, `course_code` | session + `spike_id` | 6 h |
| `at_risk.alert` | important | `alert_id` (the evaluation's first new alert), `course_id`, `course_code`, `message` (summary: how many students are newly at risk, up to three named with their rules); one per course per evaluation | `alert_id` | 30 d |
| `moodle.deadline_reminder` | important | `moodle_event_id`, `deadline_title`, `course_code`, `remaining`, `reminder` (S81), `link` (the course page, else `/home`) | event + `reminder` | 3 d |
| `moodle.announcement` | general | `announcement_id`, `item_title`, `course_code`, `course_id` (link `/courses/{course_id}`) | `announcement_id` | 30 d |
| `moodle.deadline_added` | general | `moodle_event_id`, `item_title`, `course_code`, `due`, `course_id` (link `/courses/{course_id}`) | `moodle_event_id` | 30 d |
| `announcement.posted` | important | `announcement_id`, `title`, `message` | `announcement_id` | 24 h |
| `announcement.failed` | important | `announcement_id`, `announcement_title`, `course_code` (to the author, link `/home`) | `announcement_id` | 30 d |
| `notification.test` | important | — (S19 test button; link `/notifications`) | fixed `test` | 1 min |

Raised from Module 3/4 code through `app/services/notifications/hooks.py` (one call each, sent after the
request commits): `attendance.flagged` when a student flags "I'm here but wasn't recognised" (to the class's
lecturer), `face_enrolment.pending_review` when a face enrolment needs review (to the lecturers who teach the
student), `face_enrolment.result` when a reviewer approves or rejects it (to the student; `status` `approved` |
`rejected`). An automatically approved enrolment sends nothing. A lecturer announcement posted to Moodle
(FR-217) is not notified again as `moodle.announcement` when the snapshot finds it.

Deadline reminders (S81, FR-215): `services/notifications/reminders.py`, a job every `REMINDER_INTERVAL_SECONDS`
(300; <= 0 off, the E2E backends set 0) with times `REMINDER_HOURS` ("24,1"). A published graded quiz closing
within a time reminds each active enrolled student without a submitted attempt (`quiz.deadline_reminder`); a
deadline in a student's SPeCTRUM snapshot within a time reminds that student (`moodle.deadline_reminder`). Each
item gets the reminder of the smallest time it is inside (`reminder` "1h", "24h"), once per user (subject).

### Notification feed API (S11, Shino)

Any signed-in active user (student, lecturer, admin); only the caller's own notifications. Someone
else's (or a missing) id → 404. Item: `{id, event, priority, title, message, link, read, read_at, created_at}`.

| Endpoint | Returns |
|---|---|
| `GET /notifications?limit=20&cursor=` | `{items, next_cursor, unread_count}`: newest first (`created_at`, then `id`); `limit` 1–100; pass `next_cursor` back for older items, `null` = last page; bad cursor → 422 |
| `GET /notifications/priority` | `{items, unread_count}`: unread urgent first, then important, newest first within each, at most 50 (FR-208) |
| `POST /notifications/{id}/read` | `{notification, unread_count}`; idempotent, keeps the first `read_at` |
| `POST /notifications/read-all` | `{marked, unread_count}` |
| `POST /notifications/test` | `{sent}` (S19): sends the caller a `notification.test` (important, link `/notifications`) that goes out like a real one (feed, live, push, email); `sent: false` when one was sent in the last minute |

**Apps (S19).** Both apps show a bell with `unread_count` on Home/Dashboard, a feed screen and a
preferences screen. They keep one `WS /notifications/ws` open while signed in and re-read the first
page on every `connected`. Links they open: student `/attendance/sessions/{id}`, `/profile/face`,
`/home`, `/courses/{id}`, `/interaction/{session_id}`, `/quizzes/{id}` (attempt, game or result, by its state),
`/quizzes/{id}/result`, `/announcements/{id}` (the feed, full text); lecturer `/attendance/sessions/{id}`, `/face-verification`, `/analytics/courses/{id}`,
`/interaction/{session_id}`, `/home`; both `/notifications` (the feed). In the feed, a link a role has no screen for opens nothing.
Links from outside (`services/appLinks.js`, the same file in both apps) wait until someone is signed in and the screens are
there, also when they start the closed app: a tapped push, `smartclass-student://<path>` / `smartclass-lecturer://<path>`, and
`?link=<path>` on the lecturer app in a browser. One without a link, or that can't be opened, shows the feed. The phone apps register the Expo push token after sign-in (`POST
/me/push-tokens`) and delete it on sign-out, in development/store builds with an EAS `projectId`
only (Expo Go on Android has no remote push since SDK 53; the browser never registers).

### Live notifications (S12, Shino)

`WS /notifications/ws?token=<access JWT>` — any active user, own notifications only (FR-213). A
missing, bad, expired or refresh token, a role that doesn't match the user, or an inactive user:
the socket is accepted and closed with **1008**. Messages (server → client; client text is ignored):

- `{type:"connected", unread_count}` — once, on connect.
- `{type:"notification", notification:<feed item>, unread_count}` — each new notification, sent to
  every open connection of the recipient only, after `notify.emit` has committed it.
- `{type:"unread_count", unread_count}` — after a read / read-all that changed something.
- `{type:"moodle"}` — the student's SPeCTRUM announcements or deadlines changed (new, edited or removed): re-read the
  dashboard. The app also re-reads it on `connected`.

Nothing is queued or replayed for closed connections: on (re)connect the client re-reads
`GET /notifications`. The hub lives in the API process (single uvicorn worker).

### Push tokens and Expo push (S13, Shino)

- `POST /me/push-tokens {token, platform}` — any signed-in active user (FR-212). `token` must be an
  Expo push token (`ExponentPushToken[...]` / `ExpoPushToken[...]`), `platform` `android` | `ios`,
  else 422. One row per device (`push_tokens.token` is unique): 201 when new, 200 when it
  already exists (refreshes `last_seen_at`; a token last used by another account moves to the caller).
  Returns `{token, platform, created_at, last_seen_at}`.
- `DELETE /me/push-tokens/{token}` (URL-encode the brackets) — on logout. 204; someone else's or an
  unknown token → 404.
- After `notify.emit` commits, **urgent and important** notifications are sent through the Expo Push
  API (`EXPO_PUSH_URL`) in a background task, in batches of ≤100, to the recipients' tokens whose
  platform is in `PUSH_PLATFORMS` (default `android`; FR-210: iOS gets in-app + email). General ones
  are pushed only to users who turned general push on (S15). Message: `title`, `body`, `data:{notification_id, event, priority, link}`.
  `DeviceNotRegistered` deletes the token; network/HTTP failures are logged and dropped (no retry).
  Config: `EXPO_ACCESS_TOKEN` (optional bearer), `EXPO_PUSH_TIMEOUT_SECONDS`, `PUSH_ENABLED`.

### Email for urgent/important (S14, Shino)

- After `notify.emit` commits, **urgent and important** notifications are emailed (FR-211) in a
  background task (`app/services/notifications/mailer.py`, stdlib `smtplib` in a thread) to the
  recipient's `users.email`; inactive users are skipped; general ones only to users who turned
  general email on (S15). Off while
  `SMTP_HOST` is empty. Subject `[SmartClass] <title>` (`[SmartClass] Urgent: <title>` for urgent;
  CR/LF stripped), body = message + a link when `EMAIL_LINK_BASE_URL` (this
  API's address as phones reach it) is set: `<base>/open/{student|lecturer}?to=<path>`.
- `GET /open/{student|lecturer}?to=` (public, shows nothing of the notification; 404 for a `to` that isn't an app path): a
  page that opens the path in the phone app. On a computer a lecturer's link goes on to `LECTURER_WEB_URL/?link=<path>`
  when that is set.
- Temporary failures (disconnect, timeout, 4xx) are retried at most `EMAIL_MAX_RETRIES` times per
  send (delay `EMAIL_RETRY_DELAY_SECONDS`, doubling); a 5xx recipient rejection drops only that
  message; a login/sender failure stops the send. Logs hold counts and exception names only.
- Config: `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_SECURITY` (`starttls` | `ssl` | `none`),
  `SMTP_USERNAME` (empty = no login), `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_TIMEOUT_SECONDS`.

### Preferences and retention (S15, Shino)

- `GET /me/notification-preferences` — any signed-in active user (FR-214). Returns
  `{push:{urgent,important,general}, email:{urgent,important,general}}`; `urgent`/`important` are
  always `true`; `general` defaults to `false` (FR-210/FR-211 send only urgent/important by default).
- `PUT /me/notification-preferences` — same shape, every key optional (omitted = unchanged), strict
  booleans, unknown keys → 422. `urgent`/`important` set to `false` → **422** (nothing saved). Turning
  `general` on makes general notifications go out on that channel too; off stops them.
  Stored in `notification_preferences` (one row per user, no row = defaults).
- Retention (FR-218): a daily job (`services/notifications/retention.py`, started in `main.py`)
  deletes notifications older than `NOTIFICATION_RETENTION_DAYS` (default 90), read or not.
  `NOTIFICATION_RETENTION_INTERVAL_SECONDS` (default 86400; ≤ 0 turns the job off); a retention of
  ≤ 0 days deletes nothing.

### Moodle announcements and deadlines snapshot (S16, Shino)

- **M1 hook (additive):** `moodle_auth.MoodleProfile.moodle_token` (repr-hidden) carries the user's
  own token out of `authenticate`; `POST /auth/moodle-login` calls
  `services/dashboard/moodle_snapshot.refresh_on_login(user_id, profile)` once after its commit, which
  clears the token from the profile. It never raises, so login never fails because of it (FR-203).
- With that token only (never the service token; no token → nothing fetched) it reads the news
  forums' discussions (`mod_forum_get_forums_by_courses`, `mod_forum_get_forum_discussions`) and
  course calendar events from now to `MOODLE_SNAPSHOT_DEADLINE_DAYS` ahead
  (`core_calendar_get_calendar_events`; these three are in the `smartclass` service allowlist in
  `backend/moodle/scripts/configure_moodle.php`; real SPeCTRUM needs the same).
- Saved all at once in `moodle_snapshot` (one row per user: `announcements`, `deadlines` JSON
  lists, `refreshed_at` naive MYT). Any error, Moodle warning, bad shape or timeout
  (`MOODLE_SNAPSHOT_TIMEOUT_SECONDS`, default 8) keeps the previous row. Course syncs never refresh it.
- Item: `{course_id (Moodle id), course_code, course_name, id, title (plain text), date (ISO with
  +08:00), link}`; deadlines also `type` (e.g. `assign`, may be null). An activity's deadline links to its own page
  (`/mod/assign/view.php?id=…`, `/mod/quiz/view.php?id=…`, found with `core_course_get_contents`), other events to the calendar. Announcements newest first,
  deadlines soonest first, each capped at `MOODLE_SNAPSHOT_MAX_ITEMS` (30). Links use
  `MOODLE_PUBLIC_URL` (empty = `MOODLE_URL`).
- Read: `await moodle_snapshot.get_snapshot(db, user_id)` → `{announcements, deadlines, refreshed_at}`
  or `None` (no successful refresh yet). The student dashboard (S18) shows the upcoming deadlines and
  the newest announcements (see "Dashboard reads").
- Notifications: for a student (not `profile.teaches`), each announcement or deadline that was not in
  the previous snapshot raises `moodle.announcement` / `moodle.deadline_added` (general), linked to
  the SmartClass course (Moodle id or code == shortname; no link if unmatched). The first snapshot
  only sets the baseline. A failure there is logged and never fails the login.
- Scheduled refresh: `snapshot_refresh_loop` (started in `main.py`) runs `refresh_all()` every
  `MOODLE_SNAPSHOT_REFRESH_INTERVAL_SECONDS` (60; ≤ 0 or no `MOODLE_TOKEN` = off; the E2E backends
  set 0), the first run one interval after start. One read with the **service token** for every
  active student's SmartClass courses (Moodle id or code == shortname); each student keeps only
  their courses, capped as above (30 discussions read per news forum). Discussions outside their
  display period and user events are left out; a group-only discussion or event is kept only if
  the student's previous (login) snapshot had it. Items of a course whose Moodle id isn't found
  this run are kept from the previous snapshot; students with no course in Moodle are skipped.
  An activity's deadline follows the activity on the course page (`core_course_get_contents`):
  hidden, in a hidden section or gone → dropped; under an access restriction (activity or
  section) → kept only if the student's login snapshot had it. Same notifications as at login.
  A Moodle failure saves nothing (30 s per call, whole run `MOODLE_SNAPSHOT_REFRESH_TIMEOUT_SECONDS`, 240).
- Live refresh: `snapshot_live_loop` runs `refresh_all(only)` every `MOODLE_SNAPSHOT_LIVE_INTERVAL_SECONDS` (10; ≤ 0 = off,
  also off when the scheduled refresh is) for the students with an open notification socket. Every refresh sends
  `{type:"moodle"}` to a student whose lists changed.

### A course's SPeCTRUM page (S20, Shino)

Student only, for a course they are enrolled in (any of its classes; 403 otherwise). Read with the
**service token** (`core_course_get_contents`; the Moodle id is `courses.moodle_course_id`, else the
course whose shortname is the course code, not stored). 404 when the course has no Moodle course,
502 when Moodle fails.

| Endpoint | Returns |
|---|---|
| `GET /student/me/courses/{course_id}/moodle` | `{course_id, course_code, course_name, moodle_url, sections: [{id, number, name, summary, modules: [{id, name, type, description, url, file: {name, mimetype, size} \| null}]}]}`: only visible sections and modules shown on the course page; summaries and descriptions as plain text; empty sections left out; URLs use `MOODLE_PUBLIC_URL` |
| `GET /student/me/courses/{course_id}/moodle/files/{module_id}` | the first file of a visible File resource, streamed (`inline`); 404 for anything else |

### Lecturer announcements (S17, Shino)

- `POST /lecturer/courses/{course_id}/announcements` (same body and reply as below): for a lecturer of any
  class of the course (403 otherwise, also for an unknown course); notifies every active student of the
  course's classes (the Moodle forum is the course's) and is stored on the lecturer's lecture (else first
  class) of the course. The lecturer Home uses this one, always with `post_to_moodle: true`. The student
  dashboard lists these announcements (30 days) at once, merged with the snapshot by Moodle discussion id
  (`id` is the discussion id once posted, else `sc<announcement id>`; `link` null until posted), `new`
  while the `announcement.posted` notification is unread.

- `POST /lecturer/classes/{occurrence_id}/announcements` `{title, message, post_to_moodle=false}` →
  201 `AnnouncementOut`. Teaching lecturer only (403 otherwise, also for an unknown class). Title one
  line, 1–200 chars; message 1–1000 chars, line breaks kept; extra fields → 422.
- Notifies the class's active enrolled students with `announcement.posted` (important), the
  lecturer's title/message in full, link `/announcements/{id}`; audit `ANNOUNCEMENT_SEND`.
- `post_to_moodle`: queued in `announcements` (`moodle_status` `not_requested | pending | posted |
  failed`). One try in the background after commit, then `announcement_moodle_loop` retries after
  `ANNOUNCEMENT_MOODLE_RETRY_BASE_SECONDS` (30) doubling up to `..._RETRY_MAX_SECONDS` (1800), at most
  `ANNOUNCEMENT_MOODLE_MAX_ATTEMPTS` (5) tries, then `failed`. Without `MOODLE_TOKEN` or with
  `ANNOUNCEMENT_MOODLE_INTERVAL_SECONDS <= 0` the first failure is final. The final failure sends
  the author `announcement.failed`.
- Posted with the **service token** (`mod_forum_add_discussion` to the course's news forum, added to
  the `smartclass` allowlist in `configure_moodle.php`; real SPeCTRUM needs it too), so Moodle shows
  the service account as author; the message names the lecturer and ends with the marker
  `(SmartClass announcement #<id>)`, which a retry looks for first so a lost reply isn't posted twice.
- `GET /lecturer/classes/{occurrence_id}/announcements` → newest first: `{id, occurrence_id,
  course_code, title, message, author_name, recipient_count, created_at, moodle: {status, attempts,
  last_attempt_at, next_try_at, error, discussion_id, link, posted_at}}`.

### Dashboard reads (S18, Shino)

- `GET /student/me/dashboard` (student only) → `{date, today_classes[], attendance_rates[], moodle,
  priority_notifications[], unread_count, live_activity}`.
  - `today_classes`: the student's classes with a weekly slot today or a session dated today (MYT),
    earliest first: `{occurrence_id, course_id, course_code, course_name, class_type, class_label, room,
    start_time, end_time ("HH:MM", the session's times, else the slot), session_id, session_status
    (open | closed | needs_confirmation | null), attendance_status}`. `attendance_status` is
    `present | late | excused | absent`, `not_recorded` while the session is open and the student
    wasn't seen yet, or `null` (no session yet, or `needs_confirmation`). Several sessions on one day:
    the open one, else the latest.
  - `attendance_rates`: `attendance_read.student_rates` per course `{course_id, course_code,
    course_name, present, late, excused, absent, closed_sessions, rate}` (rate `null` when nothing counts).
  - `moodle`: from the S16 snapshot `{announcements, deadlines, refreshed_at}`: the newest
    `DASHBOARD_ANNOUNCEMENTS` (3) announcements of any course and the soonest `DASHBOARD_DEADLINES` (5)
    deadlines not yet past. Each item also has `new` (its `moodle.announcement` / `moodle.deadline_added`
    notification is still unread) and `notification_id` (that notification, to mark read; null when not
    new). Empty lists and `refreshed_at: null` before the first successful refresh.
- `GET /lecturer/dashboard` (lecturer only) → `{date, today_classes[], attendance_overview,
  priority_notifications[], unread_count, participation, quizzes, at_risk_alerts}`.
  - `today_classes`: as above for the classes the lecturer is assigned to, without `attendance_status`.
  - `attendance_overview`: the newest **open** session of the lecturer's classes, else the newest
    **closed** one, else `null`: `{session_id, occurrence_id, course_id, course_code, course_name,
    class_type, class_label, session_status, date, starts_at, enrolled, present, late, excused, absent,
    not_recorded, rate}`. Open: counts from M3's `session_service.get_session_counts` (`absent` = marked
    absent, `not_recorded` = not seen yet, `rate` null). Closed: counts from `attendance_read.course_records`
    for that session (`not_recorded` 0, rate as FR-307).
- Both: `priority_notifications` = unread urgent and important notifications of the last
  `DASHBOARD_ATTENTION_DAYS` (7), newest first (urgent first at the same time); older unread ones stay
  in the feed only. `unread_count` = all unread, general included.
- Student `live_activity`: for today's classes whose interaction is open, the newest open poll and
  open quick question: `[{session_id, course_code, poll: {id, question, voted} | null, quick_question:
  {id, prompt, answered} | null}]` (`voted`/`answered` for the caller), or `null` when there is none.
- Lecturer (S80), from `services/dashboard/lecturer_extras.py`, the lecturer's own courses only:
  `participation` = the overview session's totals `{session_id, course_code, expected, participants, questions,
  poll_answers, quick_answers, reactions, confusion}` (null without an overview session); `quizzes` =
  `{running: [{quiz_id, title, course_code, type, state (open | live), closes_at, submitted, expected}],
  recent: [{quiz_id, title, course_code, closed_at, takers, average}]}` (graded quizzes open now and games being
  played; graded quizzes closed in the last 14 days, newest 3, average of fully marked attempts or null);
  `at_risk_alerts` = `{students, courses: [{course_id, course_code, students}], newest: [{alert_id, course_id,
  course_code, student_name, rule, rule_label, raised_at}]}` (open alerts; newest 3).

### Live channels (until M2)

The apps can also listen on WebSockets directly. Each message is JSON with an `event` field.

- Lecturers: `/ws/sessions/{id}?token=<access JWT>` — one session's live feed. Only the lecturer who
  teaches the class may connect. Events: `session_state` (sent once on connect: counts and the
  class list), `attendance_update`, `attendance_alert` (low attendance), `attendance_override`,
  `attendance_flagged`, `attendance_flag_resolved`, `moodle_sync`, `session_closed`.
- Students: `/ws/me?token=<access JWT>` — the student's own events (`connected`,
  `attendance_recorded`, `attendance_flag_resolved`). Only an active student may connect; anyone
  else is closed with code 1008.

## Module 5 — Classroom interaction session (S30, Shino)

Keyed to M3's class session (`attendance_session_id`); M5 never opens, extends or closes it and no
M3 code calls M5. Table `interaction_sessions` (one row per class session: `status` open|closed,
`closed_reason` lecturer|class_ended, opened/closed times).

- **Effective state:** open only while the class session is `open` and the lecturer hasn't closed
  it early. A running class with no row counts as open (default on). `scheduled` → closed
  `not_started`; `closed`/`needs_confirmation`/`cancelled` → closed `class_ended` at once.
- `GET /interaction/{attendance_session_id}` (lecturer or student) → `{attendance_session_id,
  occurrence_id, course_code, course_name, class_status, status, closed_reason, opened_at,
  closed_at, role}`. Joining a running class creates its row.
- `POST /lecturer/interaction/{id}/close` (early close, class keeps running; idempotent; audited
  `INTERACTION_CLOSED`) and `POST /lecturer/interaction/{id}/open` (reopen; 409 once the class isn't
  open; audited `INTERACTION_OPENED`). Same response.
- **Access:** the lecturer assigned to the class (or, for a session without a class, the lecturer
  who ran it) and active students enrolled in it; anyone else and unknown ids → 403.
- **Writes (S31–S33):** call `app.services.interaction.sessions.require_open(db, id)` first. It
  share-locks the class session row and the interaction row for the transaction (M3's close and the
  lecturer's close wait for the write) and raises 409 `Interaction is closed`.
- **Sweep:** `interaction_sweep_loop` (main.py) every `INTERACTION_SWEEP_SECONDS` (default 10; ≤ 0
  off) marks rows of ended classes `closed/class_ended`; `sessions.on_closed` listeners
  (`async (attendance_session_id)`) run after the commit of a sweep or a lecturer close (S35 sends
  the websocket `closed` event from there).
- **Class reopened in its slot (S38a):** M3's Start now inside today's slot reopens the ended class
  session (same `attendance_session_id`, audit `SESSION_REOPEN`; see `session_schedule` R7). Its
  interaction is open again with all its questions/polls/etc.: a row closed `class_ended` goes back
  to `open` on the next join or write (and counts as open meanwhile); a row the lecturer closed
  early (`lecturer`) stays closed until the lecturer opens it. Sockets closed at the class end don't
  come back by themselves; clients reconnect.

### Live questions (S31, FR-503–FR-506)

Tables `interaction_questions` (session, asker `student_id`, text ≤ 500, anonymous, answered_at, pinned,
hidden, created_at) and `question_votes` (one per question and student). The asker is stored
even when anonymous (class totals, FR-713) but never leaves the service for an anonymous question.

- `GET /interaction/{id}/questions` (lecturer or student) → `{attendance_session_id, status,
  questions: [QuestionOut]}`, pinned first, then most upvotes, then oldest. Students never get
  hidden questions; the lecturer gets them with `hidden: true`. Works after the class too.
- `QuestionOut`: `{id, attendance_session_id, text, anonymous, author_name, mine, upvotes,
  upvoted_by_me, answered, answered_at, pinned, hidden, created_at}`. No student/user id ever;
  `author_name` is null for anonymous questions; `mine` is true only for the asker.
- `POST /interaction/{id}/questions {text, anonymous}` (students only, 201). `POST
  /interaction/{id}/questions/{qid}/upvote` (students; a repeat is a no-op; own question 409;
  hidden or other session 404).
- `PATCH /lecturer/interaction/{id}/questions/{qid} {answered?, pinned?, hidden?}`. Hide/unhide
  audited `INTERACTION_QUESTION_HIDDEN|UNHIDDEN` (target `m5_question`, values `{hidden}` only).
- Every write calls `require_open` (409 when the interaction is closed).

### Live polls (S32, FR-507–FR-509)

Tables `polls` (session, question ≤ 300, multiple, status draft|open|closed, show_results,
created_by, created/started/closed times), `poll_options` (2–6 per poll, text ≤ 120, position)
and `poll_votes` (one row per chosen option; a student's vote is replaced as a whole).

- `GET /interaction/{id}/polls` (lecturer or student) → `{attendance_session_id, status, polls:
  [PollOut]}`, newest first. Students never get drafts. Works after the class too.
- `PollOut`: `{id, attendance_session_id, question, multiple, status, show_results, options: [{id,
  text, votes}], total_voters, my_option_ids, created_at, started_at, closed_at}`. `votes` and
  `total_voters` are always set for the lecturer and are `null` for students unless `show_results`
  is on. `my_option_ids` is the caller's own vote ([] for the lecturer). No response says who voted.
  `status` reads `closed` for an open poll while the interaction is closed.
- Lecturer: `POST /lecturer/interaction/{id}/polls {question, options[2..6], multiple?,
  show_results?}` (201, draft; distinct options); `POST .../polls/{pid}/start` (draft only, else
  409; sends `poll.started` to the active enrolled students after commit); `POST
  .../polls/{pid}/close` (idempotent; a draft → 409); `PATCH .../polls/{pid} {show_results}`.
- Student: `POST /interaction/{id}/polls/{pid}/vote {option_ids}` replaces their vote while the poll
  is open (single choice: exactly one; duplicates or another poll's option → 422; draft → 404;
  closed poll → 409).
- Every write calls `require_open` (409 when the interaction is closed). Votes are logged in
  `events` (S34); the websocket for live results is S35.

### Quick questions, reactions and confusion (S33, FR-510–FR-515)

Tables `quick_questions` (session, prompt ≤ 300, max_chars 1–500, status open|closed,
created_by, created/closed times), `quick_answers` (one per student per quick question, text ≤
max_chars, replaced while open), `reactions` (session, student, kind, created_at, ended_at),
`confusion_presses` (session, student, optional topic ≤ 60, created_at, ended_at) and `confusion_spikes`
(session, started_at, last_at, peak_students, class_size). Student ids are stored for M7 (S34) but
never returned.

- Asking a quick question closes any quick question still open in the class, and starting a poll closes any
  poll still open (students see only the newest of each).
- Quick questions: `GET /interaction/{id}/quick-questions` → `{attendance_session_id, status,
  quick_questions: [{id, attendance_session_id, prompt, max_chars, status, answer_count, answers:
  [{id, text, student_name, matric_no, created_at}], my_answer, created_at, closed_at}]}`, newest first. The lecturer gets
  every answer with the student's name (both null for answers sent before `quick_answers.named`, migration
  `c3d4e5f6a7b9`, when students were told it had no name); students get `answers`/`answer_count` = null and only their own
  `my_answer`. Lecturer: `POST /lecturer/interaction/{id}/quick-questions {prompt, max_chars?}`
  (201, open at once; default `INTERACTION_QUICK_ANSWER_DEFAULT_CHARS` = 140), `POST
  .../quick-questions/{qid}/close` (idempotent). Student: `POST
  /interaction/{id}/quick-questions/{qid}/answer {text}` (over max_chars → 422, closed → 409).
- Reactions: student `POST /interaction/{id}/reactions {kind: thumbs_up|clear|too_fast|too_slow}`
  turns it on → 201 `{kind, created_at}`; `DELETE` takes it back (204, also when nothing is on). One on
  per student: another kind replaces it. Lecturer `GET /lecturer/interaction/{id}/reactions` →
  `{attendance_session_id, status, active: {kind: n}, active_total, counts: {kind: n}, total}`
  (`active` = on right now, 0 once the class isn't running; `counts`/`total` = sent this class);
  `DELETE` lowers everyone's (204).
- Confusion: student `POST /interaction/{id}/confusion {topic?}` turns it on → 201 `{topic,
  created_at}`; `DELETE` takes it back (204). Lecturer `GET /lecturer/interaction/{id}/confusion` →
  `{attendance_session_id, status, active, total, recent, recent_students, class_size, window_seconds, spike_active, spikes, timeline:
  [{start, count}], topics: [{topic, count}]}` (aggregates only, FR-515). `count` = different students. A timeline
  bar starts at a press and takes every press of the next `INTERACTION_CONFUSION_BUCKET_SECONDS` (120); `start` is
  the minute of that first press. Topics that differ only in case, spaces, punctuation or a plural are one; other
  words for the same thing are matched by the AI after the press commits (`services/interaction/topics.py`, topic
  texts only, saved in `confusion_presses.topic_group`, migration `d4e5f6a7b9c0`), then `changed: confusion` is sent.
  `topic` is the wording used most. Off with `INTERACTION_TOPIC_AI=false`; without the AI only the first rule applies.
- On/off (S38g, migration `c9d0e1f2a3b5`): a row is on while `ended_at` is null (unique per session and
  student). Turning on is never refused (no 429): within `INTERACTION_REACTION_COOLDOWN_SECONDS` (5) /
  `INTERACTION_CONFUSION_COOLDOWN_SECONDS` (120) of the last start it continues that row, so it is one
  signal and one `events` row; later it is a new one. Everything goes down when the class ends (the
  sweep sets `ended_at`), not on a pause. Student `GET /interaction/{id}/my-signals` →
  `{attendance_session_id, reaction, confused, topic}` (own only).
- Spike (FR-514): after each press, if the distinct students whose press is still on and was made in the last
  `INTERACTION_CONFUSION_WINDOW_SECONDS` (120) reach `ceil(INTERACTION_CONFUSION_SPIKE_SHARE` (0.25)
  `× active enrolled students)`, a spike starts and `confusion.spike` (urgent, subject
  `spike:{session}:{spike_id}`) goes to the class session's lecturer after commit. Presses at/above
  the threshold within a window of the spike's `last_at` extend it (no new notification); a new spike
  needs a whole window without one. Presses are serialised per class session.
- Every write calls `require_open` (409 when the interaction is closed); the GETs work after class.

### Interaction event log and M7 read interface (S34, FR-513, FR-517, FR-713)

Table `events` (session, `student_id`, `type`, `ref_id`, `anonymous`, `created_at`): one row per
student action, written in the same transaction as the action (`app.services.interaction.events.record`).
Types: `question_asked` (ref = question, `anonymous` copied), `question_upvoted` (ref = question; a
repeat upvote adds nothing), `poll_voted` (ref = poll; every change of vote), `quick_answered` (ref =
quick question; every replacement), `reaction`, `confusion`. Rejected actions (403/409/422/429) leave
no row. The migration backfilled rows from the S31–S33 tables.

M7 reads it only through `app/services/interaction_read.py` (read only, no permission checks: the
caller checks NFR-04 first; frozen dataclasses, fields only ever added). Nothing is graded.

| Function | Arguments | Returns |
|---|---|---|
| `course_student_counts` | `db, course_id, from_date=None, to_date=None` | `list[StudentInteractionCounts]`, one per student enrolled in any class of the course (zeros kept), by matric no |
| `student_counts` | `db, student_id, course_id=None, from_date=None, to_date=None` | one per course the student is enrolled in, by course code |
| `session_student_counts` | `db, attendance_session_id` | one per student enrolled in that session's class |
| `course_session_totals` | `db, course_id, from_date=None, to_date=None` | `list[SessionInteractionTotals]`, every session of the course, oldest first |
| `session_totals` | `db, attendance_session_id` | `SessionInteractionTotals` or `None` |

- `StudentInteractionCounts`: `student_id, matric_no, name, course_id, course_code, sessions_active,
  polls_answered` (distinct polls), `questions` (named only), `upvotes, quick_answers` (distinct quick
  questions), `reactions, confusion`. **Anonymous questions are never in a per-student figure** and
  don't make a student `sessions_active` (FR-713).
- `SessionInteractionTotals`: `session_id, occurrence_id, course_id, course_code, date, polls_run`
  (non-draft polls), `poll_answers` (distinct poll × student), `questions` (anonymous included),
  `anonymous_questions, upvotes, quick_answers` (distinct), `reactions, confusion, participants`
  (distinct students, anonymous askers included). No identity fields.
- Dates are the MYT class date (`class_date`, else opened/starts date), inclusive; `from_date >
  to_date` raises `ValueError`. Sessions of any status count. Unknown ids → `[]` / `None`.
- FR-702 "participation frequency" is for M7 to combine (e.g. polls_answered + questions + reactions).

### Interaction websocket (S35, FR-516)

`WS /interaction/{attendance_session_id}/ws?token=<access JWT>` for the teaching lecturer and
enrolled active students (same access as `GET /interaction/{id}`). The server accepts, then closes
with 1008 for a bad/expired/refresh token, another role (admin), an inactive user, no access or an
unknown id. Client text is ignored. Hub: `app/services/interaction/live.py` (one API worker).

- `{"type":"connected", ...}` once: the `GET /interaction/{id}` body (`status`, `closed_reason`,
  `class_status`, `role`, ...). If the class isn't running (`class_status != "open"`) it is
  followed by `closed` and the socket is closed (1000).
- `{"type":"changed","topic":T}` after the commit of a change; the client re-reads that topic with
  the REST GETs (which shape data per role). Messages carry **no ids, names, text or counts**, so
  students never learn identities, hidden questions, drafts or others' answers. One message per
  topic per transaction. Rejected writes (403/404/409/422/429) and no-op repeats send nothing.

  | Topic and change | Lecturer | Students |
  |---|---|---|
  | `questions`: ask, new upvote, moderate | yes | yes |
  | `polls`: create (draft), show_results on a draft | yes | no |
  | `polls`: start, close, show_results change | yes | yes |
  | `polls`: vote | yes | only while `show_results` is on |
  | `quick_questions`: ask, close | yes | yes |
  | `quick_questions`: answer | yes | no |
  | `reactions`, `confusion`: on, taken back | yes | no |
  | `signals`: the lecturer cleared reactions or confusion (beside their topic) | yes | yes |
- `{"type":"opened"}` after the lecturer reopens; `{"type":"closed","reason":"lecturer"|"class_ended"}`
  after an early close (the socket stays open) or the class ending (sent by the sweep within
  `INTERACTION_SWEEP_SECONDS`, then the server closes the socket with 1000).
  A class that ends after the lecturer's early close also gets `closed/class_ended` + 1000 (each
  sweep checks the connected class sessions).
- Nothing is replayed: on (re)connect the client re-reads every list after `connected`. The socket
  is registered just before `connected` is sent, so a `changed` can arrive first; treat it like any
  other (the re-read after `connected` covers it).
- Reopen in the slot (S38e, client side only): the server never re-opens a closed socket, so after
  `closed/class_ended` (or a `connected` with `class_status != "open"`) the apps' live client
  (`connectInteractionLive({ checkStatus, onReopen, watchMs = 5000 })`) re-reads `GET /interaction/{id}`
  every 5 s and opens a new socket once `class_status == "open"` again (S38a reopen: same id). No new
  endpoint. E2E data: `python scripts/e2e_interaction.py reopen --session <id>` reopens through M3's
  own Start now with the slot lookup pointed at a window around now.
- Python: `live.changed(db, attendance_session_id, topic, students=True)` queues a message for after
  the commit (reactions/confusion always lecturer-only); `sessions.open_interaction` now returns
  `True` when it reopened.

### After class: summary, CSV (S36, FR-518, FR-519)

Read only (`app/services/interaction/summary.py`); no schema change. Both lecturer routes need the
teaching lecturer (403 otherwise, unknown id 403) and work while the class runs too.

- `GET /lecturer/interaction/{id}/summary` → `{attendance_session_id, course_code, course_name,
  class_date, class_type, class_label, room, started_at, ended_at, class_status, status,
  enrolled_students, participants, identified_participants: [{matric_no, name, polls_answered,
  questions, quick_answers, reactions, upvotes}], question_counts: {asked, answered, anonymous, hidden, upvotes},
  questions: [QuestionOut] (lecturer view: anonymous → author_name null, hidden flagged), polls:
  [PollOut] (drafts left out, counts always set), quick_questions: [{id, prompt, status,
  answer_count, answers: [{id, text, created_at}], created_at}], reactions: {kind: n},
  reactions_total (taps), reactions_active, reaction_people: {kind: students}, reactors (students),
  reaction_timeline: [{start, counts}] (5 min; students who had it on then), confusion: {active, people,
  total, spikes, timeline: [{start, count}], topics: [{topic, count}]}}`.
  Student names in `identified_participants` reflect attributable, non-anonymous actions. Anonymous-only
  questions and confusion remain aggregate; anonymous question authors are never attached to their question.
- `GET /lecturer/interaction/{id}/summary.csv` → `text/csv` attachment
  `interaction_<course>_<yyyymmdd>_<id>.csv`, columns `Section, Time, Text, Author, Status, Count`.
  Sections: `Class`, `Questions asked|answered`, `Anonymous questions`, `Question` (Author is the
  name or `Anonymous`; Status `answered|unanswered[, pinned][, hidden]`; Count = upvotes), `Poll` +
  `Poll option`, `Quick question` + `Quick answer` (Author is the student), `Reaction` (students per kind), `Reaction timeline`,
  `Confused students`, `Confusion presses|spikes`,
  `Confusion` (timeline bucket), `Confusion topic`. Text cells starting with `= + - @`, tab or CR get
  a leading `'`.
- `GET /lecturer/interaction/{id}/summary.xlsx` → a workbook (`app/services/workbook.py`): `Summary`, then
  only the sheets that have data: `Students`, `Questions`, `Polls` (one row per choice), `Quick questions` (one row per
  answer, with the student), `Reactions`, `Timeline`, `Confusing topics`. Poll choices remain unattributed; anonymous
  questions and confusion remain aggregate.

### Lecturer Interaction tab: sessions with interaction data (S38d)

Read only (`app/services/interaction/history.py`); no schema change.

- `GET /lecturer/interaction/sessions?limit=20&offset=0[&course_id=][&from=&to=]` (lecturers; students 403) → `{sessions:
  [{attendance_session_id, occurrence_id, course_code, course_name, class_type, class_label,
  class_date, starts_at, ends_at, class_status, status, counts: {questions, polls, quick_questions,
  reactions, confusion}}], total, next_offset}` (`reactions`/`confusion` = different students, S38g). Only class sessions the caller teaches (the class's
  assigned lecturer; for a session with no timetable class, the lecturer who ran it) with at least one
  question, poll that ran (drafts don't count), quick question, reaction or confusion press. Newest
  first by `opened_at` (else `starts_at`), then id. `starts_at` = opened, else scheduled start;
  `ends_at` = closed, else the scheduled/extended end. `status` is the effective interaction state.
  `limit` 1–100; pass `next_offset` as `offset` for the next page (null at the end). Counts only, no
  student identity. Live sessions sort first when they are inside the selected date range; the rest are newest first.
  `course_id` keeps one course's classes; `from`/`to` (YYYY-MM-DD, both included) filter
  by class date (`class_date`, else the day it opened); `from` after `to` → 422.

### Lecturer app screens for interaction (S37)

No API change. Lecturer app (HomeStack): `LiveInteraction {sessionId}` (attendance session id) and
`InteractionSummary {sessionId}`. Opened from the Dashboard's open-session card (`home-interaction`)
and, after class, from the latest-class card (`dash-overview-summary`). The client re-reads a topic's
REST GET on each `changed` message and everything on `connected`; it stops reconnecting once the class
has ended. Notification links `/interaction/{id}` (`poll.started`, `confusion.spike`) still open
nothing in the app (S80). E2E data: `backend/scripts/e2e_interaction.py setup|teardown`.
S38b: `LiveInteraction` is one page of section cards (`ix-status`, `ix-questions`, `ix-quick-section`,
`ix-poll-section`) with no tabs; the newest 3 open questions, the latest quick question and the latest
poll sit on the page; full lists open in sheets (`ix-questions-sheet`, `ix-quick-sheet`,
`ix-polls-sheet`, `ix-confusion-sheet`) and compose forms are pop-ups (`ix-quick-form`, `ix-poll-form`).
S38c (student app, no API change): `LiveClass` is one page of cards in this order: status banner
(`live-status`, or `live-ended` once the class ended), the latest quick question (`live-quick`), the
latest poll (`live-poll`), React (`live-signals`), Ask (`live-ask`), Questions (`live-questions`: newest
3, "See all" `live-questions-all` opens `live-questions-sheet`). "Latest" = the newest open item, else
the newest; earlier polls and quick questions aren't listed. React and Ask are hidden after the class ends.
S38f (look only, no API change): the student's `live-quick` and `live-poll` cards appear only once the
lecturer has published one (`live-quick-section`/`live-poll-section` and their empty texts are gone).
After voting, the options become result rows (`live-poll-result-N` in `live-poll-results`; counts only
while `show_results`) with "Change vote" (`live-poll-change`) while the poll is open.
S38d: an "Interaction" tab (`sidenav-Interaction` / bottom tab) with `InteractionSessions` (one card per
course `ix-history-card-<code>`, opened with `ix-history-toggle-<code>`, count `ix-history-count`; rows
`ix-history-row`, five first, then `ix-history-more-<code>` shows all) → `InteractionSummary {sessionId}` (also in HomeStack,
same screen). The summary shows one category at a time through pills `ix-pill-questions|polls|quick|
reactions|confusion` (Questions first); CSV and Excel report actions stay above the summary sections.

---

## Module 6 — Quizzes (S40, Shino)

Tables `quizzes`, `quiz_questions`, `attempts`, `answers` (`app/models/quiz.py`). Service
`app/services/quiz_store.py`; AI code goes in `app/services/quiz/` (S41).

- **Access:** lecturers assigned to any class of the quiz's course; everyone else and unknown ids → 403.
- `GET /lecturer/quizzes?course_id=` → `{quizzes: [QuizOut]}` newest first. `POST /lecturer/quizzes
  {course_id, title, type, ...settings}` (201). `GET | PATCH | DELETE /lecturer/quizzes/{id}`. POST, GET
  one and PATCH return `QuizDetailOut` = `QuizOut` + `questions` (with answers: lecturers only, NFR-11).
- `QuizOut`: `{id, course_id, course_code, course_name, title, type, status, timer_mode, timer_seconds,
  opens_at, closes_at, shuffle, release, release_marks, release_answers, speed_bonus, question_count,
  approved_count, published_at, closed_at, created_at, updated_at}`. `closed_at`: when it closed, by hand or by its closing time. `type` game|graded; `status` draft|published|closed.
- **Settings:** title ≤ 200; `timer_mode` question (5–600 s) | quiz (60–14400 s), defaults
  `QUIZ_DEFAULT_QUESTION_SECONDS` / `QUIZ_DEFAULT_QUIZ_SECONDS`; a game is always `question`, and a
  whole-quiz time sent with it is replaced by the per-question time it had (or the default);
  `closes_at` after `opens_at`, both naive Malaysia time (an offset is converted; null = not set);
  `release` manual|on_close = when the results come out, `release_marks`/`release_answers` = which parts
  (on_close needs at least one); `speed_bonus` is for games. PATCH changes only the given fields; null
  clears only the two times.
- PATCH and DELETE work on a draft without attempts only (409). Delete removes its questions, audited
  `QUIZ_DELETE` (target `m6_quiz`). They lock the quiz row; publishing (S43) and starting an attempt
  (S44) lock it too.
- **Question** (`QuestionIn`, `app/schemas/quiz.py`): `{type mcq|short, text ≤ 1000, options (mcq: 2–6
  different, ≤ 300), answer (mcq: option index), suggested_answer (short), topic, origin
  from_material|extended, source_file, source_type page|slide|section, source_page, explanation}`;
  `from_material` needs the three source fields. `QuestionOut` adds `id, position (0-based), approved`.
- One attempt per student and quiz, one answer per attempt and question (unique constraints).

### AI draft (S41, FR-601–FR-603)

`app/services/quiz/` (`draft.py`, `checks.py`, `prompts.py`). `POST /lecturer/quizzes/draft {course_id,
prompt ≤ 2000, material_ids? (1–50)}` → 201 `QuizDetailOut`: a saved draft whose questions are all
unapproved. Same access as above.

- The LLM reads title, type (default graded), question counts (default `QUIZ_DRAFT_DEFAULT_QUESTIONS` MCQ,
  at most `QUIZ_DRAFT_MAX_QUESTIONS`), timer, open/close time, shuffle, "only the material", topics and
  weeks/chapters from the prompt; anything it doesn't give gets the S40 default.
- Passages come from `retrieval_api.search`. `material_ids` is a hard limit: when the prompt names no topic
  ("1 mcq"), or the course-wide search finds nothing in the chosen files, passages are spread evenly over
  those files (`kb.search.material_passages`); 422 only when they have no indexed text. A named week or chapter is
  followed when a material's section or title matches; when none does, the whole course is used (422 when
  "only the material" was asked for).
- Each question has a topic, an origin, and an explanation ending with a line the server writes:
  `(Source: <file>, slides 3-5)`, or `(Related material: ...)` for an `extended` question. `extended`
  questions may have no source; "only the material" gives none of them. `source_page` is the passage's
  first page or slide.
- **A section named in the prompt** ("5 MCQ from week 5 section") without a topic: every slide set of that Moodle
  section is read (`draft.section_materials`), also when the topic search finds nothing in it. In `POST /refine` a
  named section replaces the draft's earlier materials, unless `material_ids` is sent with that request.
- Errors (nothing is saved): 422 bad input, settings that don't fit, too many questions, no matching
  material, or "only the material" that doesn't cover the request; 502 the AI's reply stays unusable after
  one corrected try; 503 the AI can't be reached.
- A draft takes two LLM calls (up to about a minute); no database transaction is open meanwhile.

### Draft review (S42, FR-604)

By hand: `app/services/quiz_questions.py`; with the AI: `app/services/quiz/refine.py`. All under
`/lecturer/quizzes/{id}`, same access as above, and every one returns the whole `QuizDetailOut`:

- `POST /questions` (`QuestionIn`; 201, added at the end) · `PUT /questions/{qid}` (`QuestionIn`: replaces the
  whole question) · `DELETE /questions/{qid}` (200; the others close the gap).
- `PUT /questions/order {question_ids}`: every question once (409 when they aren't the quiz's questions any
  more, 422 when one is listed twice).
- `PUT /questions/approval {question_ids (≥ 1), approved}`: all the named questions or none (404). A question
  whose content changes, by hand or by the AI, is unapproved again; moving it or saving the same content is
  not a change.
- `POST /questions/{qid}/regenerate {instruction? ≤ 2000}`: the AI writes a different question of the same type
  in its place.
- `POST /refine {prompt ≤ 2000, mode?, material_ids?}`: the AI replaces, removes and adds questions as asked ("make question 3
  harder"); all others stay exactly as they are. It doesn't change settings (422 "nothing to change").
  `mode` is `change` (default) or `add`: then the AI may only add questions, whatever the prompt says (a reply that
  touches the others is refused).
  `material_ids` (≤ 50), when given, replaces the materials the AI may use from then on (`[]` = every material of
  the course); left out, the draft keeps its choice.
- `POST /ai-undo`: the questions and AI scope as before the last AI change (regenerate or refine), one step. Only
  while `QuizDetailOut.can_undo_ai` is true, else 409: an edit, a new order, an added or deleted question ends it;
  approving doesn't. Questions the AI didn't touch keep their current approval. Kept in `quizzes.ai_undo`.
- Prompts may be in any language, and questions are in the language asked for. The words the materials are searched
  with are always English, since the search only knows English.
- All need a draft without attempts (409), and a question of another quiz is 404. At most
  `QUIZ_MAX_QUESTIONS` (50) per quiz (422).
- AI changes keep to `quizzes.ai_scope` (`AiScope`: only_material, material_ids, sections), saved with the
  draft; a refine prompt that says "only the material" (or that questions may go beyond it) changes that for
  the quiz. Quizzes made by hand have none. `QuizDetailOut.ai_scope` shows it.
- A request for "extended" questions, new or existing, is followed also when the quiz keeps to the material; the
  quiz's own choice stays. A changed question may also use the file it came from.
- AI errors as for a draft (422/502/503, nothing saved), plus 409 when the question (regenerate) or any
  question (refine) was changed while the AI worked. No lock or transaction is held meanwhile.

### Publishing and student cards (S43, FR-606, FR-607)

`app/services/quiz_publish.py`, `app/services/quiz_cards.py`.

- `POST /lecturer/quizzes/{id}/publish | unpublish | close` → 200 `QuizDetailOut`; same access as above,
  audited `QUIZ_PUBLISH | QUIZ_UNPUBLISH | QUIZ_CLOSE`. All lock the quiz row.
  - publish: draft only (409); 422 without an approved question, without a `closes_at` (games too), or with one that has passed. Sets
    `published_at`. `quiz.published` goes to the active students enrolled in any class of the course after the
    commit (naming the opening time when it is later). Publishing again within 24 h doesn't notify twice.
  - unpublish: published or closed → draft; 409 for a draft or once the quiz has attempts (close it instead).
  - close: published only (409); submits the graded attempts still running (S44). `status` stays `published` when `closes_at` passes by itself, so use
    `quiz_publish.window(quiz, now)` → upcoming|open|closed, never `status` alone, to tell whether it can be taken.
- `POST /lecturer/quizzes/{id}/copy {course_id}` → 201 `QuizDetailOut`: a new **draft**
  in `course_id` with the quiz's settings, AI scope and questions (order, origin, source and approval kept); the quiz
  may have any status and is not changed. 403 unless the lecturer teaches both courses; 422 for extra fields. The
  lecturer app's Create quiz uses it to publish one quiz to several courses (copy, then publish each copy).
  `app/services/quiz_store.py::copy`.
- `GET /lecturer/quizzes/{id}/attempts/{student_id}` → 200 `LecturerAttemptOut`: one student's attempt
  for the teaching lecturer — `student_id/name`, `matric_no`, `status`, `started_at`, `submitted_at`,
  `auto_submitted`, `marks` (null while in progress) and every published question in the quiz's order
  (`LecturerAttemptQuestionOut` = the student result question with all fields filled, plus `answer_id`, `state`
  for short answers, `graded_by`, `confidence`); unanswered questions of a submitted attempt score 0. 404 when the
  student hasn't started it, 409 for a game, 403 as for the quiz. `app/services/quiz_results.py::lecturer_attempt`.
- A published quiz has its approved questions only: `quiz_publish.published_questions(db, quiz_id)`.
- `GET /student/me/quizzes` (students; enrolled courses, own attempt) → `{quizzes: [{id, course_id, course_code,
  course_name, title, type, state, timer_mode, timer_seconds, question_count (published), opens_at, closes_at,
  published_at, closed_at, attempt_status, submitted_at}]}`. Never anything of the questions (NFR-11). `state`: upcoming,
  open (also a game being played, S48), attempted (submitted, or its time or the quiz is over), closed (not attempted). `open` with
  `attempt_status: in_progress` = resume. Order: open (soonest to close first), upcoming (soonest to open), the
  rest newest first.

### Graded attempts and timers (S44, FR-607, FR-608)

`app/services/quiz_attempts.py` (the student's actions), `app/services/quiz_timer.py` (the rules and the sweep).
All under `/student/me/quizzes/{id}/attempt`, students enrolled in the course only (403 for everyone else, drafts
and unknown ids); a game is 409; all but the first are 404 before the start. Every one returns `AttemptOut`:

- `POST ""`: start (201) or resume (200). 409 when the quiz isn't open or the student's one attempt is over.
- `GET ""` · `POST /submit` (repeating it changes nothing).
- `PUT /answers/{question_id} {option_index}` (multiple choice) or `{text ≤ 2000}` (short): saves one answer; null
  or empty clears it. 409 when its time is up or (per-question timer) it isn't that question's turn; 422 a wrong
  kind of answer; 404 not a question of the attempt.
- `POST /next {question_id}`: per-question timer only (409). Locks that question and starts the next one; after
  the last one the attempt is submitted. Repeating it for a question already passed changes nothing.
- `AttemptOut`: `{quiz_id, title, course_code, timer_mode, timer_seconds, status in_progress|submitted, started_at,
  ends_at, submitted_at, auto_submitted, server_time, remaining_seconds, current_number, question_ends_at,
  question_remaining_seconds, question_count, answered_count, questions: [{id, number, type, text, options:
  [{index, text}], option_index, answer_text, answered_at}]}`. `questions`: all with a whole-quiz timer, the
  current one with a per-question timer, none once submitted. Show options in the order given and send back
  their `index`. Count down from the `*_remaining_seconds` (phone clocks differ). Nothing hidden (NFR-11): no
  answer, suggested answer, explanation, topic, source or mark.
- **Time:** `ends_at` is the final deadline (start + the quiz's time, or + every question's time), never after
  `closes_at`; at the deadline itself it is over. Per question, each question's time starts when the one before it
  ends (by `next` or by its timer), so being away never adds time, and moving on early brings `ends_at` forward.
  Over → submitted with `auto_submitted` and `submitted_at` = the deadline: on the next request, or by the sweep
  every `QUIZ_SWEEP_SECONDS` (1; NFR-22). Closing the quiz by hand submits running attempts at that moment.
- **For code:** read a running attempt through `quiz_timer.settle` (its stored question is as of the last touch);
  `quiz_timer.submit` is the only place an attempt ends, and its callers then call `quiz_grading.on_submit` (S45) in
  the same transaction. Lock order: quiz, then attempt.
- **Shuffle** (`attempts.layout`, fixed at the start): question order and option order, per student. Options
  that refer to each other ("All of the above", "Both A and B") keep their order. `answers.option_index` is
  always the question's own option index.

### Grading and release (S45, FR-615)

`app/services/quiz_grading.py` (rules, queue, lecturer), `app/services/quiz/grading.py` (the LLM call),
`app/services/quiz_release.py`. Graded quizzes only.

- `answers`: `score` 0–1 (share of the question's mark), `correct`, `graded_by` auto|ai|lecturer, `graded_at`,
  `reason` and `confidence` (the AI's), `flagged`, `feedback` (the lecturer's). A question without an answer has no
  row and scores 0. A short answer is `correct` from 0.5 (`models.quiz.SHORT_CORRECT_FROM`).
- Multiple choice is graded in the transaction that submits the attempt. Short answers are **pending** (`score` null in
  a submitted attempt; `quiz_grading.is_pending`) until the background loop (`QUIZ_GRADE_SECONDS`) has graded them: one
  LLM call per student (at most `QUIZ_GRADE_BATCH` answers), no student identity sent. The score is final at once;
  a confidence below `QUIZ_GRADE_CONFIDENT` flags it.
- When the AI is down they stay pending and are tried again every `QUIZ_GRADE_RETRY_SECONDS`; an unusable grade is
  retried alone, with longer and longer waits (NFR-39).
- `GET /lecturer/quizzes/{id}/short-answers?state=pending|flagged|graded` → `{pending_count, flagged_count, answers:
  [ShortAnswerOut]}`, by question then student; the counts are always of the whole quiz. `ShortAnswerOut`: `{id,
  student_id, student_name, matric_no, question_id, question_text, suggested_answer, text, state, score, correct,
  graded_by, graded_at, reason, confidence, feedback}`. Same access as the quiz; a game is 409.
- `PUT /lecturer/quizzes/{id}/short-answers/{answer_id}/score {score 0–1, feedback 1–1000}` → `ShortAnswerOut`. Works
  on a pending answer too, clears the flag, and the AI never grades it again. 404 for anything but a submitted short
  answer of the quiz. Audited `QUIZ_SCORE_CHANGE` (target `m6_answer`) with the old and new score.
- **Release:** `quizzes.released_at`. `quiz_release.release(db, quiz, now)` (quiz locked) is the only way: it sets it
  once and, after the commit, sends `quiz.graded` to the active enrolled students who took the quiz. A loop
  (`QUIZ_RELEASE_SECONDS`) calls it for `release: on_close` quizzes once they are closed (by hand or by `closes_at`) and
  nothing is pending. Unpublishing clears it. Releasing by hand and what students see: below.

### Results (S46, FR-616, FR-617)

`app/services/quiz_release.py` (`set_release`, `released_parts`), `app/services/quiz_results.py`. Graded quizzes only
(409 for a game). Every question is worth one mark.

- `PUT /lecturer/quizzes/{id}/release {marks, answers}` (both required) → `QuizReleaseOut`: `{release, marks_released,
  answers_released, released_at, can_release}`. What students see from now on; it can be changed at any time, and the
  same choice again changes nothing. 409 for a draft, and while the quiz can still be taken (`can_release` false), except
  for neither. Neither takes the results back and sets `release` to manual, so it also stops a release on closing.
  `quiz.graded` goes out when results come out, not when a part is added. Audited `QUIZ_RELEASE` (target `m6_quiz`).
  `release_marks`/`release_answers` are the chosen parts; they are out only while `released_at` is set (`QuizOut` has it
  now): use `released_parts(quiz)`.
- `GET /student/me/quizzes/{id}/result` → `StudentResultOut`, own result only; 403 not enrolled, 404 not taken. `{quiz_id,
  title, course_id, course_code, status, submitted_at, auto_submitted, released_at, marks_released, answers_released, marks,
  questions}`; a part that isn't released is null (200, not an error).
  - `marks`: `{score, max_score, percent, pending_count}`; not complete while `pending_count` > 0.
  - `questions` (answers released): `{id, number, type, text, options: [{index, text}], option_index, answer_text,
    correct_option_index, suggested_answer, explanation, source, pending, score, correct, reason, feedback}` in the attempt's
    own order. `source` = `{title, location_type, open_page, material_id, file_url}` or null (no material); `material_id` /
    `file_url` open it as an assistant citation does, and are null unless exactly one openable course material has that title. The last five need marks **and** answers released (null otherwise): each gives the other part away.
- `GET /lecturer/quizzes/{id}/results` → `QuizResultsOut`: `QuizReleaseOut` + `{quiz_id, title, status, question_count,
  enrolled_count, not_started_count, in_progress_count, submitted_count, graded_count, pending_answer_count,
  average_score, average_percent, highest_score, lowest_score, distribution: [{from_percent, to_percent, count}] (10
  bands), questions, most_missed: [question id], submissions}`. Works at any time, also while the quiz is open.
  - The averages and the distribution are of the `graded_count` submissions without a pending answer.
  - `questions`: `{id, number, type, text, topic, correct_count, incorrect_count, unanswered_count, pending_count,
    correct_rate, average_score, option_counts}`; the rates (0–1) are of all submissions but the pending ones, so an
    unanswered question counts as not correct.
  - `most_missed`: lowest correct rate first, at most `QUIZ_MOST_MISSED`, never one everybody got right.
  - `submissions` by name: `{student_id, student_name, matric_no, status, started_at, submitted_at, auto_submitted,
    marks}` (`marks` null while in progress). A student who left the course since still counts.

### Student app quiz screens (S51)

No API change; the student app (`mobile/student`, QuizStack; Home's cards and notification links open there) uses the S43/S44/S46 endpoints above.

- Home "Quizzes" section (`dash-quizzes`, `dash-quizzes-all`, `dash-quizzes-empty`): open and upcoming cards. `Quizzes`
  (`quizzes-list`): every card in the server's order. A card (`quiz-card`) is labelled `"<title>, <badge>"` (Open, In
  progress, Upcoming, Submitted, Missed); a graded open card opens `QuizAttempt`, a submitted one `QuizResult`; game cards
  open nothing (S52).
- `QuizAttempt`: intro (`quiz-intro`, `quiz-start` "Start quiz" / "Continue quiz"), then the questions (`quiz-clock`,
  `quiz-progress`, `quiz-save-status`, options labelled `"<text>, selected"`, `quiz-short-<number>`, `quiz-submit` →
  `quiz-confirm-submit`, or `quiz-next` with a timer per question), then `quiz-submitted` (`quiz-see-result`). Answers
  are saved one request at a time (`services/quiz.js` `createAutosaver`); at 0:00 the screen re-reads the attempt.
- `QuizResult` (`result-head`, `result-marks`, `result-waiting` + `result-refresh`, `result-question-<n>`,
  `result-feedback`): only the released parts. The student Topbar back button is `topbar-back`.

### Lecturer quiz pages

Replaces the S50 `QuizCompose` + `QuizEditor` pages and the S53 two-column results; same endpoints plus `/copy`.

- `QuizHome` (`QuizList`): top bar `quiz-new` ("Create quiz") and `quiz-drafts` ("Draft (N)", sheet `quiz-drafts-sheet`
  with `quiz-draft-row` + `quiz-draft-publish`). One card per course taught (`api.getQuizCourses`: assistant courses +
  `/classes?full=true` for time, room, students); `quiz-course-<code>` opens/closes it; pills
  `quiz-filter-all|open|closed|scheduled`; `quiz-row` (+ `quiz-row-status`: Draft/Open/Scheduled/Closed from
  `quiz.js::quizPhase`). A draft opens `CreateQuiz {quizId}`, a published game `QuizHost`, a graded quiz `QuizResults`.
- `POST /lecturer/quizzes/courses/{course_id}/materials/refresh` → `{changed}`: takes over renamed or moved Moodle
  sections and material names (`app/services/quiz/materials.py`, course outline only, no downloads; teaching lecturer,
  502 when Moodle can't be read and the saved names stay). The page calls it whenever it loads a course's materials.
- `CreateQuiz` (one page): `quiz-generate` (Draft with AI sheet `quiz-ai-sheet`: `quiz-ai-course-<code>`, `quiz-sync`,
  `quiz-material` (files grouped by Moodle section in `MaterialPicker`: `quiz-material-section` ticks a whole section,
  `quiz-material-section-open` unfolds it, `quiz-material-count`, `quiz-material-clear`), `quiz-prompt`, `quiz-level-beginner|intermediate|advanced`, `quiz-ai-go`, `quiz-compose-error`; once
  the quiz has questions the same sheet changes the draft: `quiz-ai-mode-add|change`, `quiz-refine-input`, `quiz-refine-go`, `quiz-refine-error`),
  `quiz-add-question`; review `quiz-ai-done` + `quiz-ai-undo` (after an AI change), `quiz-approved-count`, `quiz-approve-all`, `quiz-question` cards (`quiz-q-text|answer|
  option|suggested|origin|topic|source`, `quiz-q-approve|edit|regenerate|up|down|delete`, `quiz-q-delete-confirm`);
  details `quiz-title`, `quiz-type-graded|game`, `quiz-mode-quiz|question`, `quiz-timelimit` (minutes for a whole-quiz
  timer, seconds per question), `quiz-opens`/`quiz-closes` (typed in any usual form, day before month, shown as `YYYY-MM-DD HH:MM`; `-calendar` opens
  the device's own picker, on web the input `-native`; `-error`; publishing needs the closing time), `quiz-shuffle`, `quiz-speed`,
  `quiz-release-on_close|manual`, `quiz-release-marks|answers`; finish `quiz-target-<code>`, `quiz-publish-hint`,
  `quiz-finish-error`, `quiz-save-draft`, `quiz-publish`, `quiz-delete`. A new quiz is stored once it gets a question;
  leaving it without saving asks, then deletes it.
- `CourseQuizzes`: one course's published/scheduled/closed quizzes: first `quiz-type-graded|game`, then (`quiz-filter-all|open|closed|scheduled`,
  `quiz-row`); drafts are only in the Draft sheet.
- `QuizResults` ("Live Results"): the `results-summary` card first (`results-stat-submitted|highest|lowest|average`, `quiz-status`, `results-release-open` → sheet `results-release`, `quiz-close`,
  `quiz-unpublish` only without attempts, `results-note`), then tabs `results-tab-attempts|questions`. Attempts: every
  `results-submission` (+ `-marks`), tap → `QuizAttempt` page. Questions: `results-distribution`,
  `results-missed-row`, `results-question-row` (+ `-rate`, options with "N chose", `results-explanation`). Re-reads every 5 s while the quiz
  is published or answers are pending.
- `QuizAttempt` (`QuizAttemptDetail`): `attempt-summary` (`attempt-score`, `attempt-marks`), one `attempt-question`
  per question (`attempt-question-verdict`, `attempt-question-score`, `attempt-option-mine`, `attempt-answer-text`,
  `attempt-answer-reason`, `attempt-answer-feedback`, `attempt-rescore` → `results-score-sheet`).

### Lecturer results screen (S53, FR-616, FR-617)

No API change; the lecturer app (QuizStack) uses the S45/S46 endpoints above. `LLM_FAKE=1` now also grades short
answers (`quiz/fake.py::grades`: every key word of the suggested answer → 1, some → 0.5 with confidence 0.4, so
flagged, none → 0), so E2E short answers no longer stay pending.

- `QuizEditor` of a published or closed graded quiz has `quiz-results` ("See results") → `QuizResults`: `results-summary`
  (`results-stat-submitted|average|highest|lowest`, `results-note`), `results-release` (`results-release-text`, choice
  `results-release-choice-none|marks|answers|both`, `results-release-save`; no choice while `can_release` is false),
  `results-distribution` (10 `results-band`, aria-label `"<from>–<to>%: <count>"`), `results-missed-row` /
  `results-question-row` (+ `-rate`), `results-short` (filter `results-filter-flagged|pending|all`, `results-answer` with
  `-text`, `-state`, `-score`, `-reason`, `-feedback`, `-rescore`; `results-answers-empty`), the re-score sheet
  `results-score-sheet` (`results-score-0|0.25|0.5|0.75|1`, `results-score-feedback`, `results-score-error`,
  `results-score-save`), `results-submission` (+ `-marks`), `results-refresh`. Two columns at ≥ wide layout; re-reads
  every 5 s while short answers are pending.

### Live game screens (S52, FR-610–FR-614)

No API change; both apps use the S48/S49 endpoints and `WS /quizzes/{id}/game/ws` (`services/game.js` in each app:
`connectGameLive` reconnects on any close and refreshes the token once on 1008; `newerState` keeps the later
`server_time`; the leaderboard is read again when `boardKey` changes: phase, question, or a short answer's grade).

- **Lecturer (browser):** `QuizEditor` of a published game has `quiz-host` ("Host live game", "See the game" once
  closed) → `QuizHost` (QuizStack): `game-start` (not started), then `game-phase`, `game-progress`, `game-player-count`,
  `game-players` (lobby), `game-question-text`, `game-option` / `game-option-correct` + `game-option-count` (after the
  reveal only), `game-clock` (aria-label "Time left m:ss" / "Paused at m:ss"), `game-answered`, `game-reveal-summary`,
  `game-explanation`, controls `game-release | game-reveal | game-pause | game-resume | game-skip | game-end` (second tap
  confirms), `game-board` + `game-board-row`, `game-skipped`, `game-ended`. Two columns at ≥ wide layout.
- **Student (phone):** a game card opens `QuizGame` (HomeStack) while `open` and once `attempted`; the `game.started`
  link `/quizzes/{id}/game` opens it too. `game-waiting` (polls every 3 s until the start), `game-join`, `game-lobby`,
  `game-clock`, options labelled `"<text>"`, `", your answer"`, `", your answer, correct|wrong"`, `", correct answer"`,
  `game-short-input`/`game-short-send`, `game-answer-sent`, `game-paused`, `game-feedback` (Correct! +N points / Not
  quite / No answer / Being marked), `game-streak` ("N in a row", from 2; kept per game in the app while it runs, the
  server keeps none), `game-points`, `game-rank`, `game-skipped`, `game-final` + `game-podium`.

### Quiz read interface for Modules 7 and 8 (S47, FR-609, FR-618, FR-619)

`app/services/quiz_read.py`. Read only, frozen dataclasses (fields only ever added), **no permission checks**: the
caller checks NFR-04 first (a student only ever gets their own id). `student_id` is `students.id`.

| Function | Arguments | Returns |
|---|---|---|
| `has_active_graded_attempt` (M8, FR-820) | `db, student_id, course_id` | `bool`: the student is taking a graded quiz of the course now |
| `student_answers` (M8, FR-821–FR-823; M7) | `db, student_id, course_id=None, *, audience, from_date=None, to_date=None` | `list[StudentQuizAnswer]`, oldest attempt first |
| `course_answers` (M8, FR-824; M7) | `db, course_id, from_date=None, to_date=None` | the same of every student, by matric no |
| `student_graded_scores` / `course_graded_scores` (M7) | as above | `list[GradedScore]`, per student oldest first |
| `student_topic_results` / `course_topic_results` (M7) | as above | `list[TopicResult]`, per student, quiz type and topic |
| `student_game_participation` (M7) | `db, student_id, course_id=None, from_date=None, to_date=None` | `list[GameParticipation]`, oldest first per course |
| `course_game_participation` (M7) | `db, course_id, from_date=None, to_date=None` | the same of every enrolled student, by matric no |

- **`audience` is required: who will see the figures.** `"lecturer"` = everything. `"student"` = the student
  themselves (an assistant answer, recommendations, their own insights), so only what the lecturer has released
  (FR-616, NFR-11): a graded score once the marks are out; a graded quiz's answers and topics once marks **and** answers
  both are. Results taken back disappear again. Games have nothing to release. The `course_*` functions are for
  lecturers (and for rules whose result only lecturers see).
- Only submitted attempts (none that is still running) of students enrolled in the course now; one row however many of
  its classes they are in. A graded quiz a student didn't take has no row.
- `has_active_graded_attempt` is false from the deadline on, also before the sweep has submitted the attempt. Games
  never count.
- Every object starts with `student_id, matric_no, name, course_id, course_code`. Then:
  - `StudentQuizAnswer`: `quiz_id, quiz_title, quiz_type graded|game, submitted_at` (of the attempt), `question_id,
    question_number` (1-based, the quiz's own order), `question_type mcq|short, question_text, options, topic,
    source_file, source_type, source_page, origin, answered, option_index, answer_text, correct_option_index,
    suggested_answer, explanation, pending, correct, score` (0–1). An unanswered graded question is a row with
    `answered` false and counts as not correct; a game has rows for answered questions only. `pending` (a short answer
    without a grade yet) = neither right nor wrong (`correct`, `score` None).
  - `GradedScore`: `quiz_id, quiz_title, date, submitted_at, score, max_score, percent, pending_count` (same numbers as
    S46's results; not complete while `pending_count` > 0).
  - `TopicResult`: `quiz_type, topic` (None: questions without one; compared exactly), `question_count, answered_count,
    correct_count, pending_count, correct_rate` (0–1, of the questions that aren't pending; None of nothing).
  - `GameParticipation`: one per game at least one student played: `quiz_id, quiz_title, date` (of the game), `played,
    questions_asked` (questions at least one student answered), `questions_answered, correct_count`.
- Dates are the MYT date the attempt was submitted, inclusive; `from_date > to_date` and an unknown `audience` raise
  `ValueError`. Unknown ids → `[]` / `False`.
- A game's rows come from S48: its attempts are submitted when the game ends, so nothing shows before. The answers to a
  skipped question, or to one cut off by the end, are deleted.

### Live games (S48, FR-610–FR-612)

`app/services/game/` (`engine.py` rules and timers, `state.py` what each viewer sees, `live.py` websocket, `play.py`
access and actions). Table `games`, one game per quiz: it is played once. Lecturers of the quiz's course run it, students
enrolled in the course play (403 for everyone else, unknown ids and, for students, drafts); a graded quiz is 409; 404 before
the start. Every request answers with the caller's own state.

- **Lecturer**, under `/lecturer/quizzes/{id}/game` → `GameLecturerOut`:
  - `POST ""`: start (201), or the running game (200). 409 for a draft, outside the opening times, or once played. After
    the commit `game.started` (`game_id`, `quiz_id`, `quiz_title`, `course_code`; link `/quizzes/{quiz_id}/game`) goes to
    the course's active enrolled students.
    Audited `GAME_START` (target `m6_game`). `GET ""`: the state.
  - `POST /release | /reveal | /pause | /resume | /skip {number}`: the question meant (1-based), required. Doing again what
    is done changes nothing (200); another question or the wrong phase is 409. `release`: the next question. `reveal`: end its
    time now (it also happens by itself when the time is up). `skip`: no reveal, no points, its answers are deleted.
  - `POST /end`: ends the game (repeating it changes nothing), submits the players' attempts and closes the quiz. A question
    still running counts for nothing. Audited `GAME_END`. `POST /lecturer/quizzes/{id}/close` ends a running game too;
    unpublish is 409 while one runs, and forgets an ended game nobody joined (it can be started again).
  - `POST /auto {on: bool}`: go on by itself. With it on, a revealed or skipped question gives way after
    `QUIZ_GAME_REVEAL_SECONDS` (8): the next question, or the end after the last one (done by the sweep). Turned on during
    a reveal, the wait counts from then. The lecturer can still go on by hand. 409 once ended.
  - `GET /review` → `GameReviewOut` (409 until the game has ended).
- **Student**, under `/student/me/quizzes/{id}/game` → `GameStudentOut`: `GET ""` (before joining: no question) ·
  `POST /join` (any time until the end, at the current question; again: nothing changes) · `PUT /answers/{question_id}`
  (`AnswerIn`: `option_index` or `text`). The first answer stands: the same one again is 200 at any time, another one 409.
  409 also before joining, while paused, when the time is up, and for any other question than the current one.
  `GET /review` → `GameReviewOut` once the game has ended (409 before), with the student's own answers.
- **Review** `GameReviewOut {game_id, quiz_id, title, course_code, ended_at, player_count, my_points, questions}`; each
  question `{id, number, type, text, options (game order), correct_option_index, suggested_answer, explanation, played,
  option_counts, answered_count, correct_count, incorrect_count, my_option_index, my_answer_text, my_correct, my_points}`.
  `played` is false for a question the game ended before; `my_*` are null for the lecturer and for an unanswered question.
- **`WS /quizzes/{id}/game/ws?token=<access JWT>`** for the same people (1008 otherwise, also before the start). Every
  message is `{"type": "state", ...}` with the viewer's whole state: on connecting and after the commit of each change.
  Changes of phase go to everyone; a join or an answer to the lecturers and that student. Client text is ignored. 1011 = a
  send stalled: reconnect. The socket stays open after the end. Of two states the one with the later `server_time` is newer.
- **State**, both roles: `{role, game_id, quiz_id, title, course_code, phase, timer_seconds, speed_bonus, question_count,
  current_number (null in the lobby), question_ends_at, remaining_seconds, server_time, started_at, ended_at,
  auto_advance, advance_at, advance_seconds, question, reveal}`. `advance_*` are set while a revealed or skipped question
  waits to give way by itself. Count down from `remaining_seconds`. `phase`: lobby, question, paused, revealed, skipped, ended.
  - `question` `{id, number, type, text, options: [{index, text}]}` in question, paused and revealed; send back `index`.
  - `reveal` (phase revealed only) `{correct_option_index, suggested_answer, explanation, option_counts (by option index),
    answered_count, correct_count, incorrect_count, pending_count}`. Nothing of it, and nothing about who was right, exists
    before (NFR-11), for the lecturer neither: their screen is on the projector.
  - lecturer: `+ player_count, answered_count`. Student: `+ joined, points` (total so far), `answer {option_index,
    answer_text, pending, correct, points}` (the last three null until revealed).
- **Points** (FR-612): `QUIZ_GAME_BASE_POINTS` (100) for a right answer, plus `QUIZ_GAME_SPEED_POINTS` (100) × the share of
  the question's time left when the server got it, rounded down, when `speed_bonus` is on. `answers.points_possible` is
  fixed then; `points` is set at the reveal (0 when wrong). A total is the sum of `points` (S49).
- **Short answers** are graded by the AI once revealed (S45's queue; `grade_after` marks them) and earn their points then:
  `pending` until that. Right from 0.5, as in a graded quiz. Viewers get the new state when they are graded.
- **Time:** a pause keeps the time left. `closes_at` says until when a game can be started; a running one goes on, and its
  card stays `open`. Question and option order (`shuffle`) are the game's, the same for everyone. The sweep
  (`QUIZ_SWEEP_SECONDS`) reveals what is over and ends a game without a change of phase for `QUIZ_GAME_IDLE_SECONDS` (2 h).
- **For code:** lock order quiz, game, attempts (`engine`); an answer share-locks the game. `quiz_grading.on_graded`:
  listeners called with the answer ids after the AI's scores are committed.

### Leaderboard (S49, FR-613)

`app/services/game/leaderboard.py`. Graded quizzes have no leaderboard: 404 (after the access check). Access as for the game (403 otherwise).

- **Game:** `GET /lecturer/quizzes/{id}/game/leaderboard` · `GET /student/me/quizzes/{id}/game/leaderboard`, both
  `?number=N` (optional) → `{game_id, quiz_id, phase, number, question_count, final, player_count, top, mine}`. The board
  after question `number` (default: the last one that is over, revealed or skipped; null in the lobby); a later one is 422.
  A question still running when the game ended was never over (`games.ended_in` keeps the phase it ended in).
  404 before the start. A question whose time ran out is revealed first. Everyone who joined is ranked by the sum of
  `answers.points` of questions 1..N; entries `{rank, name, points, gained (on question N), me}`. `top` = the
  first five; `mine` = the student's own entry (null for a lecturer or a student who didn't join). `final` once ended.
  Clients fetch it when the state's phase becomes revealed, skipped or ended (it isn't pushed).
- **Ranks:** most points first, equal points share a rank (1, 2, 2, 4), ties listed by student id.

## Module 7 — Learning analytics indicators (S60, Shino; FR-701, FR-702, FR-706, FR-713)

`app/services/analytics/indicators.py`. Read only (never commits), built only from `attendance_read` (M3),
`interaction_read` (M5) and `quiz_read` (M6). **No permission checks**: the caller checks NFR-04 / FR-714 first.
Frozen dataclasses; fields only ever added.

| Function | Arguments | Returns |
|---|---|---|
| `course_indicators` | `db, course_id, from_date=None, to_date=None, *, minimums=None` | `list[StudentIndicators]`, every enrolled student, by matric no. Lecturer view (unreleased quiz results included) |
| `student_indicators` | `db, student_id, course_id, *, audience, from_date=None, to_date=None, minimums=None` | `StudentIndicators`, or `None` if not enrolled. `audience="student"` for the student's own view: only released quiz results (FR-616) |
| `class_totals` | `db, course_id, from_date=None, to_date=None` | `ClassTotals`: interaction totals over the closed sessions, anonymous questions included, no identity |
| `build_student` | the rows of the three reads for one student | `StudentIndicators` (pure, no DB) |

- `StudentIndicators`: `student_id, matric_no, name, course_id, course_code, attendance, participation, graded, games,
  topics_graded, topics_game`.
- `attendance`: `present, late, excused, absent, counted_sessions, rate` (percent or None), `absences` (= absent),
  `consecutive_absences, longest_absences, last_attended, enough_data`. Late = attended; Excused is neither (FR-307).
- `participation`: `sessions` (closed sessions of the student's classes, Excused ones left out), `polls_answered,
  questions` (named only, FR-713), `reactions, quick_answers, upvotes, confusion, participation` (= polls + questions +
  reactions), `per_session`, `by_session` (oldest first: `session_id, date, status, polls_answered, questions,
  reactions, quick_answers, upvotes, confusion, participation`), `enough_data`. A running class counts once closed.
- `graded`: `scores` (every graded quiz taken, oldest first: `quiz_id, quiz_title, date, percent, complete`),
  `quizzes, average, latest, trend` (`up|down|flat` by least-squares slope, flat within `ANALYTICS_TREND_FLAT_POINTS`;
  None under 2 scores), `declining_run` (scores at the end each lower than the one before: [80, 70, 60] → 3),
  `enough_data`. Figures use complete scores only (no short answer waiting for a grade).
- `games`: `games_held` (played by anyone in the course), `games_played, participation_rate, questions_answered,
  correct_count, correct_rate, enough_data`.
- `topics_graded` / `topics_game` (never mixed): `quiz_type, topic, question_count, answered_count, correct_count,
  pending_count, correct_rate, enough_data`; by topic name, no topic last.
- `ClassTotals`: `course_id, sessions, polls_run, poll_answers, questions, anonymous_questions, upvotes, quick_answers,
  reactions, confusion, by_session` (M5 `SessionInteractionTotals`, closed sessions, oldest first).
- **Not enough data (FR-706):** `enough_data` is false below the minimums `ANALYTICS_MIN_SESSIONS` (3 counted
  sessions: attendance, participation), `ANALYTICS_MIN_GRADED_QUIZZES` (3 complete scores), `ANALYTICS_MIN_GAMES`
  (2 games held), `ANALYTICS_MIN_TOPIC_QUESTIONS` (3 graded answers on the topic). The figures are still filled in;
  screens show "not enough data" and the at-risk rules skip them. `minimums=Minimums(...)` overrides them per call.

### Lecturer analytics views (S61, FR-703, FR-704, FR-707, FR-714, FR-716)

`app/routers/analytics.py` over `app/services/analytics/views.py` and `rules.py`; read only.
Lecturers must teach the class (`ensure_teaches_occurrence`: 403, also for an unknown class); admins and
students 403. Everything is the class's **course** (all its classes), lecturer view (unreleased
quiz results included). Optional `?from=&to=` (inclusive dates; 422 if from > to).

- `GET /lecturer/classes/{occurrence_id}/analytics` → `{occurrence_id, course_id, course_code, course_name, from_date,
  to_date, student_count, at_risk_count, attendance_trend: [{session_id, date, class_type, class_label, present, late,
  excused, absent, rate}], participation_trend: [{session_id, date, expected, participants, poll_answers, questions,
  anonymous_questions, reactions, quick_answers, upvotes, confusion, participation, per_student}] (class level,
  anonymous included, no identity), graded_quizzes: [{quiz_id, title, date, takers, complete, average, lowest,
  highest}], games: [{quiz_id, title, date, players, questions_asked, answers, correct_rate}], topics: [{quiz_type,
  topic, students, question_count, answered_count, correct_count, pending_count, correct_rate, enough_data}] (graded
  first), most_missed_topics (lowest correct rate, enough data only, `ANALYTICS_MOST_MISSED_TOPICS` = 5),
  lowest_engagement_sessions (lowest `per_student`, `ANALYTICS_LOWEST_SESSIONS` = 3), students: [{student_id,
  matric_no, name, attendance_rate, absences, consecutive_absences, attendance_enough_data, participation,
  participation_per_session, questions (named only), participation_enough_data, graded_average,
  graded_trend, graded_enough_data, games_played, games_held, at_risk: [rule]}]}`. Confusion is only in
  `participation_trend` (per session), never per student (FR-515).
- `GET /lecturer/classes/{occurrence_id}/analytics/students/{student_id}` (students.id) → `{occurrence_id, course_name,
  from_date, to_date, indicators` (S60 `StudentIndicators` without `participation.confusion` and
  `participation.by_session[].confusion`, FR-515), `attendance_by_session: [{session_id, date, class_type,
  status}]` (excused included), `at_risk: [{rule, value, threshold, detail}]}`; 404 if not enrolled in the course.
  Stored alerts and their follow-up arrive with S64/S65.
- `GET /lecturer/classes/{occurrence_id}/analytics/export.csv` → `text/csv` attachment
  `analytics_<course>[_<from>_<to>].csv`, one row per student: `Matric no, Name, Attendance rate %, Absences,
  Consecutive absences, Participation, Participation per session, Polls answered, Named questions,
  Reactions, Quick answers, Question upvotes, Graded average %,
  Graded trend, Games played, Games held, At-risk rules, Not enough data`. Formula-like text gets a leading `'`.
  **S66:** optional `?section=everything|attendance|participation|participation_details|quizzes|students|at_risk` (422 otherwise; default
  `everything` = the file above). `students` = the same per-student rows; `attendance` = one row per class
  `Date, Class type, Class, Present, Late, Excused, Absent, Attendance rate %`; `participation` = one row per class
  `Date, Expected students, Took part, Poll answers, Questions, Anonymous questions, Reactions, Quick answers, Upvotes,
  I don't understand, Participation, Participation per student` (class level, no identity); `participation_details` = one
  row per student per class with attendance status, polls, named questions, reactions, quick answers and upvotes;
  `quizzes` = `Kind (Graded
  quiz | Live game | Graded topic | Game topic), Name, Date, Students, Average or correct %, Lowest %, Highest %,
  Answers, Level` (a figure a kind doesn't have is empty); `at_risk` = the working list (active alerts not dismissed, as the S65 default list)
  `Matric no, Name, Rule, Evidence, Since, Follow-up, Note, Followed up by, Followed up on`. File name
  `analytics_<course>[_<section>][_<from>_<to>].csv` (no section part for `everything`; `at_risk` ignores the range,
  so its name has no dates). Same access checks. The `quizzes` topics come graded then game, each weakest first
  (topics without enough data last), as the Quizzes tab ranks them.
- `GET /lecturer/classes/{occurrence_id}/analytics/export.xlsx?sections=attendance,quizzes&from=&to=` (S66, Shino
  2026-12-13) → Excel attachment (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`) for the Export
  sheet's ticked categories (also for one). `sections` = comma list of `students, attendance, participation,
  participation_details, quizzes, at_risk` (required; repeats ignored; 422 for an empty list or an unknown name,
  `everything` included). Sheets:
  `Summary` (course, period, export time, main figures, what each sheet shows), then per category in that order
  `Students`, `Attendance`, `Participation`, `Student participation`, `Graded quizzes` + `Live games` + `Topics` (for
  `quizzes`), `At risk`. Same figures as the CSVs under readable headings; numbers and dates are Excel values and text
  is always stored as text, never as a formula. File name
  `analytics_<course>[_<categories joined by ->][_<from>_<to>].xlsx` (no category part when all categories; an
  at-risk-only workbook has no dates). Same access checks as the CSV (teaching lecturer; 403 comes before
  any 422). App: `api.exportAnalyticsXlsx`, saved by `services/saveXlsx(.web).js` (browser download, or the Android
  folder already chosen for CSVs / iPhone share sheet).
- **At-risk rules (FR-708)**, `rules.evaluate(indicators, rule_settings=None)` (pure): `attendance_rate` (rate <
  `ANALYTICS_RISK_MIN_ATTENDANCE` 80), `consecutive_absences` (≥ `ANALYTICS_RISK_CONSECUTIVE_ABSENCES` 3),
  `declining_scores` (`declining_run` ≥ `ANALYTICS_RISK_DECLINING_QUIZZES` 3), `participation_drop` (average of the
  last `ANALYTICS_RISK_RECENT_SESSIONS` 2 counted sessions below the earlier average by more than
  `ANALYTICS_RISK_PARTICIPATION_DROP` 0.5; earlier average must be > 0). Each skips "not enough data". The views
  use the course's own settings (S63, below).

### At-risk thresholds per course (S63, FR-708, FR-709, FR-715)

Table `rule_settings` (one row per course, migration `f8a9b0c1d2e4`): nullable thresholds `min_attendance,
consecutive_absences, declining_quizzes, participation_drop, recent_sessions` (NULL = the `ANALYTICS_RISK_*`
default) and `attendance_rate_on, consecutive_absences_on, declining_scores_on, participation_drop_on` (default
true), `updated_by`, `updated_at`. No row = all defaults, every rule on. In code:
`app/services/analytics/rule_settings.for_course(db, course_id) -> rules.RuleSettings` (thresholds + `enabled`
frozenset); `rules.evaluate` never runs a rule that is off. S64 evaluation should load settings through it.

- `GET /lecturer/classes/{occurrence_id}/analytics/rules` (teaching lecturer, as the views) →
  `{course_id, min_attendance, consecutive_absences, declining_quizzes, participation_drop, recent_sessions` (what
  applies now), `enabled: {attendance_rate, consecutive_absences, declining_scores, participation_drop: bool},
  defaults: {<5 thresholds>}, overridden: [threshold names the course set], updated_at, updated_by}`.
- `PUT` same path (teaching lecturer only: other lecturers, admins, students 403; unknown class 403) with any of
  the five thresholds and `enabled: {rule: bool}`; only fields sent change, a threshold sent as `null` goes back to the
  default. Limits (422): `min_attendance` 0-100, `consecutive_absences` 1-50, `declining_quizzes` 2-20,
  `participation_drop` 0 ≤ x < 1, `recent_sessions` 1-20; unknown fields/rules 422. A real change writes audit
  `ANALYTICS_RULES_UPDATE` (target `course`, old/new of the changed stored fields); a no-op writes nothing.

### At-risk evaluation and alerts (S64, FR-710, FR-711)

`app/services/analytics/alerts.py`; migration `a9b0c1d2e3f5`. No M3/M6 code calls it: the background job `run_due()`
(started in `main.py`, every `ANALYTICS_EVAL_SECONDS`, default 60, ≤ 0 = off) observes their state through a
per-course *trigger key*: closed `attendance_sessions` (count + latest `closed_at`), scored graded-quiz answers
(count + latest `answers.graded_at`) and `rule_settings.updated_at`. A course is evaluated when its key changed
since the last evaluation (a session finalised or re-closed, a quiz graded or re-graded, thresholds changed) or its
last evaluation is `ANALYTICS_EVAL_DAILY_HOURS` (24) old. `eval_state(course_id, trigger_key, evaluated_at)`
keeps what was seen.

`evaluate_course(db, course_id, now=None) -> Evaluation(course_id, raised, kept, cleared)` (alert ids; doesn't
commit; one evaluation per course at a time, advisory lock) runs `rules.evaluate` with `rule_settings.for_course` on
`indicators.course_indicators` and keeps table `alerts`: `id, course_id, student_id (students.id), rule
(attendance_rate | consecutive_absences | declining_scores | participation_drop), state (active | cleared), value,
threshold, detail` (the latest evidence, as `RuleHit`), `raised_at, last_seen_at, cleared_at` (naive MYT). At most one
active alert per (course, student, rule). A rule that starts to hold → new active alert and, after commit,
`at_risk.alert` (important) to every active lecturer teaching a class of the course, payload `{course_id, course_code,
alert_id, student_id, rule, message}` with `message` = "<name> (<matric>) — <rule label>: <evidence>." (subject
`alert:{alert_id}`, link `/analytics/courses/{course_id}`). Still holding → evidence and `last_seen_at` refreshed, no
notification. No longer holding (below threshold, not enough data, rule off, student left) → `cleared`; holding again
later is a new alert and a new notification. S65 adds the lecturer's follow-up on these rows.

### At-risk list and follow-up (S65, FR-712, FR-715)

`app/routers/analytics.py` over `app/services/analytics/alert_followup.py`; migration `b0c1d2e3f4a6` adds to
`alerts`: `follow_up` (null | acknowledged | followed_up | dismissed), `follow_up_note`, `follow_up_by` (users.id),
`follow_up_at` (naive MYT). Latest follow-up only; every change is in the audit log.

- `GET /lecturer/classes/{occurrence_id}/analytics/alerts?state=active|cleared|all&include_dismissed=false`
  (teaching lecturer, `ensure_teaches_occurrence`, 403 otherwise; 422 for another
  state). Default = the working list: active alerts that aren't dismissed. → `{course_id, state, include_dismissed,
  student_count, alert_count, students: [{student_id, name, matric_no, alerts: [{id, student_id, rule, rule_label,
  state, value, threshold, detail, raised_at, last_seen_at, cleared_at, follow_up, follow_up_note, follow_up_by,
  follow_up_by_name, follow_up_at}]}]}`; students by name, their alerts newest first.
- `POST /lecturer/classes/{occurrence_id}/analytics/alerts/{alert_id}/follow-up` body `{status: acknowledged |
  followed_up | dismissed, note?: ≤1000 chars, blank = none}` (teaching lecturer only; admins, students and other
  lecturers 403; an alert not of the class's course 404; 422 for bad bodies) → the alert as above. Any status can
  follow any other. A real change writes audit `ANALYTICS_ALERT_FOLLOW_UP` (target `m7_alert`, old `{follow_up, note,
  course_id, student_id, rule}`, new `{follow_up, note}`); re-sending the same status and note is not audited.
  The follow-up never changes evaluation: a dismissed alert still holding stays active (just hidden); when it clears
  and recurs the new alert has no follow-up and returns to the list.
- **Lecturer app (S66):** the `at_risk.alert` link `/analytics/courses/{course_id}` opens the Analytics tab on that
  course's first class, "At risk" section (`linkTarget` → params `{courseId, section: 'risk'}`). E2E data:
  `backend/scripts/e2e_analytics.py seed|teardown` (own course E2E701). S66 rework: the At-risk KPI card and the
  At-risk tab count are both the working list's `student_count` (students with open alerts); the per-student
  `at_risk` rules of the class view only colour the Students tab.

### Student's own insights (S62, FR-705)

`GET /student/me/insights?course_id=` (students only; lecturers/admins 403) in `app/routers/analytics.py` over
`app/services/analytics/insights.py`; read only, no schema change. There is no student parameter: the student is
the signed-in user's own `students` row, so no request can read another student's data. 403 when the course isn't one
the student is enrolled in (also for an unknown course); 422 without `course_id`. Optional `?from=&to=` (422 if
from > to). Quiz figures are the student's view: only released results (FR-616).

→ `{course_id, course_code, course_name, from_date, to_date, attendance` (S60 `AttendanceIndicator`),
`attendance_by_session: [{session_id, date, class_type, status}]` (closed sessions, excused included),
`engagement` (S60 `ParticipationIndicator`: own polls answered, named questions, reactions, quick answers, upvotes,
own confusion presses, per session; anonymous questions not counted, FR-713), `graded` (S60 `GradedQuizIndicator`,
released only), `games` (S60 `GameIndicator`), `topic_mastery: {graded: [TopicMastery], game: [TopicMastery]}`}`.
No matric no, name or student id in the reply. Every indicator carries `enough_data` (FR-706).
- **Student app (S67):** the Insights tab (`tab-insights`, replaces the old Participation placeholder) lists the
  student's courses from `GET /classes` (one chip per `course_id`) and shows this reply per course; a figure with
  `enough_data: false` reads "Not enough data yet" while its raw counts stay visible. E2E data:
  `backend/scripts/e2e_student_insights.py setup|teardown` (courses E2E067 with data, E2E068 without, for student4).

---

## What Module 8 can use from Module 6 (FR-820–FR-824)

| Needed | Function in `app/services/quiz_read.py` |
|---|---|
| whether a student has an active graded quiz attempt in a course (FR-820) | `has_active_graded_attempt` |
| a student's answers per question, with the topic, source and whether they were right (FR-821–FR-823) | `student_answers` |
| the whole class's answers, for lecturers (FR-824) | `course_answers` |

They are described under "Quiz read interface for Modules 7 and 8" above. Module 8 calls them since T109
(`app/services/kb/integrations.quiz_locked`, `app/services/kb/quiz_feedback.py`), always with `audience="student"`
for what a student sees, after checking enrolment / teaching (NFR-04):

| Endpoint | Who | Returns |
|---|---|---|
| `GET /student/assistant/courses/{course_id}/weak-topics` (FR-821, FR-822) | enrolled student | `{course_id, topics: [{topic, missed, answered, correct_rate, missed_questions, questions: [{quiz_id, quiz_title, question_id, question_text}], sections}]}` (`questions` are the `missed_questions` with their ids, for the explain endpoint); `[]` while a graded quiz of the course runs |
| `POST /student/assistant/courses/{course_id}/quizzes/{quiz_id}/questions/{question_id}/explain` (FR-823) | enrolled student | `{quiz_id, question_id, question_text, your_answer, correct_answer, content, citations, source_type}`; 404 unless it is the student's own released wrong answer; 423 during a graded quiz; 503 LLM down |
| `POST /student/assistant/youtube` (FR-812) | enrolled student | `{enabled, videos, keywords}` for a topic; 423 during a graded quiz of the course (FR-820) |
| `GET /lecturer/assistant/courses/{course_id}/most-missed` (FR-824) | the course's lecturer, admin | `{course_id, topics: [{topic, students_missed, students_answered, wrong_rate, sections}], questions: [{quiz_id, quiz_title, question_number, question_text, topic, correct_answer, wrong, answered, wrong_rate}]}`; only what at least 20% of the students who answered (never fewer than 3) missed; no names |

`sections` items have the citation fields (`n, material_id, title, section, location, location_type, location_start,
location_end, snippet, file_url`). A game answer counts half of a graded one for weak topics; pending answers count
neither way; questions without a topic are left out of the topic lists.

## App answers in the assistant chat (Module 8, FR-825 to FR-828)

On by default (`ASSISTANT_APP_ANSWERS_ENABLED=false` turns it off). No new endpoint and no schema change. When on:

- `POST /student/assistant/sessions/{id}/messages` and `POST /lecturer/assistant/sessions/{id}/messages` may return
  `source_type: "app"` with `payload: {"app": "help", "topic"}` or `{"app": "attendance", "report", "course", "period"}`
  (`"refused": "person" | "course"` for a refusal). `citations` is empty and `topic` is null. The user's message
  is saved with `source_type: "app"` too, so neither is sent to the LLM as history.
- `GET /student/assistant/courses` and `GET /lecturer/assistant/courses` items have `app_answers: bool` (the switch).

Reads Module 7's `rule_settings.for_course` (minimum attendance and absences in a row) and Module 3's
`attendance_read` / `attendance_stats`. The help texts are in `backend/app/services/kb/app_guide.py`: change an entry
there when its screen changes.
