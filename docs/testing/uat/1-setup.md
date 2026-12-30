# UAT setup (T99)

The plan: your laptop is the server. A free tunnel gives it a public HTTPS address, students install the Android app,
and the lecturer uses the lecturer app in a browser on your laptop.

| Choice | Why |
|---|---|
| Laptop + tunnel, not a VPS | No monthly cost, nothing to move, and face data stays on your laptop. The laptop must stay on and online during the session. |
| HTTPS address | NFR-07 asks for HTTPS between the apps, the Pi and the server in the UAT. |
| Android only for students | iPhones need a paid Apple account to install a test app. |

**Do this a few days before the session**, because the app build and the accounts can go wrong.

## 1. Agree the details

- [ ] Date, room, and about 60 to 90 minutes.
- [ ] Participants: at least 5 students with Android phones, and 1 lecturer (or someone playing the lecturer).
- [ ] Ask your supervisor whether the faculty needs ethics approval, because the UAT collects faces.
- [ ] Fill in the `[...]` parts of `2-participant-sheet.md` and share it with participants.
- [ ] From each student: full name and matric number **exactly as on the matric card**. Face enrolment compares both with the
      account, so the shared `student1` accounts fail that step. Ask them to bring the card.

## 2. Back up first

In Git Bash, from the `SmartClass` folder, with Docker running:

```bash
bash scripts/backup-data.sh
```

You should see `backup: ...` with a date and time. **Write that name down.** Restoring it after the UAT removes every
participant account and face at once.

## 3. Participant accounts

Create `backend/moodle/seed_config.local.json`. Git ignores this file; it holds real names, so never commit it.
If you already have one for your own account, add to it. One block per student, and one enrolment line per course:

```json
{
  "users": [
    {
      "username": "uat01",
      "password": "<a different one per person>",
      "firstname": "<name on card, first part>",
      "lastname": "<name on card, the rest>",
      "email": "uat01@example.com",
      "idnumber": "<matric number>",
      "department": "Faculty of Computer Science and Information Technology"
    }
  ],
  "enrolments": [
    { "course": "WIA0000", "username": "uat01", "role": "student" },
    { "course": "WIF3001", "username": "uat01", "role": "student" }
  ]
}
```

Moodle passwords need 8 or more characters, with a capital, a small letter, a number and a symbol. Then:

```bash
bash backend/moodle/scripts/seed.sh
```

You should see `create user: uat01` for each person.

Why two courses: **WIA0000** has a class open all day and the test camera, so it is used for attendance. **WIF3001** has the
course materials, so it is used for the AI assistant and quizzes.

| Person | Account | Used for |
|---|---|---|
| Students | `uat01`, `uat02`, ... | everything |
| Lecturer, attendance tasks | `devlecturer` | WIA0000 |
| Lecturer, AI and quiz tasks | `lecturer1` | WIF3001 |
| Administrator | the seeded admin account, in the browser | UAT-24 |

## 4. Close the known passwords

**Don't skip this.** This repository is public, so anyone can read the seeded passwords. Once the server has a public
address, they would work for a stranger too.

- [ ] Administrator: sign in to the lecturer app in the browser, **Accounts** → **Change my password**.
- [ ] `devlecturer`, `lecturer1`, `lecturer2` and `student1` to `student8`: open Moodle at `http://localhost:8080` as its admin →
      **Site administration** → **Users** → **Browse list of users**. Edit `devlecturer` and `lecturer1` and set a new
      password. **Suspend** the others.
- [ ] `devlecturer` also has a local SmartClass password, which still works after you change the one in Moodle, and no screen
      can change it. Clear the local passwords of all Moodle accounts (they sign in through Moodle anyway):

      ```bash
      docker exec backend-db-1 psql -U smartclass -c "UPDATE users SET password_hash = NULL WHERE email <> 'admin@um.edu.my' AND role <> 'admin'"
      ```

      After this, sign in as `devlecturer` through SPeCTRUM.
