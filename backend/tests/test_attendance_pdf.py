"""FR-313: the PDF layout itself (pages, long names, Chinese names, many sessions), without a database."""
import pymupdf

from app.services import attendance_pdf
from app.services.attendance_stats import StatusCounts

LETTERS = {"present": "P", "late": "L", "excused": "E", "absent": "A"}


def _class_pdf(students: int, sessions: int, name: str = "Student") -> pymupdf.Document:
    labels = [f"2026-{9 + i // 28:02d}-{i % 28 + 1:02d} 08:00" for i in range(sessions)]
    rows = [{"matric_no": f"S{n:07d}", "name": f"{name} {n}", "statuses": ["present"] * sessions,
             "counts": StatusCounts(present=sessions)} for n in range(students)]
    data = attendance_pdf.class_pdf(["CS101 Testing"], labels, rows, LETTERS, "generated")
    return pymupdf.open(stream=data, filetype="pdf")


def test_a_big_class_repeats_the_header_and_numbers_the_pages():
    doc = _class_pdf(students=120, sessions=30)
    assert doc.page_count > 3
    for number, page in enumerate(doc, start=1):
        text = page.get_text()
        assert "Matric No" in text
        assert f"Page {number} of {doc.page_count}" in text


def test_every_session_and_student_is_in_the_grid_once():
    doc = _class_pdf(students=60, sessions=30)
    words = [w[4] for page in doc for w in page.get_text("words")]
    assert words.count("P") == 60 * 30     # the key in the titles reads "(P = Present", so it isn't counted
    tables = words.count("Sessions")
    assert tables == 2
    assert all(words.count(f"S{n:07d}") == 1 + tables for n in range(60))


def test_nothing_is_drawn_outside_the_margins():
    for page in _class_pdf(students=60, sessions=30, name="A very long student name that cannot fit " * 4):
        for x0, y0, x1, y1, *_ in page.get_text("words"):
            assert x0 >= attendance_pdf.MARGIN - 1 and x1 <= attendance_pdf.PAGE_W - attendance_pdf.MARGIN + 1
            assert y0 >= 0 and y1 <= attendance_pdf.PAGE_H


def test_chinese_and_accented_names_are_readable_and_the_file_stays_small():
    row = ("S1", "陈小明 Tan", "present", "", "No"), ("S2", "José Nuñez", "absent", "", "Yes")
    data = attendance_pdf.session_pdf(["CS101"], row, "generated")
    text = "".join(p.get_text() for p in pymupdf.open(stream=data, filetype="pdf"))
    assert "陈小明 Tan" in text and "José Nuñez" in text
    assert len(data) < 300_000


def test_a_class_with_no_students_still_makes_a_pdf():
    doc = _class_pdf(students=0, sessions=0)
    assert doc.page_count == 1
