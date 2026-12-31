

from datetime import date, datetime

import pytest

from sqlalchemy import select


from app.core.database import AsyncSessionLocal

from app.models.attendance import AttendanceRecord





from app.models.session import AttendanceSession

from app.services import session_schedule

MON = date(2026, 11, 16)


def at(h: int, m: int, d: date = MON) -> datetime:
    return datetime(d.year, d.month, d.day, h, m)


@pytest.fixture
def fixed_clock(monkeypatch):
    def set_clock(t: datetime) -> None:
        monkeypatch.setattr(session_schedule, "clock", lambda: t)

    return set_clock


async def run_tick(now: datetime) -> session_schedule.TickReport:
    async with AsyncSessionLocal() as db:
        report = await session_schedule.tick(db, now)
        await db.commit()
    return report


async def rows_for(db, occurrence_id: int) -> list[AttendanceSession]:
    db.expire_all()
    return (
        (
            await db.execute(
                select(AttendanceSession)
                .where(AttendanceSession.occurrence_id == occurrence_id)
                .order_by(AttendanceSession.id)
            )
        )
        .scalars()
        .all()
    )


async def records_for(db, session_id: int) -> list[AttendanceRecord]:
    db.expire_all()
    return (
        (
            await db.execute(
                select(AttendanceRecord)
                .where(AttendanceRecord.session_id == session_id)
                .order_by(AttendanceRecord.student_id)
            )
        )
        .scalars()
        .all()
    )


def schedule_url(occurrence_id: int) -> str:
    return f"/lecturer/classes/{occurrence_id}/schedule"
