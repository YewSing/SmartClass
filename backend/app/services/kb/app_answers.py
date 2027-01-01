"""Answers about the app itself inside the assistant chat (FR-825 to FR-828). Read-only.

On unless ASSISTANT_APP_ANSWERS_ENABLED=false. Flow for one question:
1. word check   - plain code; a question with no app or attendance word goes straight to the course answer
2. mask         - names and matric numbers of students are replaced before anything is sent
3. sort         - one short LLM call that returns only labels (kind, guide topic, report, course, period)
4. check + read - the user comes from the chat's owner, courses from their enrolment or teaching
5. answer       - fixed guide text or a template filled from the attendance services

The LLM never writes, sees or changes an answer here, so a wrongly sorted question can at worst show guide
text or the user's own attendance. That is what keeps course help locked during a graded quiz (FR-820).
Anything unsure, malformed, slow or failed returns None: the caller gives today's course answer.
"""
import asyncio
import logging
import re
from dataclasses import dataclass
from datetime import date, timedelta
from difflib import get_close_matches
from typing import Literal

from pydantic import BaseModel, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.timezone import now_myt
from app.models.ai_chat import ChatMessage, ChatSession
from app.models.class_ import ClassOccurrence, Course, Enrollment
from app.models.user import Student, User
from app.services import attendance_read
from app.services.analytics import rule_settings
from app.services.attendance_stats import StatusCounts, student_course_history
from app.services.kb import llm
from app.services.kb.app_guide import NOT_COVERED, NOT_COVERED_HINT, guide_for

log = logging.getLogger(__name__)

SOURCE_APP = "app"
HELP, ATTENDANCE = "help", "attendance"

SORT_MAX_TOKENS = 1000         # thinking models spend part of it on hidden reasoning; the labels need ~60
RECENT_CLASSES = 5
MAX_ROWS = 15                  # students or classes listed in one answer

OTHER_PERSON = ("I can only show your own attendance, not another student's or the class's. "
                "Ask me about yours, for example \"What's my attendance?\"")
OTHER_COURSE = {
    "student": "I can only show attendance for courses you're enrolled in.",
    "lecturer": "I can only show attendance for courses you teach.",
}


# ── 1. word check ─────────────────────────────────────────────────────────────

# On their own, these words suggest a question about the app or attendance
_STRONG = {
    "attendance", "attend", "attended", "attending", "absent", "absence", "absences", "absentee", "app", "smartclass",
    "notification", "notifications", "announcement", "announcements", "spectrum", "moodle", "selfie", "enrolment",
    "enrollment", "logout", "signout", "analytics", "flashcards",
}
# These are also ordinary course words, so they count only together with a cue
_WEAK = {
    "class", "classes", "session", "sessions", "missed", "miss", "missing", "skip", "skipped", "skipping", "late",
    "present", "excused", "marked", "extend", "extending", "start", "end", "close", "cancel", "cancelled", "quiz",
    "quizzes", "marks", "mark", "grade", "grades", "score", "scores", "result", "results", "risk", "face", "camera",
    "recognised", "recognized", "enrol", "enroll", "register", "report", "export", "download", "schedule", "timetable",
    "room", "page", "screen", "button", "tab", "menu", "password", "login", "sign", "log", "insights", "progress",
    "materials", "sync", "history", "chat", "chats", "poll", "polls", "summary", "practice", "students", "student",
    "status", "consent", "deadline", "deadlines", "language", "profile", "draft", "publish", "release",
}
_CUE = re.compile(r"\b(i|my|me|im|i'm|we|who|whos|who's|where|show|list|which students|how (do|can|to)|can (i|you))\b")
_FUZZY = sorted(w for w in _STRONG if len(w) >= 6 and w != "analytics")   # too close to "analysis"
_WORD = re.compile(r"[a-z']+")
# Words that are clearly about the app itself: only then may an uncovered help question be answered "not covered"
_APP_ITSELF = re.compile(r"\b(app|smartclass|button|screen|tab|menu|notifications?|password|logout|sign (in|out)|"
                         r"log (in|out))\b")


