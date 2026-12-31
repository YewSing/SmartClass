"""Take the course code off the front of course names ("WIA2005 Algorithm Design" -> "Algorithm Design").

Every screen shows the code beside the name. The Moodle sync now saves names this way
(`moodle_sync.course_title`); this does the same for the courses already saved.

Revision ID: b2c3d4e5f6a8
Revises: a1b2c3d4e5f7
"""
import sqlalchemy as sa
from alembic import op

revision = "b2c3d4e5f6a8"
down_revision = "a1b2c3d4e5f7"
branch_labels = None
depends_on = None

SEPARATORS = " \t:\u2013\u2014-"


def upgrade() -> None:
    conn = op.get_bind()
    for course_id, code, name in conn.execute(sa.text("SELECT id, code, name FROM courses")).all():
        if not code or not name or not name.startswith(code):
            continue
        rest = name[len(code):]
        title = rest.lstrip(SEPARATORS)
        if title and title != rest:
            conn.execute(sa.text("UPDATE courses SET name = :name WHERE id = :id"), {"name": title, "id": course_id})


def downgrade() -> None:
    pass   # names come from Moodle; the older code writes the full name again at its next sync
