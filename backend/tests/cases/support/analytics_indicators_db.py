from datetime import date, datetime, timedelta


from app.core.database import AsyncSessionLocal


from app.models.interaction import InteractionEvent


from tests.cases.support.attendance_read import make_session

WEEK1 = date(2026, 10, 5)


def week(n: int) -> date:
    return WEEK1 + timedelta(days=7 * (n - 1))


async def events(session_id: int, *rows: tuple[int, str, bool]):
    """(student_id, type, anonymous) rows in the M5 event log, as M5 writes them."""
    async with AsyncSessionLocal() as db:
        db.add_all(
            [
                InteractionEvent(
                    attendance_session_id=session_id,
                    student_id=sid,
                    type=type_,
                    anonymous=anon,
                    ref_id=n + 1,
                    created_at=datetime(2026, 10, 5, 9),
                )
                for n, (sid, type_, anon) in enumerate(rows)
            ]
        )
        await db.commit()


async def term(c) -> list[int]:
    """Four closed weeks. Student 1: present, late, excused, absent; student 2: absent x3 then present;
    students 3-4: present every week."""
    s1, s2, s3, s4 = c.student_ids
    plan = [("present", "absent"), ("late", "absent"), ("excused", "absent"), ("absent", "present")]
    return [
        await make_session(
            c.occurrence_id, c.lecturer_id, week(i + 1), records={s1: a, s2: b, s3: "present", s4: "present"}
        )
        for i, (a, b) in enumerate(plan)
    ]