def might_be_about_app(question: str) -> bool:
    """Cheap filter that keeps ordinary course questions free of the extra LLM call."""
    text = question.lower().replace("’", "'")
    words = _WORD.findall(text)
    if any(w in _STRONG for w in words):
        return True
    if any(len(w) >= 6 and get_close_matches(w, _FUZZY, n=1, cutoff=0.85) for w in words):
        return True   # "attendence", "notificatons"
    if not _CUE.search(text):
        return False
    return any(w in _WEAK or (len(w) >= 5 and get_close_matches(w, _WEAK, n=1, cutoff=0.83)) for w in words)


# ── 2. masking ────────────────────────────────────────────────────────────────

_MATRIC = re.compile(r"\b(?:\d{8}|[A-Za-z]{1,3}\d{6,8})\b")
# Parts of names that are ordinary words here: hidden only as part of a full name or before "'s"
_COMMON = {
    "bin", "binti", "student", "students", "test", "user", "one", "two", "three", "four", "five", "class",
    "may", "how", "the", "and", "for", "are", "can", "has", "who", "why", "late", "low", "app", "rate", "miss",
    "you", "not", "any", "all", "week", "april", "june", "see", "way",
}
# Ordinary words too, but a name when written with a capital inside a sentence ("Is Mark late?")
_COMMON_OR_NAME = {"mark", "will", "hope", "long"}
# What may stand before "'s" without being a person ("April's" may be one, so it is hidden)
_NOT_A_PERSON = _COMMON - {"may", "april", "june"} | {
    "what", "where", "when", "that", "this", "there", "here", "it", "he", "she", "let", "today", "yesterday",
    "tomorrow", "month", "semester", "year", "lecture", "tutorial", "lab", "course", "quiz", "lecturer", "teacher",
    "smartclass", "moodle", "spectrum", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
}
_POSSESSIVE = re.compile(r"\b([A-Za-z]{2,})'s\b")


def mask_people(question: str, own_name: str | None, other_names: list[str], own_matric: str | None = None) -> str:
    """The question with students' names and matric numbers replaced by [student] (or [me] for the asker).

    Covers the names it is given in full or in part, also with an "s" ("aminahs"), and whatever other name
    stands before "'s". A name of somebody outside the asker's courses without "'s" can't be recognised.
    """
    def swap(text: str, needle: str, to: str, exact: bool = False) -> str:
        return re.sub(rf"(?<!\w){re.escape(needle)}(?:('?s)(?!\w)|(?!\w))", lambda m: to + ("'s" if m.group(1) else ""),
                      text, flags=0 if exact else re.IGNORECASE)

    def swap_parts(text: str, name: str, to: str) -> str:
        for word in re.findall(r"[^\W\d_]+", name):
            low = word.lower()
            if low in _COMMON:
                continue
            if len(word) == 2 or low in _COMMON_OR_NAME:      # "Ng", "Mark": only with its capital, not first
                first, _, rest = text.partition(" ")
                text = f"{first} {swap(rest, word.capitalize(), to, exact=True)}" if rest else text
            elif len(word) > 2:
                text = swap(text, word, to)
        return text

    text = question.replace("’", "'")
    text = _MATRIC.sub(lambda m: "[me]" if own_matric and m.group().lower() == own_matric.lower() else "[student]", text)
    for name in sorted(other_names, key=len, reverse=True):
        text = swap(text, name, "[student]")
    if own_name:
        text = swap_parts(swap(text, own_name, "[me]"), own_name, "[me]")
    for name in other_names:
        text = swap_parts(text, name, "[student]")
    return _POSSESSIVE.sub(lambda m: m.group() if m.group(1).lower() in _NOT_A_PERSON else "[student]'s", text)


# ── 3. sorting ────────────────────────────────────────────────────────────────

Period = Literal["all", "today", "this_week", "last_week", "this_month", "last_month"]
STUDENT_REPORTS = ("summary", "missed", "recent")
LECTURER_REPORTS = ("rate", "low", "streak")


class Sorted(BaseModel):
    """What the LLM may say about a question. Every field is a label; nothing here is shown to the user."""
    kind: Literal["course", "help", "attendance", "unsure"]
    topic: str = "none"
    report: str = "none"
    about: Literal["me", "class", "other_student"] = "me"
    course: str = "this"       # this | all | other | a listed course code
    period: Period = "all"

    @model_validator(mode="before")
    @classmethod
    def blank_means_default(cls, data):
        """The LLM leaves labels that don't apply empty, e.g. "about" for a help question."""
        return {k: v for k, v in data.items() if v not in ("", None)} if isinstance(data, dict) else data


