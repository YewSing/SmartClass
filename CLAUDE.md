# SmartClass — Claude Code Guide

## Project Overview
SmartClass is a classroom management system for UM (Universiti Malaya): Moodle-based login, face recognition attendance (Raspberry Pi at the entrance), attendance management synced to Moodle, and an AI learning assistant over course materials. It has two React Native apps (lecturer, student); the lecturer app also runs in a browser via Expo web, where administrators get a small admin area. A local Moodle (`backend/moodle/`) simulates UM SPeCTRUM. Scope is defined by `docs/private/PROJECT PROPOSAL PAPER.pdf` (local only, git-ignored) (8 modules); IoT environment control and desk projection were dropped.

**Web direction (decided 2026-11-09):** lecturers also use the lecturer app in a browser (same Expo code via Expo web). Administrators stay as a small role with a few web-only screens inside that app (accounts, Moodle sync, devices, audit log). The old `frontend/admin` web dashboard was retired in T96 (2026-11-13).

## Repo Structure
```
SmartClass/
├── backend/
│   ├── app/            # FastAPI application (routers, models, schemas, services)
│   ├── alembic/        # DB migrations
│   ├── device_client/  # Camera device client (Pi / webcam): detect faces, send crops
│   ├── moodle/         # Local Moodle 4.5 simulating SPeCTRUM (own docker-compose)
│   ├── tests/          # pytest suite
│   ├── scripts/        # seed.py — admin, timetable, always-open test class; device_key.py; reset_to_moodle.py; kb_sync.py
│   └── docker-compose.yml
└── mobile/
    ├── lecturer/   # React Native (Expo) app for lecturers
    └── student/    # React Native (Expo) app for students
```

Each app has its own `package.json` and `node_modules`. The mobile apps use Expo SDK 54.

## Tech Stack
- **Mobile apps:** React Native + Expo SDK 54, React Navigation 6, AsyncStorage
- **Backend:** FastAPI + SQLAlchemy 2 async + asyncpg + PostgreSQL + pgvector
- **Auth:** JWT (python-jose) + bcrypt (passlib)
- **Face recognition:** InsightFace `buffalo_sc` (CPU)
- **Infra:** Docker Compose (postgres+pgvector)

## Running the Project

### Local Moodle (simulated SPeCTRUM)
```bash
cd backend/moodle
docker compose up -d       # first boot 3-5 min
./scripts/setup.sh         # first time: installs mod_attendance (needs internet), writes the token to .env.moodle
./scripts/seed.sh          # first time: users, courses, enrolments, materials
```
Copy `MOODLE_URL`/`MOODLE_TOKEN` from `backend/moodle/.env.moodle` into `backend/.env`. Details: `backend/moodle/README.md`.

### Backend
```bash
cd backend
docker compose up -d                              # start postgres+pgvector (port 5433)
pip install -r requirements.txt
alembic upgrade head
python scripts/seed.py                            # admin, timetable, always-open test class (safe to re-run)
uvicorn app.main:app --reload --host 0.0.0.0     # API at localhost:8000, also reachable from phone
```

> Use `--host 0.0.0.0` so the React Native app on a physical device can reach the backend over WiFi.

### Camera device client (separate terminal)
```bash
cd backend
python scripts/device_key.py CAM-TEST     # prints the seeded room's new key (copy it)
DEVICE_KEY=<key> python -m device_client --camera 0
```
The client detects faces locally and sends crops to `POST /device/faces`; the server recognises them (`backend/device_client/README.md`).

### Mobile Apps (React Native / Expo)
```bash
cd mobile/lecturer   # or mobile/student
cp .env.example .env          # then set EXPO_PUBLIC_API_URL=http://<your-laptop-ip>:8000
npm install --legacy-peer-deps
npm start                     # scan QR with Expo Go on your phone
```

Both phone and laptop must be on the same WiFi network.

## App-Specific Notes

### Student (`mobile/student/`)
- React Native app (Expo SDK 54), runs on physical Android/iOS via Expo Go
- Screens: Login, Home, CoursePage, Notifications, NotificationPrefs, LiveClass, MyQuestions, Attendance, AttSessionDetail, AttReportStatus, Quizzes, CourseQuizzes, QuizAttempt, QuizResult, QuizGame, Insights, Profile, FaceConsent, FaceEnrolment, FaceCapture, Assistant (one-screen AI chat with study tools), AssistantPdf, Flashcards, Practice
- Navigation: React Navigation 6 — bottom tabs + native stack per tab
- API base URL set via `EXPO_PUBLIC_API_URL` in `.env`

