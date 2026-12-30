"""Remove module prefixes from database table names and keep legacy collisions.

Revision ID: f9a0b1c2d3e4
Revises: d2e3f4a5b6c8
"""
import sqlalchemy as sa
from alembic import op

revision = "f9a0b1c2d3e4"
down_revision = "d2e3f4a5b6c8"
branch_labels = None
depends_on = None

TABLE_RENAMES = (
    ("m2_announcements", "announcements"),
    ("m7_rule_settings", "rule_settings"),
    ("m7_alerts", "alerts"),
    ("m7_eval_state", "eval_state"),
    ("m5_interaction_sessions", "interaction_sessions"),
    ("m5_questions", "interaction_questions"),
    ("m5_question_votes", "question_votes"),
    ("m5_polls", "polls"),
    ("m5_poll_options", "poll_options"),
    ("m5_poll_votes", "poll_votes"),
    ("m5_quick_questions", "quick_questions"),
    ("m5_quick_answers", "quick_answers"),
    ("m5_reactions", "reactions"),
    ("m5_confusion_presses", "confusion_presses"),
    ("m5_confusion_spikes", "confusion_spikes"),
    ("m5_events", "events"),
    ("m2_moodle_snapshot", "moodle_snapshot"),
    ("m2_notifications", "notifications"),
    ("m6_quizzes", "quizzes"),
    ("m6_questions", "quiz_questions"),
    ("m6_attempts", "attempts"),
    ("m6_answers", "answers"),
    ("m6_games", "games"),
    ("m2_push_tokens", "push_tokens"),
    ("m2_notification_preferences", "notification_preferences"),
)

LEGACY_COLLISIONS = (
    "interaction_sessions",
    "interaction_questions",
    "quizzes",
    "quiz_questions",
)


def upgrade() -> None:
    bind = op.get_bind()
    existing_tables = set(sa.inspect(bind).get_table_names())

    for table_name in LEGACY_COLLISIONS:
        if table_name not in existing_tables:
            continue

        row_count = bind.scalar(
            sa.select(sa.func.count()).select_from(sa.table(table_name, schema="public"))
        )
        if row_count == 0:
            op.drop_table(table_name)
            existing_tables.remove(table_name)
            continue

        legacy_name = f"legacy_{table_name}"
        if legacy_name in existing_tables:
            raise RuntimeError(
                f"Cannot preserve existing {table_name}: {legacy_name} already exists"
            )
        op.rename_table(table_name, legacy_name)
        existing_tables.remove(table_name)
        existing_tables.add(legacy_name)

    for old_name, new_name in TABLE_RENAMES:
        op.rename_table(old_name, new_name)


def downgrade() -> None:
    for old_name, new_name in reversed(TABLE_RENAMES):
        op.rename_table(new_name, old_name)

    bind = op.get_bind()
    existing_tables = set(sa.inspect(bind).get_table_names())
    for table_name in reversed(LEGACY_COLLISIONS):
        legacy_name = f"legacy_{table_name}"
        if legacy_name in existing_tables:
            op.rename_table(legacy_name, table_name)