SORT_PROMPT = """You sort one question typed into the SmartClass learning assistant. Do not answer it.
The user is a {role}. The chat is about the course {course}.
Their courses: {courses}

kind:
- "attendance": they want attendance figures or lists from SmartClass ({reports_about}).
- "help": they ask how to do something in the SmartClass app, or where something is in it.
- "course": anything about a subject, its concepts, exercises or materials, even if it contains words like
  attendance, class, session, page or schedule. Example: "How is attendance modelled in a database?" is "course".
- "unsure": you cannot tell. Prefer "unsure" to guessing.
{class_rule}
topic (only for "help"): the one matching id below, or "none" if no id covers it.
{topics}
report (only for "attendance"): {reports}
about (only for "attendance"): {about}
course: "this" (this course or class), a code from their courses if they mean that one, "all" for all their
  courses, "other" for a course that is not in their list. If they don't say, use "{default_course}".
period: "all" unless they name one of: today, this_week, last_week, this_month, last_month.
{previous}
[student] stands for a student's name and [me] for the user's own name.
Reply with a single JSON object only: {{"kind": "", "topic": "", "report": "", "about": "", "course": "", "period": ""}}"""

_ROLE_PROMPT = {
    "student": {
        "reports_about": "their own rate, counts, missed classes or recent classes",
        "class_rule": "\"Extending a class\" from a student is a programming question: \"course\".",
        "reports": "\"summary\" (rate or counts), \"missed\" (classes they missed), "
                   "\"recent\" (latest classes, or whether they were marked present)",
        "about": "\"me\", \"other_student\" for anyone else, \"class\" for the whole class",
        "default_course": "all",
    },
    "lecturer": {
        "reports_about": "a class's rate, students with low attendance, or students absent several times in a row",
        "class_rule": "\"How do I extend a class?\" means giving a running class more time: \"help\". Only wording "
                      "that is clearly about code (inheritance, extends, Java, subclass) is \"course\".\n"
                      "\"Who is at risk?\" is \"help\" with topic at_risk, not \"attendance\".",
        "reports": "\"rate\" (class attendance rate), \"low\" (students with low or poor attendance), "
                   "\"streak\" (students absent in a row, or who keep missing class)",
        "about": "\"class\", or \"other_student\" for one particular student",
        "default_course": "this",
    },
}


def sort_messages(role: str, course: Course, courses: list[Course], masked: str, previous: dict | None) -> list[dict]:
    topics = "\n".join(f"- {key}: {entry.about}" for key, entry in guide_for(role).items())
    before = ""
    if previous:   # labels only, so "and last week?" can be understood without sending any answer
        labels = ", ".join(f"{k} {v}" for k, v in previous.items() if k != "app" and v)
        before = (f"The previous question was about {previous.get('app')} ({labels}). A short follow-up such as "
                  "\"and last week?\" keeps those labels and changes only what it names.\n")
    system = SORT_PROMPT.format(
        role=role, course=f"{course.code} {course.name}", courses="; ".join(f"{c.code} {c.name}" for c in courses),
        topics=topics, previous=before, **_ROLE_PROMPT[role])
    return [{"role": "system", "content": system}, {"role": "user", "content": masked}]


async def sort_question(messages: list[dict]) -> Sorted | None:
    """None whenever the labels can't be trusted: provider down, too slow, or not the JSON asked for."""
    try:
        return await asyncio.wait_for(
            llm.chat_json(messages, max_tokens=SORT_MAX_TOKENS, temperature=0, retries=1,
                          validator=Sorted.model_validate),
            timeout=settings.ASSISTANT_SORT_TIMEOUT_SECONDS)
    except (llm.LLMUnavailable, asyncio.TimeoutError) as exc:   # not the builtin one on Python 3.10
        log.warning("app answers: sorting failed (%s), using the course answer", type(exc).__name__)
        return None


# ── 4. who is asking, and what they may see ───────────────────────────────────

@dataclass
class _Asker:
    role: str                  # student | lecturer
    owner_id: int              # students.id or lecturers.id
    courses: list[Course]      # enrolled or taught, by code
    name: str | None = None
    matric: str | None = None


