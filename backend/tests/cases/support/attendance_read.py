
from datetime import date, datetime, timedelta



from app.core.database import AsyncSessionLocal

from app.models.attendance import AttendanceRecord


from app.models.session import AttendanceSession




async def make_session(
    occ_id: int,
    lecturer_id: int,
    day: date,
    status: str = "closed",
    records: dict[int, str] | None = None,
    hour: int = 8,
) -> int:
    """One attendance session for `occ_id`, with optional {student_id: status} records."""
    async with AsyncSessionLocal() as db:
        start = datetime(day.year, day.month, day.day, hour, 0)
        end = start + timedelta(hours=2)
        sess = AttendanceSession(
            occurrence_id=occ_id,
            lecturer_id=lecturer_id,
            status=status,
            source="manual",
            class_date=day,
            opened_at=None if status == "scheduled" else start,
            starts_at=start,
            ends_at=end,
            closed_at=end if status == "closed" else None,
        )
        db.add(sess)
        await db.flush()
        for student_id, record_status in (records or {}).items():
            db.add(
                AttendanceRecord(
                    session_id=sess.id,
                    student_id=student_id,
                    status=record_status,
                    detected_at=start if record_status in ("present", "late") else None,
                )
            )
        await db.commit()
        return sess.id
