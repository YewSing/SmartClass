"""Several analytics categories as one Excel workbook (`export.xlsx?sections=`), FR-707.

The Export sheet downloads this workbook: a "Summary" sheet with the main figures, then readable sheets per
ticked category with the same figures as that category's CSV; same access checks as the CSVs."""
import csv
import io
from datetime import datetime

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


def table(wb, name) -> list[dict]:
    head, *body = sheet_rows(wb[name])
    return [dict(zip(head, row, strict=True)) for row in body]


async def csv_dicts(c, section, **params) -> list[dict]:
    r = await get(c, url(c, "/export.csv"), 200, section=section, **params)
    return list(csv.DictReader(io.StringIO(r.text)))


def facts(wb) -> dict:
    """The Summary's label → value; a sheet listed further down never hides a figure."""
    return {row[0]: row[1] for row in reversed(sheet_rows(wb["Summary"])) if row[0]}


@pytest.mark.db
async def test_several_categories_have_the_figures_of_the_csv(test_class, eval_clock, clock):  # noqa: F811
    c = test_class
    await full_term(c)
    await with_alerts(c)
    r = await xlsx(c, "quizzes,attendance")                 # any order: sheets follow the app's order
    assert 'filename="analytics_SH101_attendance-quizzes.xlsx"' in r.headers["content-disposition"]
    wb = book(r)
    assert wb.sheetnames == ["Summary", "Attendance", "Graded quizzes", "Live games", "Topics"]
    got = [(a["Date"].date().isoformat(), a["Present"], a["Late"], a["Excused"], a["Absent"], a["Attendance %"])
           for a in table(wb, "Attendance")]
    assert got == [(x["Date"], int(x["Present"]), int(x["Late"]), int(x["Excused"]), int(x["Absent"]),
                    float(x["Attendance rate %"])) for x in await csv_dicts(c, "attendance")]
    kinds: dict[str, list] = {}
    for x in await csv_dicts(c, "quizzes"):
        kinds.setdefault(x["Kind"], []).append(x)
    assert [(q["Quiz"], q["Average %"], q["Lowest %"], q["Highest %"]) for q in table(wb, "Graded quizzes")] == [
        (x["Name"], float(x["Average or correct %"]), float(x["Lowest %"]), float(x["Highest %"]))
        for x in kinds["Graded quiz"]]
    assert [(g["Game"], g["Correct %"], g["Players"]) for g in table(wb, "Live games")] == [
        (x["Name"], float(x["Average or correct %"]), int(x["Students"])) for x in kinds["Live game"]]
    assert {(t["Topic"], t["From"], t["Level"]) for t in table(wb, "Topics")} == {
        ("Topicword", "Graded quizzes", "Fair")} | {(x["Name"], "Live games", x["Level"]) for x in kinds["Game topic"]}
    info = facts(wb)
    assert info["Course"].startswith("SH101 ")
    assert info["Period"] == "Whole semester"
    assert (info["Students"], info["Classes held"], info["Graded quizzes"]) == (
        4, len(got), len(kinds["Graded quiz"]))
    came = sum(a["Present"] + a["Late"] for a in table(wb, "Attendance"))
    absent = sum(a["Absent"] for a in table(wb, "Attendance"))
    assert info["Attendance rate"] == round(100 * came / (came + absent), 1)
    assert "Students at risk today" not in info              # only with the at-risk sheet
    datetime.strptime(info["Exported"], "%d %b %Y, %H:%M")


@pytest.mark.db
async def test_all_categories_and_the_range(test_class, eval_clock, clock):  # noqa: F811
    c = test_class
    await full_term(c)
    await with_alerts(c)
    rng = {"from": week(3).isoformat(), "to": week(4).isoformat()}
    r = await xlsx(c, ALL, **rng)
    assert 'filename="analytics_SH101_20261019_20261026.xlsx"' in r.headers["content-disposition"]
    wb = book(r)
    assert wb.sheetnames == ["Summary", "Students", "Attendance", "Participation", "Student participation",
                             "Graded quizzes", "Live games", "Topics", "At risk"]
    days = {a["Date"].date() for a in table(wb, "Attendance")}      # only classes in the range
    assert days and week(1) not in days and all(week(3) <= x <= week(4) for x in days)
    students = {x["Matric no"]: x for x in table(wb, "Students")}
    assert list(students) == ["SH000001", "SH000002", "SH000003", "SH000004"]
    for x in await csv_dicts(c, "students", **rng):
        cell = students[x["Matric no"]]["Attendance %"]
        assert cell == (float(x["Attendance rate %"]) if x["Attendance rate %"] else None)
    assert not any("_" in str(v) for x in students.values() for v in x.values())      # words, not rule names
    assert len(table(wb, "Participation")) == len(await csv_dicts(c, "participation", **rng))
    assert len(table(wb, "Student participation")) == len(await csv_dicts(c, "participation_details", **rng))
    risk = table(wb, "At risk")
    assert {x["Matric no"] for x in risk} == {"SH000001", "SH000002"}
    assert {x["Reason"] for x in risk} == {"Low attendance", "Participation drop"}
    assert {x["Follow-up"] for x in risk} == {"Not yet"}
    info = facts(wb)
    assert info["Period"] == "19 Oct 2026 to 26 Oct 2026"
    assert info["Students at risk today"] == 2
    for ws in wb.worksheets[1:]:
        assert ws.freeze_panes == "A2", ws.title
        assert None not in next(ws.iter_rows(values_only=True))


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
    notes = [x["Note"] for x in table(wb, "At risk")]
    assert "=HYPERLINK(\"x\")" in notes                      # as typed, stored as text
    assert "rang twice" in notes
    # no cell anywhere is stored as a formula
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            assert all(cell.data_type != "f" for cell in row)


@pytest.mark.db
async def test_one_category_and_repeats(test_class):
    c = test_class
    wb = book(await xlsx(c, "attendance,attendance, attendance"))
    assert wb.sheetnames == ["Summary", "Attendance"]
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