async def _asker(db: AsyncSession, session: ChatSession) -> _Asker:
    """From the chat's owner (the signed-in user, checked by the router), never from the question."""
    query = select(Course).distinct().join(ClassOccurrence, ClassOccurrence.course_id == Course.id)
    if session.lecturer_id is not None:
        query = query.where(ClassOccurrence.lecturer_id == session.lecturer_id)
        courses = (await db.execute(query.order_by(Course.code))).scalars().all()
        return _Asker("lecturer", session.lecturer_id, list(courses))
    query = (query.join(Enrollment, Enrollment.occurrence_id == ClassOccurrence.id)
             .where(Enrollment.student_id == session.student_id))
    courses = (await db.execute(query.order_by(Course.code))).scalars().all()
    name, matric = (await db.execute(
        select(User.name, Student.matric_no).join(Student, Student.user_id == User.id)
        .where(Student.id == session.student_id))).one()
    return _Asker("student", session.student_id, list(courses), name, matric)


async def _other_students(db: AsyncSession, asker: _Asker) -> list[str]:
    """Names of the students in the asker's courses, to hide them from the LLM."""
    query = (select(User.name).distinct().join(Student, Student.user_id == User.id)
             .join(Enrollment, Enrollment.student_id == Student.id)
             .join(ClassOccurrence, ClassOccurrence.id == Enrollment.occurrence_id)
             .where(ClassOccurrence.course_id.in_([c.id for c in asker.courses])))
    if asker.role == "student":
        query = query.where(Student.id != asker.owner_id)
    return list((await db.execute(query)).scalars().all())


_COURSE_CODE = re.compile(r"\b([A-Za-z]{2,4})(\s?)(\d{3,4})\b")
# Words that stand before a year or number without being a course code
_NOT_A_CODE = {"SEM", "YEAR", "IN", "OF", "ON", "AT", "TO", "FOR", "FROM", "BY", "ROOM", "WEEK", "THE", "JAN", "FEB",
               "MAR", "APR", "MAY", "JUN", "JULY", "JUNE", "JUL", "AUG", "SEP", "SEPT", "OCT", "NOV", "DEC"}


def pick_courses(question: str, wanted: str, current: Course, courses: list[Course]) -> list[Course] | None:
    """The courses to answer for, all of them the asker's own. None = a course that isn't theirs."""
    by_code = {c.code.upper(): c for c in courses}
    own_letters = {re.sub(r"\d.*", "", code) for code in by_code}
    known: list[Course] = []
    for m in _COURSE_CODE.finditer(question):       # codes the user typed win over the LLM's reading
        letters, code = m.group(1).upper(), (m.group(1) + m.group(3)).upper()
        if code in by_code:
            known += [by_code[code]] if by_code[code] not in known else []
        elif letters not in _NOT_A_CODE and (not m.group(2) or m.group(1).isupper() or letters in own_letters):
            return None                             # "wif3005", "WIF 3005"
    if known:
        return known
    wanted = wanted.strip().upper()
    if wanted == "OTHER":
        return None
    if wanted == "ALL":
        return courses
    if wanted in ("THIS", "", "NONE"):
        return [current]
    return [by_code[wanted]] if wanted in by_code else None


def period_range(period: str, today: date) -> tuple[date | None, date | None]:
    monday = today - timedelta(days=today.weekday())
    first = today.replace(day=1)
    if period == "today":
        return today, today
    if period == "this_week":
        return monday, monday + timedelta(days=6)
    if period == "last_week":
        return monday - timedelta(days=7), monday - timedelta(days=1)
    if period == "this_month":
        return first, (first + timedelta(days=31)).replace(day=1) - timedelta(days=1)
    if period == "last_month":
        end = first - timedelta(days=1)
        return end.replace(day=1), end
    return None, None


# ── 5. templates ──────────────────────────────────────────────────────────────

STATUS_LABEL = {"present": "Present", "late": "Late", "excused": "Excused", "absent": "Absent",
                "not_recorded": "Not yet recorded"}
_DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_EACH_CLASS = "Open **Attendance** to see each class."


def _day(d: date | None) -> str:
    return f"{_DAYS[d.weekday()]} {d.day} {_MONTHS[d.month - 1]}" if d else "No date"


def _pct(rate: float) -> str:
    return f"{rate:g}%"        # the services round to 1 decimal, like the Attendance and Analytics pages


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _more(total: int) -> str:
    return f"\n- and {total - MAX_ROWS} more" if total > MAX_ROWS else ""


