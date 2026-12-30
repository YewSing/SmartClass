

from datetime import timedelta

import pytest




from app.core.timezone import now_myt




from app.services.interaction import sessions


class Clock:
    def __init__(self):
        self.now = now_myt().replace(microsecond=0)

    def __call__(self):
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


@pytest.fixture
def clock(monkeypatch) -> Clock:
    c = Clock()
    monkeypatch.setattr(sessions, "clock", c)
    return c
