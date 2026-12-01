import hashlib
import re
from dataclasses import dataclass
from pathlib import Path

import pymupdf

from .models import SourceBox

QUESTION_NUMBER = re.compile(r"(\d{1,3})\.")
OPTION = re.compile(r"\(([A-D1-4])\)")
TEXT_FLAGS = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES


@dataclass
class Line:
    box: pymupdf.Rect
    text: str
    spans: list[dict]

    @property
    def bold(self):
        return bool(self.spans[0]["flags"] & pymupdf.TEXT_FONT_BOLD)


def file_hash(path: Path) -> str:
    with path.open("rb") as source:
        digest = hashlib.sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
        return digest.hexdigest()


def source_box(page, rect):
    return SourceBox(page=page, bbox=tuple(round(value, 3) for value in rect))


def line_data(page):
    for block in page.get_text("dict", flags=TEXT_FLAGS)["blocks"]:
        for item in block.get("lines", []):
            spans = item["spans"]
            if spans:
                yield Line(pymupdf.Rect(item["bbox"]), "".join(span["text"] for span in spans), spans)


def clean_body(lines, bottom=747, right=554):
    return [line for line in lines if 81 <= line.box.y0 < bottom and line.box.x0 < right]


def page_markers(lines):
    return [
        (int(line.text.strip()[:-1]), line.box)
        for line in lines
        if 40 <= line.box.x0 <= 46 and line.bold and QUESTION_NUMBER.fullmatch(line.text.strip())
    ]


def midpoint(rect):
    return (rect.y0 + rect.y1) / 2


def contains_vertical(rect, box):
    return rect.y0 <= midpoint(box) < rect.y1


def union_rect(rects):
    result = pymupdf.Rect()
    for rect in rects:
        result |= rect
    return result


def overlap_ratio(outer, inner):
    intersection = outer & inner
    area = inner.width * inner.height
    return intersection.width * intersection.height / area if area else 0


def rows(lines, tolerance=2.8):
    groups = []
    for line in sorted(lines, key=lambda entry: (entry.box.y0, entry.box.x0)):
        if not groups or line.box.y0 - groups[-1][0].box.y0 > tolerance:
            groups.append([])
        groups[-1].append(line)
    return [sorted(group, key=lambda entry: entry.box.x0) for group in groups]


def text_rows(lines):
    """Join inline fragments split by the PDF's raised or lowered text runs."""
    def typography(line):
        height = max(span["size"] for span in line.spans)
        baselines = sorted(span["origin"][1] for span in line.spans if span["size"] >= height * .91)
        return baselines[len(baselines) // 2], height

    placed = sorted(((*typography(line), line) for line in lines), key=lambda item: (item[0], item[2].box.x0))
    groups = []
    for baseline, height, line in placed:
        matched = None
        for group in reversed(groups):
            another, font, leader = group[0]
            if baseline - another > max(3, min(6, max(height, font) * .55)):
                break
            if all(
                min(line.box.x1, piece.box.x1) - max(line.box.x0, piece.box.x0) < 2.5
                for _, _, piece in group
            ) and (line.box & leader.box).height > min(line.box.height, leader.box.height) * .25:
                matched = group
                break
        if matched is None:
            matched = []
            groups.append(matched)
        matched.append((baseline, height, line))
    return [sorted((line for _, _, line in group), key=lambda item: item.box.x0) for group in groups]


def script_regions(lines):
    """Retain source visuals where plain text flattens visible super/subscripts."""
    for group in text_rows(lines):
        spans = [span for line in group for span in line.spans if span["text"].strip()]
        for span in spans:
            box = pymupdf.Rect(span["bbox"])
            candidates = []
            for neighbor in spans:
                if neighbor["size"] < span["size"] * 1.09:
                    continue
                other = pymupdf.Rect(neighbor["bbox"])
                dx = min(abs(box.x0 - other.x1), abs(box.x1 - other.x0))
                dy = abs(span["origin"][1] - neighbor["origin"][1])
                if dx < 3 and 1.15 <= dy <= neighbor["size"] * .8:
                    candidates.append((dx, other))
            if candidates:
                neighbor = min(candidates, key=lambda item: item[0])[1]
                yield pymupdf.Rect(
                    max(min(box.x0, neighbor.x0), box.x0 - 12), min(box.y0, neighbor.y0),
                    min(max(box.x1, neighbor.x1), box.x1 + 12), max(box.y1, neighbor.y1),
                )


def ordered_text(lines):
    result = []
    for group in text_rows(lines):
        fragments = []
        prior = None
        for line in group:
            if prior is not None and line.box.x0 - prior.box.x1 > 7:
                fragments.append("\t")
            fragments.append(line.text)
            prior = line
        text = "".join(fragments).strip()
        if text:
            result.append(text)
    return "\n".join(result) or None


def is_formula_path(drawing):
    """The PracBee renderer paints equation glyphs as dark filled PDF paths."""
    color = drawing.get("fill")
    box = drawing["rect"]
    return (
        drawing["type"] == "f" and color is not None and len(color) == 3
        and all(abs(a - b) < 0.018 for a, b in zip(color, (0.1255, 0.1294, 0.1412)))
        and 0 < box.width < 420 and 0 < box.height < 95
        and 60 <= box.x0 < 553 and box.y0 >= 80 and box.y1 < 750
    )
