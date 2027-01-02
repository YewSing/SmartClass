





from app.core.database import AsyncSessionLocal

from app.models.class_ import ClassOccurrence

from app.models.user import Lecturer

from app.services import session_schedule


from tests.class_helpers import second_session_time


async def second_session(c) -> int:
    async with AsyncSessionLocal() as db:
        occ = await db.get(ClassOccurrence, c.occurrence_id)
        lec = await db.get(Lecturer, c.lecturer_id)
        s = await session_schedule.start_now(db, occ, lec, second_session_time(), duration_minutes=60,
                                             previous_session="new")
        await db.commit()
        return s.id