- [ ] `backend/.env` has its own long random `SECRET_KEY`. Make one with
      `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Without it, the server uses the default that is
      in the public code, and anyone could make a valid sign-in token.
- [ ] In the same file, set `LLM_RPM=60` if your AI provider allows it. The default of 10 requests a minute is shared by
      everyone, and one question uses about 2, so a group of students would wait in a queue.
- [ ] Don't open a tunnel for Moodle (port 8080). Only SmartClass (port 8000) needs one.

The automated tests use the old passwords, so run no E2E test until you have restored the backup (step 9).

## 5. The public address

Tailscale Funnel gives a fixed HTTPS address, which matters because the address is built into the app.

1. Make a free Tailscale account and install it on the laptop.
2. Start the backend as usual (Docker, Moodle, `alembic upgrade head`, then `uvicorn app.main:app --host 0.0.0.0`).
3. In another terminal:

   ```bash
   tailscale funnel 8000
   ```

   The first time, it prints a link to switch on HTTPS and Funnel. Open it and accept.
4. You should see an address such as `https://laptop.something.ts.net`. This is `UAT_URL` below.
5. On a phone with **WiFi off**, open `UAT_URL/health`. You should see `{"status":"ok"}`.

Stop it with Ctrl+C whenever you aren't testing. The address stays the same the next time.
If Funnel isn't offered on your account, tell Claude and we'll use another tunnel; the rest of this guide stays the same.

## 6. Build the student app

The Expo project belongs to **Shino's** Expo account (`shino-c`). Either she runs this, or she adds you to the project.
`google-services.json` must already be set up there (README, "Phone Push and Email Links").

```bash
cd mobile/student
npm install -g eas-cli
eas login
eas env:set --name EXPO_PUBLIC_API_URL --value UAT_URL --environment preview --visibility plaintext
eas env:list --environment preview
eas build --profile preview --platform android
```

The `.env` file on your laptop isn't used by this build, because it isn't in git. That is why the address is set
with `eas env:set`. When the build ends you get a link; opening it on an Android phone installs the app.

- [ ] Install it on your own phone, turn WiFi off, and sign in as `uat01`.

The lecturer app needs no build: use it in the browser on the laptop (`cd mobile/lecturer`, `npm start -- --go --port 8082`,
then press `w`), with `EXPO_PUBLIC_API_URL=http://localhost:8000` in its `.env`.

## 7. The camera

Run the device client as in `docs/pi-measurement.md`, with two differences: use `UAT_URL` as the server address, and copy the
new `device_client/` folder to the Pi first (it now runs at 10 frames per second by default). The camera then talks to the server over HTTPS as well. Put it at the door if you can; that also finishes T47.

## 8. Rehearse, then run it

- [ ] Do every task in `3-tasks-and-results.md` yourself once, on the built app, not Expo Go.
- [ ] Prepare a graded quiz in WIF3001 for UAT-06 and UAT-21.
- [ ] Make the Google Form (`form.gs`) and test it once.
- [ ] Laptop: charger in, sleep off, and a phone hotspot ready in case the room's WiFi blocks something.

Order on the day:

| Step | Tasks |
|---|---|
| 1. Welcome, consent, install the app | - |
| 2. Sign in and enrol faces | UAT-11 to UAT-13 |
| 3. Attendance | UAT-14 to UAT-18 |
| 4. Live class and quizzes | Shino's UAT-01 to UAT-10 |
| 5. AI assistant, then help from the quiz | UAT-19 to UAT-22 |
| 6. Google Form | - |
| 7. Withdraw consent, which also deletes their face data | UAT-23 |

Write what happens in `3-tasks-and-results.md` during the session, including failures and what people said.

## 9. Afterwards

- [ ] Stop the tunnel (Ctrl+C).
- [ ] Save your evidence: the form answers, the results table, screenshots without faces or names.
- [ ] Restore the backup from step 2: `bash scripts/restore-data.sh <name>`. This removes participant accounts, faces, chats and
      attendance, and brings the old passwords back. It also removes everything else made since the backup.
- [ ] Delete the participants from `seed_config.local.json`, and delete any backup made
      after they were added (in `smartclass-backups` in your home folder), because it holds their data too.
- [ ] Give Claude the results to fill in the reports and tick T99 and T107.
