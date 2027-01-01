"""Several analytics categories as one Excel workbook (`export.xlsx?sections=`), FR-707.

The Export sheet downloads one ticked category as its CSV and two or more as this workbook: an "About" sheet, then
one sheet per category with the same rows as that category's CSV; same access checks as the CSVs."""
import csv
import io
from datetime import date, datetime

import pytest
from openpyxl import load_workbook

from app.services.analytics import views
from tests.test_analytics_alert_followup import mark, with_alerts
from tests.test_analytics_alerts import eval_clock  # noqa: F401 (fixture)
from tests.test_analytics_indicators_db import week
from tests.test_analytics_views import admin_user_id, full_term, get, url
from tests.test_quiz_publish import clock  # noqa: F401 (fixture)

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
ALL = "students,attendance,participation,participation_details,quizzes,at_risk"


async def xlsx(c, sections, expect=200, **params):
    return await get(c, url(c, "/export.xlsx"), expect, sections=sections, **params)


def book(r):
    assert r.headers["content-type"] == XLSX
    return load_workbook(io.BytesIO(r.content))


def sheet_rows(ws) -> list[list]:
    return [list(row) for row in ws.iter_rows(values_only=True)]


def same(v):
    """A cell of either file as a comparable value: numbers by value (Excel reads 75.0 back as 75), dates ISO,
    empty as ""."""
    if v is None:
        return ""
    if isinstance(v, datetime):
        return v.date().isoformat()
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(v)
    except ValueError:
        return v


async def csv_rows(c, section, **params) -> list[list]:
    r = await get(c, url(c, "/export.csv"), 200, section=section, **params)
    return [[same(v) for v in row] for row in csv.reader(io.StringIO(r.text))]


def about(wb) -> dict:
    return {row[0]: row[1] for row in sheet_rows(wb["About"]) if row and row[0] and len(row) > 1}


@pytest.mark.db
async def test_several_categories_one_sheet_each_with_the_csv_rows(test_class, eval_clock, clock):  # noqa: F811
    c = test_class
    await full_term(c)
    await with_alerts(c)
    r = await xlsx(c, "quizzes,attendance")                 # any order: sheets follow the app's order
    assert 'filename="analytics_SH101_attendance-quizzes.xlsx"' in r.headers["content-disposition"]
    wb = book(r)
    assert wb.sheetnames == ["About", "Attendance", "Quizzes"]
    for name, section in (("Attendance", "attendance"), ("Quizzes", "quizzes")):
        got = [[same(v) for v in row] for row in sheet_rows(wb[name])]
        assert got == await csv_rows(c, section), name
    info = about(wb)
    assert info["Course"].startswith("SH101 — ")
    assert info["Range"] == "Whole semester"
    assert info["Sheets"] == "Attendance, Quizzes"
    assert "Note" not in info                                # no at-risk sheet, no at-risk note
    datetime.strptime(info["Exported"], "%Y-%m-%d %H:%M")


@pytest.mark.db
async def test_all_categories_and_the_range(test_class, eval_clock, clock):  # noqa: F811
    c = test_class
    await full_term(c)
    await with_alerts(c)
    rng = {"from": week(3).isoformat(), "to": week(4).isoformat()}
    r = await xlsx(c, ALL, **rng)
    assert 'filename="analytics_SH101_20261019_20261026.xlsx"' in r.headers["content-disposition"]
    wb = book(r)
    assert wb.sheetnames == ["About", "Students summary", "Attendance", "Participation", "Student participation", "Quizzes", "At risk"]
    for name, section in (("Students summary", "students"), ("Attendance", "attendance"),
                          ("Participation", "participation"), ("Student participation", "participation_details"),
                          ("Quizzes", "quizzes"), ("At risk", "at_risk")):
        got = [[same(v) for v in row] for row in sheet_rows(wb[name])]
        assert got == await csv_rows(c, section, **rng), name
    quiz_rows = sheet_rows(wb["Quizzes"])
    assert quiz_rows[0] == ["Kind", "Name", "Date", "Students", "Results and details"]
    assert all(all(value is not None and value != "" for value in row) for row in quiz_rows[1:])
    days = {row[0].date() for row in sheet_rows(wb["Attendance"])[1:]}      # only classes in the range
    assert days and week(1) not in days and all(week(3) <= x <= week(4) for x in days)
    assert len(sheet_rows(wb["Students summary"])) == 5      # header + 4 students
    assert {row[0] for row in sheet_rows(wb["At risk"])[1:]} == {"SH000001", "SH000002"}
    info = about(wb)
    assert info["Range"] == "2026-10-19 to 2026-10-26"
    assert "whatever the range" in info["Note"]


