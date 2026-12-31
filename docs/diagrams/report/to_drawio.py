"""Writes use-case-diagrams.drawio: the use case diagrams of draw.py as editable draw.io pages.

    python docs/diagrams/report/to_drawio.py     # overwrites the file, so not after editing it in draw.io
"""
import xml.etree.ElementTree as ET
from pathlib import Path

import draw

K = 4 / 3  # 9 pt labels become draw.io's normal size 12
OUT = Path(__file__).parent / "use-case-diagrams.drawio"
FONT = "html=1;fontFamily=Arial;fontColor=#000000;strokeColor=#000000;"


def page(book, title, cases, actors, links, rels, pic):
    diagram = ET.SubElement(book, "diagram", id=pic.name, name=title.removeprefix("SmartClass: "))
    model = ET.SubElement(diagram, "mxGraphModel", grid="1", gridSize="10", guides="1", tooltips="1", connect="1",
                          arrows="1", fold="1", page="1", pageScale="1", pageWidth="827", pageHeight="1169")
    root = ET.SubElement(model, "root")
    ET.SubElement(root, "mxCell", id="0")
    ET.SubElement(root, "mxCell", id="1", parent="0")

    def shape(k, value, style, x, y, w, h):
        c = ET.SubElement(root, "mxCell", id=k, value=value, style=style + FONT, vertex="1", parent="1")
        ET.SubElement(c, "mxGeometry", {"x": f"{x * K + 100:.1f}", "y": f"{y * K + 60:.1f}", "width": f"{w * K:.1f}",
                                        "height": f"{h * K:.1f}", "as": "geometry"})

    def line(k, a, b, style, value=""):
        c = ET.SubElement(root, "mxCell", id=k, value=value, style=style + FONT, edge="1", parent="1", source=a, target=b)
        ET.SubElement(c, "mxGeometry", {"relative": "1", "as": "geometry"})

    shape("system", title, "rounded=0;verticalAlign=top;spacingTop=6;fontStyle=1;fontSize=13;fillColor=#FFFFFF;",
          92, 0, 284, pic.h)
    for cid, s in cases:
        x, y, w, h = pic.boxes[cid]
        shape(cid, f"{cid}<br>{s}", "ellipse;whiteSpace=wrap;fontSize=12;fillColor=#FFFFFF;", x - w / 2, y - h / 2, w, h)
    for a in actors:
        x, y, _, _ = pic.boxes[a]
        shape(a, a, "shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;fontStyle=1;fontSize=12;fillColor=#FFFFFF;",
              x - 11, y - 25, 22, 44)
    for a, cs in links.items():
        left = actors[a][0] == "l"
        for cid in cs:
            line(f"{a}-{cid}", a, cid, f"endArrow=none;exitX={int(left)};exitY=0.5;exitPerimeter=0;"
                                       f"entryX={int(not left)};entryY=0.5;entryPerimeter=0;")
    for a, b, word in rels:
        line(f"{a}-{b}", a, b, "dashed=1;endArrow=open;endSize=8;fontSize=12;align=left;spacingLeft=6;", f"«{word}»")


def main():
    book, calls, uc = ET.Element("mxfile", host="app.diagrams.net"), [], draw.uc

    def record(name, title, cases, actors, links, rels, *rest):
        calls.append((title, cases, actors, links, rels))
        return uc(name, title, cases, actors, links, rels, *rest)

    draw.uc = record
    for pic in draw.usecases():
        page(book, *calls[-1], pic)
    ET.indent(book)
    ET.ElementTree(book).write(OUT, encoding="utf-8")


if __name__ == "__main__":
    main()
