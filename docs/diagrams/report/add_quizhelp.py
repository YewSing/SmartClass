"""Adds the QuizHelp screen to the student navigation picture taken from the report (its draw.io source is not in the repo).

Usage: python add_quizhelp.py <picture from the report> <full-size output>; also writes 5.4a-navigation-student.png
(the same picture without the legend, as the report crops it).
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

src, full = sys.argv[1:3]
K = 2048 / 1978  # positions below were measured on a 1978 px wide view
old = Image.open(src).convert("RGB")
im = Image.new("RGB", (round(2130 * K), old.height), "white")
im.paste(old, (0, 0))
d = ImageDraw.Draw(im)
font = ImageFont.truetype("arial.ttf", round(18 * K))


def line(*pts):
    d.line([(round(x * K), round(y * K)) for x, y in pts], fill="black", width=2)


def head(x, y):
    d.polygon([(round(a * K), round(b * K)) for a, b in [(x - 7, y - 14), (x + 7, y - 14), (x, y)]], fill="black")


x0, y0, x1, y1 = 1921, 1407, 2095, 1464
d.rounded_rectangle([round(v * K) for v in (x0, y0, x1, y1)], radius=round(8 * K), outline="black", width=2)
d.text((round((x0 + x1) / 2 * K), round((y0 + y1) / 2 * K)), "QuizHelp", fill="black", font=font, anchor="mm")
cx = (x0 + x1) / 2
line((1677, 1291), (cx, 1291), (cx, y0 - 8))  # Assistant -> QuizHelp
head(cx, y0)
line((cx, y1), (cx, 1527), (1432, 1527), (1432, 1540))  # QuizHelp -> AssistantPdf
head(1432, 1550)
im.save(full)
im.crop((0, 0, im.width, round(im.height * .875))).save(Path(__file__).with_name("5.4a-navigation-student.png"))
print(im.size)