### Lecturer (`mobile/lecturer/`)
- React Native app (Expo SDK 54), runs on physical Android/iOS via Expo Go, and in a browser via Expo web
- Admin area (browser only, role `admin`): `AdminAccounts`, `AdminMoodleSync`, `AdminDevices`, `AdminAudit` screens; face-verification queue as the admin fallback
- Screens: Dashboard, ClassDetail, AttendanceSessions, AttendanceDetail, LecturerAssistant, LecturerAsk, BeforeClass, FaceVerification, Notifications, NotificationPrefs, LiveInteraction, InteractionSessions, InteractionSummary, QuizList, CourseQuizzes, CreateQuiz, QuizHost, QuizResults, QuizAttemptDetail, AnalyticsHome, AnalyticsStudent, Profile, Login
- Navigation: React Navigation 6 — bottom tabs + native stack per tab
- State in `src/context/LecturerContext.jsx`
- API base URL set via `EXPO_PUBLIC_API_URL` in `.env`

## Component Conventions
- `src/components/` — shared pieces (Toast, Modals, Badge, Topbar, MarkdownText; lecturer also SideNav for web)
- `src/screens/` — one file per screen
- `src/context/` app state · `src/services/` backend calls · `src/navigation/` tabs and stacks

## Project Documentation

All requirements and use case specs live in `docs/`. Read the relevant FRs/UCs before designing APIs, schemas, or backend logic.

```
docs/
├── requirements/
│   ├── functional-requirements.md      # FR-1xx (M1), FR-2xx (M2), FR-3xx (M3), FR-4xx (M4), FR-5xx (M5), FR-6xx (M6), FR-7xx (M7), FR-8xx (M8)
│   └── non-functional-requirements.md  # NFR-01–NFR-30, NFR-40–NFR-60 (all modules + system-wide, grouped by category)
├── product-walkthrough.md              # plain-language picture of the finished plan; Yew Sing's expectations
├── use-cases/
│   ├── UC-M1-user-management.md
│   ├── UC-M2-M5-M6-M7.md
│   ├── UC-M3-M4-attendance-face-recognition.md
│   └── UC-M8-ai-learning-assistant.md
└── archive/use-cases-fyp1/             # old FYP1 use cases (IoT, projection) — outdated, do not implement
```

