"""S49: how students are shown on game leaderboards (FR-613): a nickname, or not at all.

Revision ID: d6e7f8a9b0c2
Revises: c5d6e7f8a9b1
Create Date: 2026-11-29
"""
import sqlalchemy as sa
from alembic import op

revision = "d6e7f8a9b0c2"
down_revision = "c5d6e7f8a9b1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "m6_players",
        sa.Column("student_id", sa.Integer(), sa.ForeignKey("students.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("nickname", sa.String(24), nullable=True),
        sa.Column("hidden", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("nickname IS NULL OR char_length(nickname) BETWEEN 1 AND 24", name="ck_m6_players_nickname"),
    )
    op.add_column("m6_games", sa.Column("ended_in", sa.String(16), nullable=True))


def downgrade() -> None:
    op.drop_column("m6_games", "ended_in")
    op.drop_table("m6_players")