def _rate_line(c: StatusCounts) -> str:
    if c.rate is None:
        return "no finished classes yet" if c.closed_sessions == 0 else "all finished classes were excused"
    return f"{_pct(c.rate)}, {c.attended} of {_plural(c.counted_sessions, 'class', 'classes')} attended"


def _class_row(s: dict) -> str:
    kind = s["class_label"] or ("Tutorial" if s["class_type"] == "TUTORIAL" else "Lecture")
    return f"- {_day(s['date'])}, {kind}: {STATUS_LABEL.get(s['status'], s['status'])}"


async def student_attendance(db: AsyncSession, student_id: int, course_ids: list[int], report: str, period: str,
                             today: date) -> str:
    """One student's own attendance, from the same service as their Attendance page (FR-308)."""
    history = {c["course_id"]: c for c in await student_course_history(db, student_id)}
    chosen = [history[i] for i in course_ids if i in history]
    if not chosen:
        return "You are not enrolled in any course yet."
    start, end = period_range(period, today)
    within = "" if start is None else f" {period.replace('_', ' ')}"

    def in_period(s: dict) -> bool:
        return start is None or (s["date"] is not None and start <= s["date"] <= end)

    if report == "summary" and start is None:
        lines = []
        for c in chosen:
            n: StatusCounts = c["counts"]
            line = f"**{c['course_code']}**: {_rate_line(n)}"
            if n.closed_sessions:
                line += f" (present {n.present}, late {n.late}, excused {n.excused}, absent {n.absent})"
            lines.append(line)
        body = lines[0] + "." if len(lines) == 1 else "\n".join(f"- {x}" for x in lines)
        return f"{body}\n\nLate counts as attended; excused classes are left out. {_EACH_CLASS}"

    blocks = []
    for c in chosen:
        code = c["course_code"]
        rows = [s for s in c["sessions"] if in_period(s)]                      # newest first
        if report == "missed":
            rows = [s for s in rows if s["status"] == "absent"]
            if not rows:
                blocks.append(f"**{code}**: no missed classes{within}.")
                continue
            head = f"**{code}**: you missed {_plural(len(rows), 'class', 'classes')}{within}."
        else:
            if start is None:
                rows = rows[:RECENT_CLASSES]
            if not rows:
                blocks.append(f"**{code}**: no classes{within or ' yet'}.")
                continue
            head = f"**{code}**, {'your latest classes' if start is None else within.strip()}:"
        blocks.append("\n".join([head, *(_class_row(s) for s in rows[:MAX_ROWS])]) + _more(len(rows)))
    if start is not None and report != "missed":   # the page's rate is always the whole course's
        blocks.append("Rate for the whole course: "
                      + "; ".join(f"{c['course_code']} {_rate_line(c['counts'])}" for c in chosen) + ".")
    blocks.append(_EACH_CLASS)
    return "\n\n".join(blocks)


