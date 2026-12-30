"""Steps shared by the integration test cases: send a request as a student or a lecturer."""
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.notification import Notification
from app.services import session_service


async def as_user(c, user_id, role, method, path, expect=200, **kw):
    """Send a request signed in as this user, check the status code and return the reply."""
    async with c.client(user_id, role) as api:
        reply = await api.request(method, path, **kw)
    assert reply.status_code == expect, reply.text
    return reply


async def student(c, n, method, path, expect=200, **kw):
    """Student `n` (1 to 4) of the class sends a request; returns the JSON of the reply."""
    reply = await as_user(c, c.student_user_ids[n - 1], "student", method, path, expect, **kw)
    return reply.json() if reply.content else None


async def lecturer(c, method, path, expect=200, **kw):
    """The lecturer of the class sends a request; returns the JSON of the reply."""
    reply = await as_user(c, c.lecturer_user_id, "lecturer", method, path, expect, **kw)
    return reply.json() if reply.content else None


async def notifications(event):
    """Every stored notification of this event, by user."""
    async with AsyncSessionLocal() as db:
        found = await db.scalars(select(Notification).where(Notification.event == event).order_by(Notification.user_id))
        return list(found)


async def end_class(session_id):
    async with AsyncSessionLocal() as db:
        await session_service.close_session(session_id, db)
        await db.commit()
