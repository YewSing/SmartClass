from datetime import datetime


from sqlalchemy import update


from app.core.database import AsyncSessionLocal



from app.models.session import AttendanceSession





async def set_day(session_id: int, day) -> None:
    async with AsyncSessionLocal() as db:
        await db.execute(
            update(AttendanceSession)
            .where(AttendanceSession.id == session_id)
            .values(class_date=day, opened_at=datetime.combine(day, datetime.min.time()).replace(hour=8))
        )
        await db.commit()
