"""S65: lecturer follow-up on at-risk alerts (FR-712, FR-715).

Revision ID: b0c1d2e3f4a6
Revises: a9b0c1d2e3f5
Create Date: 2026-12-10
"""
import sqlalchemy as sa
from alembic import op

revision = "b0c1d2e3f4a6"
down_revision = "a9b0c1d2e3f5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("m7_alerts", sa.Column("follow_up", sa.String(16), nullable=True))
    op.add_column("m7_alerts", sa.Column("follow_up_note", sa.Text(), nullable=True))
    op.add_column("m7_alerts", sa.Column("follow_up_by", sa.Integer(),
                                         sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True))
    op.add_column("m7_alerts", sa.Column("follow_up_at", sa.DateTime(), nullable=True))
    op.create_check_constraint("ck_m7_alerts_follow_up", "m7_alerts",
                               "follow_up IS NULL OR follow_up IN ('acknowledged','followed_up','dismissed')")


def downgrade() -> None:
    op.drop_constraint("ck_m7_alerts_follow_up", "m7_alerts", type_="check")
    op.drop_column("m7_alerts", "follow_up_at")
    op.drop_column("m7_alerts", "follow_up_by")
    op.drop_column("m7_alerts", "follow_up_note")
    op.drop_column("m7_alerts", "follow_up")
