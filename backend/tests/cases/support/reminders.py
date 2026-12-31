from datetime import datetime, timedelta




from app.core.database import AsyncSessionLocal



from app.models.quiz import Quiz


NOW = datetime(2026, 11, 23, 10, 0)


async def _quiz(c, title, closes_in, *, kind="graded", status="published", opens_in=-60) -> int:
    async with AsyncSessionLocal() as db:
        q = Quiz(
            course_id=c.course_id,
            title=title,
            type=kind,
            status=status,
            timer_mode="question" if kind == "game" else "quiz",
            timer_seconds=30 if kind == "game" else 600,
            opens_at=NOW + timedelta(minutes=opens_in) if kind == "graded" else None,
            closes_at=NOW + closes_in if kind == "graded" else None,
            published_at=NOW - timedelta(days=1),
            created_at=NOW - timedelta(days=2),
            updated_at=NOW,
        )
        db.add(q)
        await db.commit()
        return q.id
