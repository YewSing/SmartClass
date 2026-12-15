"""S48: live games (FR-610 to FR-612): the game of a quiz, and what its answers are worth.

Revision ID: c5d6e7f8a9b1
Revises: b4c5d6e7f8a0
Create Date: 2026-11-26
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "c5d6e7f8a9b1"
down_revision = "b4c5d6e7f8a0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "m6_games",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("quiz_id", sa.Integer(), sa.ForeignKey("m6_quizzes.id", ondelete="CASCADE"), nullable=False),
        sa.Column("started_by_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("phase", sa.String(16), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("layout", postgresql.JSONB(), nullable=False),
        sa.Column("question_ends_at", sa.DateTime(), nullable=True),
        sa.Column("paused_left_ms", sa.Integer(), nullable=True),
        sa.Column("started_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("ended_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("quiz_id", name="uq_m6_games_quiz"),
        sa.CheckConstraint("phase IN ('lobby','question','paused','revealed','skipped','ended')",
                           name="ck_m6_games_phase"),
        sa.CheckConstraint("position >= -1 AND (phase = 'ended' OR (phase = 'lobby') = (position = -1))",
                           name="ck_m6_games_position"),
        sa.CheckConstraint("(phase = 'question') = (question_ends_at IS NOT NULL)", name="ck_m6_games_countdown"),
        sa.CheckConstraint("(phase = 'paused') = (paused_left_ms IS NOT NULL) "
                           "AND (paused_left_ms IS NULL OR paused_left_ms > 0)", name="ck_m6_games_paused"),
        sa.CheckConstraint("(phase = 'ended') = (ended_at IS NOT NULL)", name="ck_m6_games_ended"),
    )
    op.create_index("ix_m6_games_running", "m6_games", ["question_ends_at"],
                    postgresql_where=sa.text("phase <> 'ended'"))
    op.add_column("m6_answers", sa.Column("points_possible", sa.Integer(), nullable=True))
    op.add_column("m6_answers", sa.Column("points", sa.Integer(), nullable=True))
    op.create_check_constraint("ck_m6_answers_points", "m6_answers",
                               "points IS NULL OR (points_possible IS NOT NULL AND points BETWEEN 0 AND "
                               "points_possible)")


def downgrade() -> None:
    op.drop_constraint("ck_m6_answers_points", "m6_answers", type_="check")
    op.drop_column("m6_answers", "points")
    op.drop_column("m6_answers", "points_possible")
    op.drop_index("ix_m6_games_running", table_name="m6_games")
    op.drop_table("m6_games")
