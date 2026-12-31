"""Course names are saved without the code they start with in Moodle, so screens show it once."""
import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa

from app.services.moodle_sync import course_from_enrolled, course_title


@pytest.mark.parametrize("fullname, title", [
    ("WIA2005 Algorithm Design and Analysis", "Algorithm Design and Analysis"),
    ("WIA2005: Algorithm Design", "Algorithm Design"),
    ("WIA2005 - Algorithm Design", "Algorithm Design"),
    ("Algorithm Design", "Algorithm Design"),
    ("Notes for WIA2005", "Notes for WIA2005"),
    ("WIA2005X Lab", "WIA2005X Lab"),   # another code, not WIA2005 and a name
    ("WIA2005", "WIA2005"),             # nothing left without the code
    ("WIA2005 - ", "WIA2005 - "),
    ("", ""),
])
def test_course_title(fullname, title):
    assert course_title("WIA2005", fullname) == title


def test_the_code_is_removed_when_a_course_is_read_from_moodle():
    mc = course_from_enrolled({"id": 7, "shortname": " WIA2005 ", "fullname": " WIA2005 Algorithm Design "}, [])
    assert (mc.shortname, mc.fullname) == ("WIA2005", "Algorithm Design")


def test_the_migration_fixes_saved_names_the_same_way(monkeypatch):
    path = Path(__file__).parents[1] / "alembic" / "versions" / "b2c3d4e5f6a8_course_names_without_code.py"
    spec = importlib.util.spec_from_file_location("course_names_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    names = ["WIA2005 Algorithm Design", "WIA2005: Algorithm Design", "Algorithm Design", "WIA2005X Lab", "WIA2005"]
    with sa.create_engine("sqlite://").begin() as conn:
        conn.execute(sa.text("CREATE TABLE courses (id INTEGER, code TEXT, name TEXT)"))
        for i, name in enumerate(names):
            conn.execute(sa.text("INSERT INTO courses VALUES (:i, 'WIA2005', :n)"), {"i": i, "n": name})
        monkeypatch.setattr(migration.op, "get_bind", lambda: conn)
        migration.upgrade()
        saved = conn.execute(sa.text("SELECT name FROM courses ORDER BY id")).scalars().all()
    assert saved == [course_title("WIA2005", n) for n in names]
