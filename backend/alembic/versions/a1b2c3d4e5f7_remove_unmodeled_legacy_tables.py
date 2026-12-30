"""Drop leftover tables not used by the current application schema.

The current model tables and their data are retained. The dropped tables are old leftovers
from previous schemas or backups and have no current code consumers.

Revision ID: a1b2c3d4e5f7
Revises: f9a0b1c2d3e4
"""
from sqlalchemy import inspect
from alembic import op

revision = "a1b2c3d4e5f7"
down_revision = "f9a0b1c2d3e4"
branch_labels = None
depends_on = None

UNUSED_TABLES = (
    "quiz_answers",
    "quiz_attempts",
    "legacy_quiz_questions",
    "legacy_quizzes",
    "interaction_live_question_responses",
    "interaction_poll_votes",
    "interaction_poll_options",
    "interaction_idu_signals",
    "interaction_live_questions",
    "interaction_polls",
    "interaction_reactions",
    "legacy_interaction_sessions",
    "at_risk_alerts",
    "notifications_old_backup",
)


def upgrade() -> None:
    existing_tables = set(inspect(op.get_bind()).get_table_names())
    for table_name in UNUSED_TABLES:
        if table_name in existing_tables:
            op.drop_table(table_name)
            existing_tables.remove(table_name)


def downgrade() -> None:
    pass  # These unused tables and their data are intentionally not restored.
