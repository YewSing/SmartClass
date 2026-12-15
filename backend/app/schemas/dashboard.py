"""Student and lecturer dashboard shapes (FR-201, FR-202) — S18.

Fields from M5/M6/M7 (`live_activity`, `participation`, `quizzes`, `at_risk_alerts`) are filled by S80;
`live_activity` and `participation` are null when there is nothing to show.
"""
from datetime import date, datetime
from typing import Any, Optional

from pydantic import BaseModel

from app.schemas.notification import NotificationOut


class TodayClassOut(BaseModel):
    occurrence_id: int
    course_id: int
    course_code: str
    course_name: str
    class_type: str                     # LECTURE | TUTORIAL
    class_label: Optional[str]
    room: Optional[str]
    start_time: Optional[str]           # "HH:MM" (MYT): the session's start, else the weekly slot
    end_time: Optional[str]
    session_id: Optional[int]           # today's attendance session, or null before it opens
    session_status: Optional[str]       # open | closed | needs_confirmation | null


class StudentTodayClassOut(TodayClassOut):
    # present | late | excused | absent | not_recorded (session open, not yet seen) | null (no session)
    attendance_status: Optional[str]


class CourseRateOut(BaseModel):
    course_id: int
    course_code: str
    course_name: str
    present: int
    late: int
    excused: int
    absent: int
    closed_sessions: int
    rate: Optional[float]               # 0-100, 1 decimal; null when nothing counts (FR-308)


class MoodleItemsOut(BaseModel):
    # S16 snapshot items (course, title, date, link) plus `new` and `notification_id` (unread SPeCTRUM notification)
    announcements: list[dict[str, Any]]
    deadlines: list[dict[str, Any]]
    refreshed_at: Optional[datetime]     # null = never refreshed (no Moodle login yet)


class StudentDashboardOut(BaseModel):
    date: date                           # today (MYT)
    today_classes: list[StudentTodayClassOut]
    attendance_rates: list[CourseRateOut]
    moodle: MoodleItemsOut
    priority_notifications: list[NotificationOut]
    unread_count: int
    # Open poll / quick question of today's live classes: [{session_id, course_code,
    # poll: {id, question, voted} | null, quick_question: {id, prompt, answered} | null}] or null
    live_activity: Optional[Any] = None


class AttendanceOverviewOut(BaseModel):
    session_id: int
    occurrence_id: int
    course_id: int
    course_code: str
    course_name: str
    class_type: str
    class_label: Optional[str]
    session_status: str                  # open (current) | closed (latest)
    date: Optional[date]
    starts_at: Optional[datetime]
    enrolled: int
    present: int
    late: int
    excused: int
    absent: int
    not_recorded: int                    # open session only: enrolled students not seen yet
    rate: Optional[float]                # closed session only: (present+late)/(enrolled-excused)


class LecturerDashboardOut(BaseModel):
    date: date
    today_classes: list[TodayClassOut]
    attendance_overview: Optional[AttendanceOverviewOut]   # null = no open or closed session yet
    priority_notifications: list[NotificationOut]
    unread_count: int
    # The overview session's interaction totals: {session_id, course_code, expected, participants, questions,
    # poll_answers, quick_answers, reactions, confusion}; null without an overview session
    participation: Optional[Any] = None
    # {running: [{quiz_id, title, course_code, type, state (open | live), closes_at, submitted, expected}],
    #  recent: [{quiz_id, title, course_code, closed_at, takers, average}]} (graded quizzes closed in 14 days)
    quizzes: Optional[Any] = None
    # {students, courses: [{course_id, course_code, students}], newest: [{alert_id, course_id, course_code,
    #  student_name, rule, rule_label, raised_at}]}: open at-risk alerts of the lecturer's courses
    at_risk_alerts: Optional[Any] = None


class MoodleFileOut(BaseModel):
    name: str
    mimetype: Optional[str]
    size: int


class MoodleModuleOut(BaseModel):
    id: int                              # Moodle course module id
    name: str
    type: str                            # Moodle modname: resource, forum, assign, url, label, ...
    description: str                     # plain text, may be empty
    url: Optional[str]                   # the module in SPeCTRUM
    file: Optional[MoodleFileOut]        # File resources: open via .../moodle/files/{id}


class MoodleSectionOut(BaseModel):
    id: int
    number: int
    name: str
    summary: str                         # plain text, may be empty
    modules: list[MoodleModuleOut]


class MoodleCourseOut(BaseModel):
    course_id: int                       # SmartClass course id
    course_code: str
    course_name: str
    moodle_url: str
    sections: list[MoodleSectionOut]
