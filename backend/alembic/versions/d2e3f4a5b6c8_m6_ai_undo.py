"""The draft as it was before the last AI change, so the lecturer can undo it.

Revision ID: d2e3f4a5b6c8
Revises: c1d2e3f4a5b7
Create Date: 2026-12-20
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "d2e3f4a5b6c8"
down_revision = "c1d2e3f4a5b7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("m6_quizzes", sa.Column("ai_undo", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("m6_quizzes", "ai_undo")
