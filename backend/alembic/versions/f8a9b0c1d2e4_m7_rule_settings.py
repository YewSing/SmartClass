"""S63: m7_rule_settings — per-course at-risk thresholds and rule on/off (FR-709).

Revision ID: f8a9b0c1d2e4
Revises: e7f8a9b0c1d3
Create Date: 2026-12-10
"""
import sqlalchemy as sa
from alembic import op

revision = "f8a9b0c1d2e4"
down_revision = "e7f8a9b0c1d3"
branch_labels = None
depends_on = None

_NOW = sa.text("(NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')")


def upgrade() -> None:
    op.create_table(
        "m7_rule_settings",
        sa.Column("course_id", sa.Integer(), sa.ForeignKey("courses.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("min_attendance", sa.Float(), nullable=True),
        sa.Column("consecutive_absences", sa.Integer(), nullable=True),
        sa.Column("declining_quizzes", sa.Integer(), nullable=True),
        sa.Column("participation_drop", sa.Float(), nullable=True),
        sa.Column("recent_sessions", sa.Integer(), nullable=True),
        sa.Column("attendance_rate_on", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("consecutive_absences_on", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("declining_scores_on", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("participation_drop_on", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("updated_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=_NOW),
    )


def downgrade() -> None:
    op.drop_table("m7_rule_settings")