def test_quiz_topics_weakest_first():
    t = views.TopicPerformance
    topics = [t("graded", "Arrays", 3, 4, 4, 4, 0, 0.9, True), t("graded", "Loops", 3, 4, 4, 1, 0, 0.25, True),
              t("graded", "Few", 1, 1, 1, 0, 0, 0.0, False), t("game", "Zeta", 2, 4, 4, 2, 0, 0.5, True),
              t("game", "Alpha", 2, 4, 4, 3, 0, 0.75, True)]
    d = views.ClassDashboard(**{**{f: None for f in views.ClassDashboard.__dataclass_fields__},
                                "graded_quizzes": [], "games": [], "topics": topics})
    _, rows = views.quizzes_table(d)
    assert [(r[0], r[1]) for r in rows] == [("Graded topic", "Loops"), ("Graded topic", "Arrays"),
                                            ("Graded topic", "Few"), ("Game topic", "Zeta"), ("Game topic", "Alpha")]


@pytest.mark.db
async def test_formula_like_text_is_made_safe(test_class, eval_clock, clock):  # noqa: F811
    c = test_class
    s1, *_ = c.student_ids
    found = await with_alerts(c)
    s2 = c.student_ids[1]
    await mark(c, found[s1].id, {"status": "followed_up", "note": "=HYPERLINK(\"x\")"})
    await mark(c, found[s2].id, {"status": "acknowledged", "note": "rang\x0b twice"})     # Excel can't store \x0b
    wb = book(await xlsx(c, "students,at_risk"))
    notes = [row[6] for row in sheet_rows(wb["At risk"])[1:]]
    assert "'=HYPERLINK(\"x\")" in notes
    assert "rang twice" in notes
    # no cell anywhere is stored as a formula
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            assert all(cell.data_type != "f" for cell in row)


@pytest.mark.db
async def test_one_category_and_repeats(test_class):
    c = test_class
    wb = book(await xlsx(c, "attendance,attendance, attendance"))
    assert wb.sheetnames == ["About", "Attendance"]
    r = await xlsx(c, "at_risk", **{"from": "2026-10-01", "to": "2026-10-31"})
    assert 'filename="analytics_SH101_at_risk.xlsx"' in r.headers["content-disposition"]


@pytest.mark.db
@pytest.mark.parametrize("sections", ["", " , ", "grades", "attendance,grades", "everything"])
async def test_unknown_or_empty_list_is_422(test_class, sections):
    await xlsx(test_class, sections, 422)


@pytest.mark.db
async def test_missing_sections_param_is_422(test_class):
    c = test_class
    await get(c, url(c, "/export.xlsx"), 422)


@pytest.mark.db
async def test_bad_range_is_422(test_class):
    c = test_class
    await xlsx(c, "attendance", 422, **{"from": "2026-10-31", "to": "2026-10-01"})


@pytest.mark.db
async def test_only_the_teaching_lecturer(test_class):
    c = test_class
    path = url(c, "/export.xlsx")
    await get(c, path, 403, uid=c.other_lecturer_user_id, sections=ALL)
    await get(c, path, 403, uid=c.other_lecturer_user_id, sections="grades")     # access before validation
    await get(c, path, 403, uid=c.student_user_ids[0], role="student", sections=ALL)
    await get(c, url(c, "/export.xlsx", occ=c.other_occurrence_id), 403, sections=ALL)
    admin = await admin_user_id()
    await get(c, path, 403, uid=admin, role="admin", sections=ALL)
    await get(c, path, 200, sections=ALL)


# ── no database ──────────────────────────────────────────────────────────────

def test_parse_sections():
    assert views.parse_sections("quizzes, students ,quizzes") == ["students", "quizzes"]
    assert views.parse_sections(ALL) == list(views.XLSX_SECTIONS)
    for bad in ("", ",", "attendance,nope", "everything"):
        with pytest.raises(ValueError):
            views.parse_sections(bad)
