from datetime import datetime

import pytest






from app.services.analytics import alerts

from tests.cases.support.analytics_indicators_db import week

from tests.cases.support.attendance_read import make_session

T0 = datetime(2026, 12, 7, 12, 0)


@pytest.fixture
def eval_clock(monkeypatch, clock):  # noqa: F811 (quiz attempts run on the quiz fake clock too)
    class Clock:
        now = T0

        def __call__(self):
            return self.now

    c = Clock()
    monkeypatch.setattr(alerts, "clock", c)
    return c


async def week_session(c, n: int, s1: str, others: str = "present") -> int:
    """A closed class in week `n`: student 1 has `s1`, everyone else `others`."""
    s1_id, *rest = c.student_ids
    return await make_session(c.occurrence_id, c.lecturer_id, week(n), records={s1_id: s1, **{s: others for s in rest}})
