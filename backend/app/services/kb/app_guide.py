"""The app guide behind "App help" answers in the assistant (FR-825).

Fixed text, written from the real screens. The LLM only picks an entry's id; the text below is shown
word for word, so a button or page can never be invented. When a screen changes, change its entry here.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class GuideEntry:
    about: str   # what the entry covers, for the sorting prompt
    text: str    # what the user reads


STUDENT_GUIDE: dict[str, GuideEntry] = {
    "report_attendance": GuideEntry(
        "the camera did not recognise me, report or fix a wrong or missing attendance mark",
        "**While the class is running:** open **Attendance**, tap the class under its course, then tap "
        "**Tell My Lecturer I'm Here**. Your lecturer checks and confirms it.\n\n"
        "**After the class has ended** the app can't send a report. Ask your lecturer; they can change your status."),
    "report_status": GuideEntry(
        "what happened to the 'I'm here' report I sent",
        "Open **Attendance** and tap the class under its course. Below the lecturer's name you see whether your lecturer has "
        "confirmed it."),
    "see_attendance": GuideEntry(
        "where to see my attendance, or filter it by course or date",
        "Open **Attendance**. Each course shows your rate and your counts; tap a course to see its classes. Use the "
        "course buttons and the dates at the top to filter the list."),
    "attendance_rules": GuideEntry(
        "how the attendance rate is worked out, whether late or excused counts",
        "Your rate is the classes you attended out of the finished classes that count. **Late** counts as attended. "
        "**Excused** classes are left out. A class still running isn't counted yet."),
    "face_enrolment": GuideEntry(
        "register or set up my face for attendance, or try again after a rejection",
        "Open **Profile > Face enrolment** and tap **Start enrolment**. After you agree to the face data notice, you "
        "take three selfies and a photo of your matric card. If it was rejected, the button says **Try again**."),
    "withdraw_face": GuideEntry(
        "delete my face data or withdraw consent",
        "Open **Profile > Face enrolment** and tap **Withdraw consent**. Your face data is deleted at once and the "
        "camera no longer takes your attendance. Your lecturer can still mark you present by hand."),
    "join_live_class": GuideEntry(
        "join a live class, vote in a poll, ask the lecturer a question or react",
        "While a class is running, open **Home** and tap **Join live class** under Today. There you can vote in "
        "polls, ask a question (also anonymously) and react."),
    "quizzes": GuideEntry(
        "find or take a quiz, see my quiz marks, results or feedback",
        "Quizzes and your marks are in the **Quiz** tab. Under **Your courses**, tap a course and then a quiz. Marks "
        "and answers show once your lecturer has released them."),
    "quiz_help": GuideEntry(
        "see topics I got wrong in quizzes and why",
        "Open **Assistant** and start a new chat. If your lecturer has released quiz results with topics to go over, "
        "a **Review** card shows under the course name. Tap it."),
    "insights": GuideEntry(
        "see my own progress, scores over time or topic mastery",
        "Open **Insights**. It shows your progress per course: attendance, engagement in class, graded quizzes, "
        "class games and topic mastery."),
    "notifications": GuideEntry(
        "read notifications or change which ones I get",
        "Tap the bell on **Home** to read your notifications. To choose what you get, open **Notification settings** "
        "from that page."),
    "course_page": GuideEntry(
        "find a course's materials, announcements or deadlines from SPeCTRUM",
        "Open **Home**. **Latest announcements** and **Upcoming deadlines** are there. Under **My Courses**, tap a "
        "course to see its SPeCTRUM page with the materials."),
    "study_tools": GuideEntry(
        "make a summary, flashcards or practice questions",
        "Open **Assistant**, tap the study tools icon at the top right and choose **Summarise**, **Flashcards** or "
        "**Practice**. Then type a topic."),
    "chat_history": GuideEntry(
        "find, rename or delete old assistant chats",
        "Open **Assistant** and tap the clock icon at the top left. Tap a chat to open it, or long-press it to rename "
        "or delete it."),
    "sign_out": GuideEntry(
        "sign out or log out of the app",
        "Open **Profile** and tap **Sign Out** at the bottom."),
}

LECTURER_GUIDE: dict[str, GuideEntry] = {
    "extend_class": GuideEntry(
        "give a running class session more time (not extending a class in programming)",
        "While the class is running, open **Home** and tap **+15 min** on its card. The same button is on the class's "
        "page under **Attendance**. Tap it again for more time."),
    "end_class": GuideEntry(
        "end or close a running class session early",
        "Open **Home** and tap **End class** on the running class, then **End now**. Anyone not recorded is marked "
        "Absent and the marks are sent to SPeCTRUM."),
    "start_class": GuideEntry(
        "start or open a class session now",
        "Open **Home**, tap the class under **My classes**, then tap **Start now**. Classes with a weekly schedule "
        "open by themselves."),
    "weekly_schedule": GuideEntry(
        "change a class's weekly day, time or room",
        "Open **Home**, tap the class under **My classes**, then tap **Edit** next to Weekly schedule."),
    "change_status": GuideEntry(
        "correct a student's attendance, mark someone present, late, excused or absent by hand",
        "Open **Attendance**, tap the class under its course, then tap the student and choose the new status. You can "
        "add a reason."),
    "attendance_flags": GuideEntry(
        "deal with students who say they are here but were not recognised",
        "Open **Attendance** and tap the class under its course. Under **Says they're here**, tap **Confirm** if the "
        "student is in the room, or **Reject** with a reason."),
    "class_not_held": GuideEntry(
        "say that a class was cancelled or not held",
        "If the app asks **Was this class held?**, open **Attendance**, tap that class under its course and choose "
        "**Not held** or **It was held**."),
    "see_attendance": GuideEntry(
        "where to see attendance lists or the class rate",
        "Open **Attendance**. Each course lists its classes with their rates; tap a course to open it, or filter by "
        "course and date. For rates over time, open **Analytics > Attendance**."),
    "export_attendance": GuideEntry(
        "download or export attendance",
        "For one finished class, open **Attendance**, tap the class under its course and tap **Export**. For a whole "
        "course, open **Analytics** and tap **Export**."),
    "at_risk": GuideEntry(
        "at-risk students, alerts and follow-up",
        "Open **Analytics > At risk**. It lists the students the rules flag and lets you record a follow-up. The rules "
        "are under **Analytics > Thresholds**."),
    "one_student": GuideEntry(
        "look up one particular student's attendance, scores or progress",
        "Open **Analytics > Students** and tap the student to see their attendance and progress."),
    "quizzes": GuideEntry(
        "create or publish a quiz",
        "Open **Quiz** and tap **Create quiz**. **Save as draft** keeps it under Draft until you publish it."),
    "quiz_results": GuideEntry(
        "see quiz marks or scores, or release results to students",
        "Open **Quiz**, choose the course and tap the quiz to see its results. **Release results** shows them to "
        "students. Averages over time are in **Analytics > Quizzes**."),
    "announcement": GuideEntry(
        "post an announcement to a class",
        "Open **Home** and tap **Post announcement** next to My classes. It goes to the course's students and to "
        "SPeCTRUM."),
    "interaction": GuideEntry(
        "see questions, polls and reactions of a class",
        "Open **Interaction** and tap a class. A running class opens live; a finished one opens its summary."),
    "face_verification": GuideEntry(
        "review or approve students' face enrolments",
        "Tap your initials at the top of **Home**, then **Face verification**. Compare the card and the selfies, then approve or "
        "reject."),
    "sync_materials": GuideEntry(
        "update the assistant's course materials from SPeCTRUM",
        "Open **AI Assistant**, choose the course and tap **Insights**, then **Sync materials**. New files are also "
        "picked up automatically."),
    "before_class": GuideEntry(
        "prepare for the next class, see what students ask the assistant",
        "Open **AI Assistant**, choose the course and tap **Insights**. **What students ask** shows the topics, and "
        "**Before next class** writes a short note on what to revisit."),
    "chat_history": GuideEntry(
        "find, rename or delete old assistant chats",
        "Open **AI Assistant** and tap the clock icon at the top left. Tap a chat to open it. Long-press it, or click "
        "the three dots in a browser, to rename or delete it."),
    "notifications": GuideEntry(
        "read notifications or change which ones I get",
        "Tap the bell on **Home** to read your notifications. To choose what you get, open **Notification settings** "
        "from that page."),
    "sign_out": GuideEntry(
        "sign out or log out of the app",
        "Tap your initials at the top of **Home**, then **Sign Out**."),
}

NOT_COVERED = "My app guide doesn't cover that, so I'd rather not guess. "
NOT_COVERED_HINT = {
    "student": "I can help with attendance, face enrolment, live classes, quizzes and notifications.",
    "lecturer": "I can help with running classes, attendance, quizzes, analytics and announcements.",
}


def guide_for(role: str) -> dict[str, GuideEntry]:
    return LECTURER_GUIDE if role == "lecturer" else STUDENT_GUIDE
