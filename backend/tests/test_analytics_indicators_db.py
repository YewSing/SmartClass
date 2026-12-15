"""S60: M7 indicators over real data — attendance (M3), interaction (M5) and quizzes (M6) read through their
read interfaces only (FR-701, FR-702, FR-706, FR-713)."""
from datetime import date, datetime, timedelta

import pytest

from app.core.database import AsyncSessionLocal
from app.models.class_ import ClassOccurrence
from app.models.interaction import InteractionEvent
from app.services.analytics import indicators
from tests.test_attendance_read import make_session
from tests.test_quiz_attempts import quiz_with
from tests.test_quiz_publish import act, clock  # noqa: F401 (clock: fixture)
from tests.test_quiz_read import game_with, play
from tests.test_quiz_results import BOTH, release, take

pytestmark = pytest.mark.db

WEEK1 = date(2026, 10, 5)


def week(n: int) -> date:
    return WEEK1 + timedelta(days=7 * (n - 1))


@pytest.fixture(autouse=True)
def _fixed_time(clock):     # noqa: F811
    """Quiz attempts run on the fake clock."""


async def events(session_id: int, *rows: tuple[int, str, bool]):
    """(student_id, type, anonymous) rows in the M5 event log, as M5 writes them."""
    async with AsyncSessionLocal() as db:
        db.add_all([InteractionEvent(attendance_session_id=session_id, student_id=sid, type=type_, anonymous=anon,
                                     ref_id=n + 1, created_at=datetime(2026, 10, 5, 9))
                    for n, (sid, type_, anon) in enumerate(rows)])
        await db.commit()


async def call(name, *args, **kw):
    """Run an indicators read in a session of its own and check it changed nothing (FR-701)."""
    async with AsyncSessionLocal() as db:
        out = await getattr(indicators, name)(db, *args, **kw)
        assert not db.new and not db.dirty and not db.deleted
        return out


async def term(c) -> list[int]:
    """Four closed weeks. Student 1: present, late, excused, absent; student 2: absent x3 then present;
    students 3-4: present every week."""
    s1, s2, s3, s4 = c.student_ids
    plan = [("present", "absent"), ("late", "absent"), ("excused", "absent"), ("absent", "present")]
    return [await make_session(c.occurrence_id, c.lecturer_id, week(i + 1),
                               records={s1: a, s2: b, s3: "present", s4: "present"})
            for i, (a, b) in enumerate(plan)]


async def test_attendance_follows_fr308(shino_class):
    c = shino_class
    await term(c)
    by = {s.matric_no: s for s in await call("course_indicators", c.course_id)}
    a1, a2 = by["SH000001"].attendance, by["SH000002"].attendance
    assert (a1.present, a1.late, a1.excused, a1.absent, a1.absences) == (1, 1, 1, 1, 1)
    assert (a1.counted_sessions, a1.rate) == (3, 66.7)          # late attended, excused left out
    assert (a1.consecutive_absences, a1.last_attended, a1.enough_data) == (1, week(2), True)
    assert (a2.rate, a2.absences, a2.consecutive_absences, a2.longest_absences) == (25.0, 3, 0, 3)
    assert by["SH000003"].attendance.rate == 100.0


async def test_the_open_class_does_not_count_yet(shino_class):
    """shino_class has an open session; it counts once closed (same rule as attendance_read)."""
    c = shino_class
    await events(c.session_id, (c.student_ids[0], "poll_voted", False))
    [s] = [s for s in await call("course_indicators", c.course_id) if s.student_id == c.student_ids[0]]
    assert (s.attendance.counted_sessions, s.participation.sessions, s.participation.participation) == (0, 0, 0)
    assert not s.attendance.enough_data and not s.participation.enough_data


async def test_participation_per_session_without_anonymous_questions(shino_class):
    c = shino_class
    s1, s2, *_ = c.student_ids
    w1, w2, w3, _w4 = await term(c)
    await events(w1, (s1, "poll_voted", False), (s1, "question_asked", False), (s1, "question_asked", True),
                 (s1, "reaction", False), (s1, "confusion", False), (s1, "quick_answered", False),
                 (s2, "question_asked", True), (s2, "confusion", False))
    await events(w2, (s1, "reaction", False), (s1, "question_upvoted", False))
    await events(w3, (s1, "poll_voted", False))          # s1 was excused that week: not counted for them
    by = {s.student_id: s.participation for s in await call("course_indicators", c.course_id)}
    p1, p2 = by[s1], by[s2]
    assert [(x.session_id, x.status, x.participation) for x in p1.by_session] == [
        (w1, "present", 3), (w2, "late", 1), (_w4, "absent", 0)]
    assert (p1.polls_answered, p1.questions, p1.reactions, p1.confusion) == (1, 1, 2, 1)
    assert (p1.quick_answers, p1.upvotes, p1.participation, p1.per_session) == (1, 1, 4, 1.33)
    # the anonymous-only asker has no question anywhere in their own figures (FR-713)
    assert (p2.questions, p2.participation, p2.confusion) == (0, 0, 1)
    # ...but the class totals count both anonymous questions, without identity
    totals = await call("class_totals", c.course_id)
    assert (totals.sessions, totals.questions, totals.anonymous_questions) == (4, 3, 2)
    assert (totals.reactions, totals.confusion, totals.poll_answers) == (2, 2, 2)
    assert [t.session_id for t in totals.by_session] == [w1, w2, w3, _w4]


