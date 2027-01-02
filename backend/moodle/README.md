# Local Moodle (SPeCTRUM simulation)

A local Moodle 4.5 (Bitnami legacy images) standing in for UM SPeCTRUM so SmartClass can call the Moodle web-service API.
Separate from the app DB in `../docker-compose.yml`.

## Start

```bash
cd backend/moodle
docker compose up -d          # first boot installs Moodle: ~3-5 min; wait for HTTP 200 on :8080/login/index.php
./scripts/setup.sh            # installs mod_attendance, web services, "smartclass" service, smartclass_svc user, token -> .env.moodle, branding
./scripts/seed.sh             # users, courses, enrolments, course materials (idempotent)
./scripts/seed.sh --dry-run   # users/courses only; does not list files
```

For a physical phone on the same Wi-Fi, Moodle must use a host/IP reachable from that phone,
not `localhost`. Set `MOODLE_HOST` to `<computer-lan-ip>:8080` in the Compose environment before
the first install. On an existing install, Moodle's `$CFG->wwwroot` in the persisted
`/bitnami/moodle/config.php` must use the same `http://<computer-lan-ip>:8080` URL. Both the
SmartClass backend's `MOODLE_URL` and `MOODLE_PUBLIC_URL` must match Moodle's canonical host;
otherwise Moodle may return `requirecorrectaccess`, which is not a bad-password error. Phone and
computer must share Wi-Fi, and the computer firewall must allow inbound TCP 8080 on the private network.

