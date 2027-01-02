"""Quick answers: whether the lecturer may see who wrote the answer.

Answers sent before this were collected "without your name", so they stay unnamed; new ones are named.

Revision ID: c3d4e5f6a7b9
Revises: b2c3d4e5f6a8
"""
import sqlalchemy as sa
from alembic import op

revision = "c3d4e5f6a7b9"
down_revision = "b2c3d4e5f6a8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("quick_answers", sa.Column("named", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("quick_answers", "named")
