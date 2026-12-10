"""Module 7 per-course at-risk rule settings (FR-709, FR-715) — S63.

One row per course, written only when a teaching lecturer changes something. A NULL threshold means "use the
default from config" (`ANALYTICS_RISK_*`), so a later change to a default still reaches courses that never set
that value. Each rule (FR-708 a-d) can be turned off. No row = every default, every rule on."""
from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, Float, ForeignKey, Integer, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class RuleSetting(Base):
    __tablename__ = "m7_rule_settings"

    course_id: Mapped[int] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), primary_key=True)
    min_attendance: Mapped[Optional[float]] = mapped_column(Float)
    consecutive_absences: Mapped[Optional[int]] = mapped_column(Integer)
    declining_quizzes: Mapped[Optional[int]] = mapped_column(Integer)
    participation_drop: Mapped[Optional[float]] = mapped_column(Float)
    recent_sessions: Mapped[Optional[int]] = mapped_column(Integer)
    attendance_rate_on: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    consecutive_absences_on: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    declining_scores_on: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    participation_drop_on: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    updated_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    updated_at: Mapped[datetime] = mapped_column(
        nullable=False, server_default=text("(NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')")
    )
