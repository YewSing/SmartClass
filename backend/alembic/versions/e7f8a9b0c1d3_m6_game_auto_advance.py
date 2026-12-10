"""Live game: go on to the next question by itself a few seconds after a reveal.

Revision ID: e7f8a9b0c1d3
Revises: d6e7f8a9b0c2
Create Date: 2026-12-10
"""
import sqlalchemy as sa
from alembic import op

revision = "e7f8a9b0c1d3"
down_revision = "d6e7f8a9b0c2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("m6_games", sa.Column("auto_advance", sa.Boolean(), nullable=False, server_default="false"))
    op.add_column("m6_games", sa.Column("advance_at", sa.DateTime(), nullable=True))
    op.create_check_constraint(
        "ck_m6_games_advance", "m6_games", "advance_at IS NULL OR (auto_advance AND phase IN ('revealed','skipped'))")


def downgrade() -> None:
    op.drop_constraint("ck_m6_games_advance", "m6_games", type_="check")
    op.drop_column("m6_games", "advance_at")
    op.drop_column("m6_games", "auto_advance")
