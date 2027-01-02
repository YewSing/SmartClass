"""Confusion presses: which topics mean the same thing.

Revision ID: d4e5f6a7b9c0
Revises: c3d4e5f6a7b9
"""
import sqlalchemy as sa
from alembic import op

revision = "d4e5f6a7b9c0"
down_revision = "c3d4e5f6a7b9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Text, not varchar(60): folding a topic can make it longer
    op.add_column("confusion_presses", sa.Column("topic_group", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("confusion_presses", "topic_group")