Run the scripts from Git Bash. They `docker exec -u daemon` into `smartclass-moodle-moodle-1`.
Always run PHP as `daemon` (Apache's user). Running as root creates root-owned files in moodledata and Moodle then fails with
`invaliddatarootpermissions` / HTTP 500. If that happens: `docker exec -u 0 smartclass-moodle-moodle-1 chown -R daemon:daemon /bitnami/moodledata`.

Reset only this stack: `docker compose down -v` (removes the three `smartclass-moodle_*` volumes; never touches `backend_pgdata`).

## Accounts

| Role | Username | Password |
|---|---|---|
| Admin | admin | Admin123! |
| Lecturer | lecturer1 (WIF3001, WIF3004), lecturer2 (WIA2005) | Lecturer123! |
| Test lecturer | devlecturer (WIA0000, always open; the same password also works in the browser's local sign-in) | DevTest@1234 |
| Student | student1..student8 (all also in WIA0000), matric 23004901..23004908 | Student123! |

Enrolments: see `seed_config.json`. Moodle UI: http://localhost:8080

Profile data comes from Moodle (FR-107): `idnumber` = matric/staff number, `department` = faculty
(students) or department (lecturers), and the custom profile fields `programme` and `yearsem`
(category "Student record"). Re-running `seed.sh` updates them on existing users; SmartClass picks
them up on the next login or full sync.

**Personal test accounts** (e.g. your own name + real matric number, to test face enrolment with
your real matric card) go in `seed_config.local.json` next to `seed_config.json`, same
`users`/`enrolments` shape. It is git-ignored and never committed; `seed.sh` adds it when present.

## Token / API

`setup.sh` writes `backend/moodle/.env.moodle` (git-ignored):
`MOODLE_URL=http://localhost:8080` and `MOODLE_TOKEN=<smartclass_svc token>`. Copy them into `backend/.env`.

The service `smartclass` exposes: `core_webservice_get_site_info`, `core_enrol_get_users_courses`, `core_enrol_get_enrolled_users`,
`core_course_get_contents`, `core_course_get_courses_by_field`, `core_user_get_users_by_field`,
`mod_attendance_add_session`, `mod_attendance_remove_session`, `mod_attendance_get_session`,
`mod_attendance_get_sessions`, `mod_attendance_update_user_status`.

A student token (what a student login would yield):

```bash
curl -s http://localhost:8080/login/token.php -d username=student1 --data-urlencode 'password=Student123!' -d service=smartclass
curl -s http://localhost:8080/webservice/rest/server.php -d wstoken=$TOK -d wsfunction=core_enrol_get_users_courses -d userid=<id> -d moodlewsrestformat=json
curl -s http://localhost:8080/webservice/rest/server.php -d wstoken=$TOK -d wsfunction=core_course_get_contents -d courseid=<id> -d moodlewsrestformat=json
curl -L "<fileurl>&token=$TOK" -o file     # download a course file
```

## SmartClass browser sign-in handoff (local development only)

The browser's Moodle session is separate from the SmartClass login. The local `local_smartclass_sso`
plugin switches it to the Moodle user linked to the current SmartClass student/lecturer using a
60-second, signed, one-use ticket. It never sends Moodle passwords or the Moodle service token to
the browser.

1. Recreate the Moodle service so the plugin bind mount is present, then install it with Moodle's
   upgrade CLI:

   ```bash
   docker compose up -d moodle
   docker exec -u daemon smartclass-moodle-moodle-1 php /bitnami/moodle/admin/cli/upgrade.php --non-interactive
   ```

2. Generate one random key locally with `python -c "import secrets; print(secrets.token_hex(32))"`.
   Put it in `backend/.env` as `MOODLE_SSO_SECRET` and keep it private.
3. In Moodle, open **Site administration → Plugins → Local plugins → SmartClass SSO** and enter
   the exact same key in **SmartClass SSO signing secret**. If the browser field won't accept paste,
   set it from Git Bash instead; this reads the key without echoing it and sends it to Moodle over
   stdin rather than putting it in the command history:

   ```bash
   read -s -p "SmartClass SSO secret: " MOODLE_SSO_SECRET
   printf '\n'
   printf '%s' "$MOODLE_SSO_SECRET" | docker exec -i -u daemon smartclass-moodle-moodle-1 php -r 'define("CLI_SCRIPT", true); require "/bitnami/moodle/config.php"; set_config("secret", trim(stream_get_contents(STDIN)), "local_smartclass_sso");'
   unset MOODLE_SSO_SECRET
   ```

4. Restart the SmartClass backend and reload the app. A student/lecturer's Moodle link should now
   switch the browser's Moodle session to that user's linked Moodle account.

Use this only with the local simulated Moodle. The shared key must be stored outside source control.
Do not configure this plugin or its development key on real SPeCTRUM; production identity must use
UM-approved Microsoft 365 SSO.

## Attendance plugin

The [mod_attendance](https://github.com/danmarsden/moodle-mod_attendance) plugin is pinned to
`MOODLE_405_STABLE`, commit `7985321`, version `2024082404`. `install_attendance.php` downloads it
inside the container (needs internet on the first run) and `setup.sh` then runs Moodle's upgrade.
Each seeded course gets one activity named "Attendance" in section 0; it starts with the plugin's
default statuses P/A/L/E. Student self-marking is off (site setting `attendance/studentscanmark`
and `studentscanmark_default` are 0, and `add_session` never enables it).

To find a course's activity: `core_course_get_contents` → the module with `modname == "attendance"`;
its `instance` is the `attendanceid` the `mod_attendance_*` functions take.

## Materials seeding

`seed_config.json` lists each course's `source_folder` (under the materials root mounted read-only at `/materials`; override the host path with `MATERIALS_ROOT`).
Only `pdf`, `pptx`, `docx` are uploaded. Legacy `.doc/.ppt`, dotfiles, `venv`/`node_modules` are skipped.
`default_exclude` and each course's `exclude` globs filter out assignments, group projects, labs, PYQs and personal submissions.
Section placement follows "Week N" in the path or filename. Re-running skips files already present. Skip reasons are printed.

## Notes

- Moodle has no mail server in the container; the seed script sets `noemailever`.
- Images: `bitnamilegacy/moodle:4.5`, `bitnamilegacy/mariadb:11.4`.
