"""Module 7 tables — S63 (rule settings), S64 (alerts and evaluation state).

`m7_rule_settings` (FR-709, FR-715): one row per course, written only when a teaching lecturer changes something.
A NULL threshold means "use the default from config" (`ANALYTICS_RISK_*`), so a later change to a default still
reaches courses that never set that value. Each rule (FR-708 a-d) can be turned off. No row = every default, every
rule on.

`m7_alerts` (FR-711): one row per time a rule starts to hold for a student. While the rule keeps holding the row
stays `active` (its evidence is refreshed, no new alert); when it stops holding the row is `cleared`; if it holds
again later that is a new row and a new alert. At most one active row per (course, student, rule).

`m7_eval_state` (FR-710): per course, what the last evaluation saw (`trigger_key`: closed class sessions and graded
quiz answers) and when it ran, so the evaluation job knows when a session was finalised, a quiz was graded, or a
day has passed."""
from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, CheckConstraint, Float, ForeignKey, Index, Integer, String, Text, text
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


class Alert(Base):
    __tablename__ = "m7_alerts"
    __table_args__ = (
        CheckConstraint("state IN ('active','cleared')", name="ck_m7_alerts_state"),
        CheckConstraint("rule IN ('attendance_rate','consecutive_absences','declining_scores','participation_drop')",
                        name="ck_m7_alerts_rule"),
        CheckConstraint("follow_up IS NULL OR follow_up IN ('acknowledged','followed_up','dismissed')",
                        name="ck_m7_alerts_follow_up"),
        Index("uq_m7_alerts_active", "course_id", "student_id", "rule", unique=True,
              postgresql_where=text("state = 'active'")),
        Index("ix_m7_alerts_course", "course_id", "state"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), nullable=False)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    rule: Mapped[str] = mapped_column(String(32), nullable=False)
    state: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    value: Mapped[float] = mapped_column(Float, nullable=False)        # the student's figure (latest)
    threshold: Mapped[float] = mapped_column(Float, nullable=False)    # what it was checked against (latest)
    detail: Mapped[str] = mapped_column(Text, nullable=False)          # plain-language evidence (latest)
    raised_at: Mapped[datetime] = mapped_column(nullable=False)        # naive MYT, the rule first held
    last_seen_at: Mapped[datetime] = mapped_column(nullable=False)     # ...last evaluation it still held
    cleared_at: Mapped[Optional[datetime]] = mapped_column()           # ...first evaluation it no longer held
    # S65 (FR-712): the lecturer's follow-up, latest only (the audit log keeps every change)
    follow_up: Mapped[Optional[str]] = mapped_column(String(16))       # acknowledged | followed_up | dismissed
    follow_up_note: Mapped[Optional[str]] = mapped_column(Text)
    follow_up_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    follow_up_at: Mapped[Optional[datetime]] = mapped_column()         # naive MYT


class EvalState(Base):
    __tablename__ = "m7_eval_state"

    course_id: Mapped[int] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), primary_key=True)
    trigger_key: Mapped[str] = mapped_column(String(200), nullable=False)
    evaluated_at: Mapped[datetime] = mapped_column(nullable=False)     # naive MYT