async def test_class_totals_leave_out_sessions_that_are_not_closed(shino_class):
    c = shino_class
    [w1] = [await make_session(c.occurrence_id, c.lecturer_id, week(1), records={c.student_ids[0]: "present"})]
    await events(w1, (c.student_ids[0], "reaction", False))
    await events(c.session_id, (c.student_ids[0], "reaction", False), (c.student_ids[1], "question_asked", True))
    totals = await call("class_totals", c.course_id)
    assert (totals.sessions, totals.reactions, totals.questions) == (1, 1, 0)


async def test_quizzes_graded_and_game_kept_apart(shino_class):
    c = shino_class
    s1 = c.student_ids[0]
    for answer in (2, 2, 0):                      # 100, 100, 0 over three graded quizzes
        quiz = await quiz_with(c, mcq=1)
        await take(c, quiz, answer)
        await act(c, quiz["id"], "close")
    game_quiz = await game_with(c, "Topicword", "Other")
    await play(game_quiz, s1, 1, 0)
    await game_with(c, "Unplayed")
    [s] = [s for s in await call("course_indicators", c.course_id) if s.student_id == s1]
    assert [p.percent for p in s.graded.scores] == [100.0, 100.0, 0.0]
    assert (s.graded.average, s.graded.latest, s.graded.trend, s.graded.declining_run) == (66.7, 0.0, "down", 2)
    assert s.graded.enough_data
    assert (s.games.games_held, s.games.games_played, s.games.correct_count, s.games.enough_data) == (1, 1, 1, False)
    assert [(t.topic, t.question_count, t.correct_count) for t in s.topics_graded] == [("Topicword", 3, 2)]
    assert [(t.topic, t.correct_count) for t in s.topics_game] == [("Other", 0), ("Topicword", 1)]


async def test_a_students_own_view_shows_only_released_results(shino_class):
    c = shino_class
    s1 = c.student_ids[0]
    quiz = await quiz_with(c, mcq=2)
    await take(c, quiz, 2, 0)
    await act(c, quiz["id"], "close")
    mine = await call("student_indicators", s1, c.course_id, audience="student")
    assert (mine.graded.scores, mine.topics_graded) == ((), ())
    lecturer = await call("student_indicators", s1, c.course_id, audience="lecturer")
    assert [p.percent for p in lecturer.graded.scores] == [50.0]
    await release(c, quiz, BOTH)
    mine = await call("student_indicators", s1, c.course_id, audience="student")
    assert [p.percent for p in mine.graded.scores] == [50.0]
    assert [t.correct_count for t in mine.topics_graded] == [1]


async def test_student_view_matches_the_course_view(shino_class):
    c = shino_class
    w1, *_ = await term(c)
    await events(w1, (c.student_ids[1], "poll_voted", False))
    await take(c, await quiz_with(c, mcq=1), 2, i=1)
    course = await call("course_indicators", c.course_id)
    assert [s.matric_no for s in course] == ["SH000001", "SH000002", "SH000003", "SH000004"]
    for s in course:
        assert await call("student_indicators", s.student_id, c.course_id, audience="lecturer") == s


async def test_only_enrolled_students_and_their_own_course(shino_class):
    c = shino_class
    await term(c)
    assert c.outsider_student_id not in {s.student_id for s in await call("course_indicators", c.course_id)}
    assert await call("student_indicators", c.outsider_student_id, c.course_id, audience="lecturer") is None
    async with AsyncSessionLocal() as db:
        other_course = (await db.get(ClassOccurrence, c.other_occurrence_id)).course_id   # SH202: student 1 isn't in it
    assert await call("student_indicators", c.student_ids[0], other_course, audience="student") is None
    with pytest.raises(ValueError, match="audience"):
        await call("student_indicators", c.student_ids[0], c.course_id, audience="admin")


async def test_date_range_is_passed_to_every_read(shino_class):
    c = shino_class
    await term(c)
    [s] = [s for s in await call("course_indicators", c.course_id, week(3), week(4))
           if s.matric_no == "SH000002"]
    assert (s.attendance.absences, s.attendance.counted_sessions, s.participation.sessions) == (1, 2, 2)
    with pytest.raises(ValueError):
        await call("course_indicators", c.course_id, week(4), week(1))
