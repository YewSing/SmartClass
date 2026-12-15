"""S64: m7_alerts and m7_eval_state — at-risk alerts and rule evaluation (FR-710, FR-711).

Revision ID: a9b0c1d2e3f5
Revises: f8a9b0c1d2e4
Create Date: 2026-12-10
"""
import sqlalchemy as sa
from alembic import op

revision = "a9b0c1d2e3f5"
down_revision = "f8a9b0c1d2e4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "m7_alerts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("course_id", sa.Integer(), sa.ForeignKey("courses.id", ondelete="CASCADE"), nullable=False),
        sa.Column("student_id", sa.Integer(), sa.ForeignKey("students.id", ondelete="CASCADE"), nullable=False),
        sa.Column("rule", sa.String(32), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("value", sa.Float(), nullable=False),
        sa.Column("threshold", sa.Float(), nullable=False),
        sa.Column("detail", sa.Text(), nullable=False),
        sa.Column("raised_at", sa.DateTime(), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(), nullable=False),
        sa.Column("cleared_at", sa.DateTime(), nullable=True),
        sa.CheckConstraint("state IN ('active','cleared')", name="ck_m7_alerts_state"),
        sa.CheckConstraint(
            "rule IN ('attendance_rate','consecutive_absences','declining_scores','participation_drop')",
            name="ck_m7_alerts_rule"),
    )
    op.create_index("uq_m7_alerts_active", "m7_alerts", ["course_id", "student_id", "rule"], unique=True,
                    postgresql_where=sa.text("state = 'active'"))
    op.create_index("ix_m7_alerts_course", "m7_alerts", ["course_id", "state"])
    op.create_table(
        "m7_eval_state",
        sa.Column("course_id", sa.Integer(), sa.ForeignKey("courses.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("trigger_key", sa.String(200), nullable=False),
        sa.Column("evaluated_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("m7_eval_state")
    op.drop_index("ix_m7_alerts_course", table_name="m7_alerts")
    op.drop_index("uq_m7_alerts_active", table_name="m7_alerts")
    op.drop_table("m7_alerts")