async def lecturer_attendance(db: AsyncSession, courses: list[Course], report: str, period: str, today: date) -> str:
    """A course's attendance, from the services and thresholds its Analytics page uses (FR-312, FR-709)."""
    start, end = period_range(period, today)
    within = "" if start is None else f" {period.replace('_', ' ')}"
    blocks = []
    for course in courses:
        rs = await rule_settings.for_course(db, course.id)
        if report == "streak":           # always up to the latest class, so a period doesn't apply
            n = rs.consecutive_absences
            rows = await attendance_read.consecutive_absences(db, course.id, min_current=n)
            in_a_row = f"{_plural(n, 'class', 'classes')} or more in a row"
            if not rows:
                blocks.append(f"**{course.code}**: nobody has missed the last {in_a_row}.")
                continue
            lines = [f"- {r.name} ({r.matric_no}): {r.current} in a row" for r in rows[:MAX_ROWS]]
            head = f"**{course.code}**: {_plural(len(rows), 'student has', 'students have')} missed the last {in_a_row}."
            blocks.append("\n".join([head, *lines]) + _more(len(rows)))
            continue

        rates = await attendance_read.course_rates(db, course.id, start, end)
        if not any(r.closed_sessions for r in rates):
            blocks.append(f"**{course.code}**: no finished classes{within or ' yet'}.")
            continue
        if report == "low":
            low = sorted((r for r in rates if r.rate is not None and r.rate < rs.min_attendance),
                         key=lambda r: (r.rate, r.matric_no))
            limit = _pct(rs.min_attendance)
            if not low:
                blocks.append(f"**{course.code}**: no student is below {limit}{within}.")
                continue
            lines = [f"- {r.name} ({r.matric_no}): {_pct(r.rate)}, {r.present + r.late} of {r.counted_sessions}"
                     for r in low[:MAX_ROWS]]
            head = f"**{course.code}**: {_plural(len(low), 'student is', 'students are')} below {limit}{within}."
            blocks.append("\n".join([head, *lines]) + _more(len(low)))
            continue
        total = StatusCounts(present=sum(r.present for r in rates), late=sum(r.late for r in rates),
                             excused=sum(r.excused for r in rates), absent=sum(r.absent for r in rates))
        held = len({r.session_id for r in await attendance_read.course_records(db, course.id, start, end)})
        if total.rate is None:
            blocks.append(f"**{course.code}**: all marks{within} are excused, so there is no rate.")
        else:
            blocks.append(f"**{course.code}**: {_pct(total.rate)} attendance over "
                          f"{_plural(held, 'finished class', 'finished classes')}{within}.")
    page = {"rate": "Attendance", "low": "Students"}.get(report)
    blocks.append(f"Open **Analytics > {page}** for more." if page else "Open **Analytics > Attendance** for more.")
    return "\n\n".join(blocks)


# ── entry point ───────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class AppAnswer:
    content: str
    payload: dict              # {"app": "help" | "attendance", ...labels}; no figures or names


async def _previous(db: AsyncSession, session_id: int) -> dict | None:
    """The labels of the chat's last answer, if that was an app answer (for "and last week?")."""
    last = (await db.execute(
        select(ChatMessage).where(ChatMessage.session_id == session_id, ChatMessage.role == "assistant")
        .order_by(ChatMessage.id.desc()).limit(1))).scalar_one_or_none()
    return last.payload if last and last.source_type == SOURCE_APP else None


async def try_app_answer(db: AsyncSession, session: ChatSession, course: Course, question: str) -> AppAnswer | None:
    """The app answer to a question, or None when it should get the normal course answer."""
    if not settings.ASSISTANT_APP_ANSWERS_ENABLED:
        return None
    previous = await _previous(db, session.id)
    if not previous and not might_be_about_app(question):
        return None

    asker = await _asker(db, session)
    masked = mask_people(question, asker.name, await _other_students(db, asker), asker.matric)
    s = await sort_question(sort_messages(asker.role, course, asker.courses, masked, previous))
    if s is None or s.kind in ("course", "unsure"):
        return None

    if s.kind == HELP:
        entry = guide_for(asker.role).get(s.topic)
        if entry:
            return AppAnswer(entry.text, {"app": HELP, "topic": s.topic})
        if s.topic == "none" and _APP_ITSELF.search(question.lower()):
            return AppAnswer(NOT_COVERED + NOT_COVERED_HINT[asker.role], {"app": HELP, "topic": "none"})
        return None            # not clearly about the app: the course answer is the safer one

    if asker.role == "student":
        if s.about != "me" or "[student]" in masked:
            return AppAnswer(OTHER_PERSON, {"app": ATTENDANCE, "refused": "person"})
        if s.report not in STUDENT_REPORTS:
            return None
    else:
        if s.about == "other_student" or "[student]" in masked:
            return AppAnswer(guide_for("lecturer")["one_student"].text, {"app": HELP, "topic": "one_student"})
        if s.report not in LECTURER_REPORTS:
            return None

    courses = pick_courses(question, s.course, course, asker.courses)
    if courses is None:
        return AppAnswer(OTHER_COURSE[asker.role], {"app": ATTENDANCE, "refused": "course"})
    today = now_myt().date()
    if asker.role == "student":
        content = await student_attendance(db, asker.owner_id, [c.id for c in courses], s.report, s.period, today)
    else:
        content = await lecturer_attendance(db, courses, s.report, s.period, today)
    label = "all" if len(courses) > 1 else courses[0].code
    return AppAnswer(content, {"app": ATTENDANCE, "report": s.report, "course": label, "period": s.period})
