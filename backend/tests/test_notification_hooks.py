"""M2 notification hooks called from M3/M4 code (FR-206): attendance flags and face enrolment review."""
import pytest
from sqlalchemy import select

from app.core.database import AsyncSessionLocal, run_after_commit
from app.models.notification import Notification
from app.services.notifications import hooks

pytestmark = pytest.mark.db


async def notes(user_id: int, event: str) -> list[Notification]:
    async with AsyncSessionLocal() as db:
        return list((await db.execute(select(Notification).where(
            Notification.user_id == user_id, Notification.event == event).order_by(Notification.id))).scalars())


async def test_a_student_flag_notifies_the_class_lecturer(shino_class):
    c = shino_class
    async with c.client(c.student_user_ids[0], "student") as client:
        r = await client.post(f"/student/me/sessions/{c.session_id}/flag")
    assert r.status_code == 201, r.text
    [n] = await notes(c.lecturer_user_id, "attendance.flagged")
    assert n.priority == "important" and n.title == "Attendance flag to review: SH101"
    assert n.link == f"/attendance/sessions/{c.session_id}" and n.subject_key == f"flag:{r.json()['id']}"
    assert await notes(c.other_lecturer_user_id, "attendance.flagged") == []
    assert await notes(c.student_user_ids[0], "attendance.flagged") == []


async def test_a_pending_face_enrolment_notifies_the_students_lecturers(shino_class):
    c = shino_class
    async with AsyncSessionLocal() as db:
        await hooks.face_enrolment_pending(db, c.student_ids[0], 77)
        await db.commit()
        await run_after_commit(db)
    [n] = await notes(c.lecturer_user_id, "face_enrolment.pending_review")
    assert n.link == "/face-verification" and n.priority == "important"
    assert await notes(c.other_lecturer_user_id, "face_enrolment.pending_review") == []


@pytest.mark.parametrize("approved, word", [(True, "approved"), (False, "rejected")])
async def test_the_review_decision_notifies_the_student(shino_class, approved, word):
    c = shino_class
    async with AsyncSessionLocal() as db:
        hooks.face_enrolment_decided(db, c.student_user_ids[1], 79, approved=approved)
        await db.commit()
        await run_after_commit(db)
    [n] = await notes(c.student_user_ids[1], "face_enrolment.result")
    assert n.title == f"Face enrolment {word}" and n.link == "/profile/face"