**Module ownership (graded per person — never build the other person's module):**
- Modules 1, 3, 4, 8 → Yew Sing (User Mgmt, Attendance Mgmt, Face Recognition, AI Learning Assistant)
- Modules 2, 5, 6, 7 → Shino (Dashboard & Notifications, Classroom Interaction, AI Quiz, Learning Analytics)
- Where Yew Sing's modules need Shino's, build only the interface/stub described in the FR doc.
- Requests between the two are written in `docs/requests-for-shino.md` (read it after pulling `main`; reply in its Status line).

**Diagrams still to be created:** System Architecture, Module Diagram, Class Diagram, ERD, Activity Diagrams, Navigation Diagram, Wireframes.

## Commands
- Fast checks (what the Stop hook runs): `bash scripts/check.sh`
- Backend tests: `cd backend && python -m pytest -q` (markers: `db` needs docker postgres, `live` calls the real LLM, `moodle` needs the local Moodle up)
- Live LLM tests (Gemini free tier, rate-limited): `cd backend && python -m pytest -m live -q`
- Lint: `cd backend && ruff check .` · format: `ruff format <file>`
- Mobile E2E (Android emulator + Maestro): `bash scripts/e2e-mobile.sh <student|lecturer> <flow>` runs `mobile/<app>/e2e/<flow>.yaml`; boots AVD `Pixel_4_API_35` headless, starts backend + Expo, stops them on exit. Maestro installs into git-ignored `.tools/` if missing.
- Lecturer web E2E (Playwright): `cd mobile/lecturer && npm run e2e:web` (tests in `e2e-web/`; starts its own backend on :8001 with `LLM_FAKE=1` and Expo web on :8092; needs docker postgres + seed data + the local Moodle)

## Task Loop Rules (PLAN.md / PROGRESS.md)
Long jobs run as one task per fresh session. Start everything with `/run-plan [rounds]`, 5 tasks per run at most unless Yew Sing asks for more, so the work gets checked before more is built (it runs `scripts/run-tasks.sh` in the background, one fresh Opus session per task running `/next-task`, and reports at the end). The reviewer subagent runs on Sonnet.
- **Hybrid loop** (`SMARTCLASS_BUILDER=opencode bash scripts/run-tasks.sh <rounds> [turns]`): Opus plans each task with `/plan-task` into `.claude/plans/<task>.md`, OpenCode (`SMARTCLASS_OC_MODEL`, default `opencode-go/deepseek-v4.1-flash`) builds it, the Sonnet `reviewer` checks it (2 fix rounds), OpenCode commits. `[OPUS]` tasks, a stuck builder or a failed review fall back to Opus `/next-task`. Prompts: `scripts/opencode/`.
- **One task per session.** Pick the first unchecked task in `PLAN.md` whose dependencies are all `[x]` and which is not tagged `[HUMAN]`. No task below an unticked `[HUMAN] Checkpoint` may start. Never start a second task.
- A task is **DONE** only when: code written, tests written, `bash scripts/check.sh` passes, its "Done when" line is met, and the reviewer agent found no unresolved real problems.
- `[UI]` tasks are done only when their Maestro (mobile) or Playwright (lecturer web) flow passes. If the E2E setup is broken, mark the task `[~]` and explain in PROGRESS.md.
- **Never delete, skip or weaken a test to make it pass.** If a test looks wrong, leave it failing and write why in PROGRESS.md under "Blocked".
  `scripts/test_guard.py` (part of check.sh) fails the round if a test is removed or skipped, unless PROGRESS.md gets a `TEST-CHANGE: <test> - <why>` line; the reviewer judges the reason. Put skip logic for `live`/`moodle` tests in `conftest.py`, not in test files.
- If stuck after 3 genuine attempts at the same problem, write it under `## Blocked` in PROGRESS.md and stop.
- Changing a shared interface (API path/shape, DB schema, migration) must be noted in the PROGRESS.md entry. Every schema change needs an Alembic migration.
- Tests: normal tests never call Moodle or the LLM; they replay recorded real Gemini responses (`tests/fixtures/llm/`) or use mocks for error cases. Real-LLM tests carry `@pytest.mark.live`, use only the synthetic test course, and check structure/grounding, not exact wording. check.sh runs them automatically when a round changes `app/services/kb/` or prompts (see T82). Any new AI feature adds its cases to the live suite and records fixtures.
- Course materials and face/card images are never committed (copyright, PDPA). Test images are generated or use InsightFace's bundled sample images.
- Never read or print `backend/.env` or any secret. Never commit secrets.
- On Windows use the Bash tool (Git Bash) for commands, not PowerShell.
- Stay inside the task's scope; note follow-up ideas in PROGRESS.md under "Next" instead of doing them.

## Shino's Task Loop (plan-shino.md / progress-shino.md)
Shino's modules (M2, M5, M6, M7) have their own loop with the same rules as above, on files that never touch Yew Sing's:
- Task list `plan-shino.md` (tasks `Sxx`, read its Guardrails first), log `progress-shino.md` (`TEST-CHANGE:` lines go here).
- Start with `/shino-run-plan [rounds] [hybrid]` (5 rounds at most unless Shino asks for more). It runs `bash scripts/shino/run-tasks.sh` (one fresh Opus session per task running `/shino-next-task`; hybrid: `/shino-plan-task` + OpenCode with `scripts/shino/opencode/`). The reviewer is the `shino-reviewer` agent.
- Both loops share `.claude/.loop.lock` and the test DB, so only one runs at a time on a machine. `scripts/check.sh`, the Stop hook and `scripts/test_guard.py` are shared.

## Merging to main
Shino builds on `main` or her own branches, so only finished, checked work goes there.
1. Yew Sing says "prepare the merge" or runs `/prepare-merge`, or Claude suggests it at a milestone.
2. Claude runs the checks in `.claude/commands/prepare-merge.md`, fixes problems on the work branch, and resolves conflicts there if `main` has changed.
3. Claude opens the pull request from the Claude desktop app (its Create PR button), with a note for Shino as the description, then offers the app's Merge button. Yew Sing clicks Merge; Claude never merges or enables auto-merge. Outside the app, Claude gives the GitHub compare link instead.

Claude commits and pushes work branches freely, but never pushes to `main` or force-pushes (blocked in `.claude/settings.json`).

## WIP / Known Gaps
- See `PLAN.md` (task list) and `PROGRESS.md` (log). FRs marked Deferred depend on Module 6.
