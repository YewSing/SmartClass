"""Drop the nicknames and opt-outs of game leaderboards; players are shown by their account name.

Revision ID: c1d2e3f4a5b7
Revises: b0c1d2e3f4a6
Create Date: 2026-12-17
"""
import sqlalchemy as sa
from alembic import op

revision = "c1d2e3f4a5b7"
down_revision = "b0c1d2e3f4a6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_table("m6_players")


def downgrade() -> None:
    op.create_table(
        "m6_players",
        sa.Column("student_id", sa.Integer(), sa.ForeignKey("students.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("nickname", sa.String(24), nullable=True),
        sa.Column("hidden", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("nickname IS NULL OR char_length(nickname) BETWEEN 1 AND 24", name="ck_m6_players_nickname"),
    )
