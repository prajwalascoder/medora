"""Coordinate adapter for the inspected single-column PracBee export family."""
from collections import defaultdict
from dataclasses import dataclass, field

import pymupdf

from .pdf import (
    OPTION, clean_body, contains_vertical, is_formula_path, line_data, midpoint, overlap_ratio,
    page_markers, rows, script_regions, union_rect,
)

TOP, BOTTOM = 81, 749
LEFT, BODY_RIGHT = 40, 556
NUMERIC_LABELS = dict(zip("1234", "ABCD"))


@dataclass
class Segment:
    page: int
    box: pymupdf.Rect
    lines: list
    rasters: list
    formulas: list
    tables: list


@dataclass
class Entry:
    number: int
    subject: object = None
    segments: list = field(default_factory=list)


@dataclass
class Content:
    lines: list = field(default_factory=list)
    visuals: list = field(default_factory=list)


def page_contents(page, right):
    lines = clean_body(list(line_data(page)), BOTTOM, right)
    lines = [line for line in lines if line.text.strip() not in {
        "Scan for the answer,", "step-by-step hints,", "and solution on Hive.",
    } and not (
        line.bold and 48 <= line.box.x0 <= 59 and line.text.strip() in
        {"Physics", "Chemistry", "Biology", "Answer Key", "Solutions"}
    )]
    rasters = [pymupdf.Rect(image["bbox"]) for image in page.get_image_info()
               if TOP - 5 <= image["bbox"][1] < BOTTOM and 60 <= image["bbox"][0] < right]
    drawings = page.get_drawings()
    formulas = [item["rect"] for item in drawings if is_formula_path(item) and item["rect"].x0 < right]
    formulas.extend(script_regions([line for line in lines if line.box.x0 >= 59]))
    # Rendered HTML tables use narrow colored filled rectangles for cell borders.
    borders = [item["rect"] for item in drawings if item.get("fill") and len(item["fill"]) == 3 and 59 < item["rect"].x0 < right
               and TOP <= item["rect"].y0 < BOTTOM and item["rect"].y1 <= BOTTOM
               and all(abs(a - b) < .025 for a, b in zip(item["fill"], (.6118, .6392, .6863)))
               and (item["rect"].width <= 1.5 or item["rect"].height <= 1.5)]
    tables = [box for box in join_rectangles(borders, 2, 2) if box.width > 55 and box.height > 22]
    return lines, rasters, formulas, tables


def collect_entries(document, page_numbers, subjects=()):
    entries = []
    orphan_pages = []
    active = None
    right = BODY_RIGHT
    for number in page_numbers:
        page = document[number - 1]
        lines, rasters, formulas, tables = page_contents(page, right)
        anchors = sorted(page_markers(lines), key=lambda marker: marker[1].y0)
        starts = [(None, TOP), *((marker, box.y0 - 4.5) for marker, box in anchors)]
        for index, (marker, start) in enumerate(starts):
            end = starts[index + 1][1] if index + 1 < len(starts) else BOTTOM
            if end <= start:
                continue
            clip = pymupdf.Rect(LEFT, start, min(right, page.rect.x1), min(end, page.rect.y1))
            local_lines = [line for line in lines if contains_vertical(clip, line.box)]
            visual_lists = [
                [item for item in visuals if contains_vertical(clip, item)]
                for visuals in (rasters, formulas, tables)
            ]
            visible = [line.box for line in local_lines] + [
                item for visuals in visual_lists for item in visuals
            ]
            if not visible:
                continue
            if marker is not None:
                subject = next((scope.subject for scope in reversed(subjects)
                                if (scope.first_page, scope.first_heading_y) <= (number, start + 4.5)), None)
                active = Entry(marker, subject)
                entries.append(active)
            if active is None:
                orphan_pages.append(number)
                continue
            bounds = union_rect(visible)
            crop = pymupdf.Rect(
                clip.x0, max(clip.y0, bounds.y0 - 3), min(page.rect.x1, max(481.5, bounds.x1 + 4)),
                min(clip.y1, bounds.y1 + 4),
            )
            active.segments.append(Segment(number, crop, local_lines, *visual_lists))
    return entries, sorted(set(orphan_pages))


def join_rectangles(rects, x_padding, y_padding):
    groups = []
    for rect in sorted(rects, key=lambda box: (box.y0, box.x0)):
        touching = []
        for index, group in enumerate(groups):
            if (rect.x0 <= group.x1 + x_padding and rect.x1 >= group.x0 - x_padding
                    and rect.y0 <= group.y1 + y_padding and rect.y1 >= group.y0 - y_padding):
                touching.append(index)
        combined = pymupdf.Rect(rect)
        for index in reversed(touching):
            combined |= groups.pop(index)
        groups.append(combined)
    return sorted(groups, key=lambda box: (box.y0, box.x0))


def original_marker_label(line):
    match = OPTION.match(line.spans[0]["text"].strip())
    if match and line.bold and 59 <= line.box.x0 < 470:
        return match[1]
    return None


def marker_label(line):
    label = original_marker_label(line)
    return NUMERIC_LABELS.get(label, label)


def option_cell(markers, box):
    if not markers:
        return None
    label = markers[0][0]
    for candidate, marker in markers[1:]:
        if box.x0 < marker.x0 - 2:
            break
        label = candidate
    return label


def split_question(entry):
    stem = Content()
    options = defaultdict(Content)
    source_labels = defaultdict(list)
    active = []
    candidates = [(segment.page, line) for segment in entry.segments
                  for group in rows(line for line in segment.lines if marker_label(line)) for line in group]
    # The author can use numbered statements above the actual answer grid.
    # Prefer the last complete sequence of labels in one family.
    collected = {"DCBA": [], "4321": []}
    for item in reversed(candidates):
        original_label = original_marker_label(item[1])
        sequence = "4321" if original_label.isdecimal() else "DCBA"
        group = collected[sequence]
        if original_label == sequence[len(group)]:
            group.append(item)
            if len(group) == 4:
                candidates = group
                break
    marker_ids = {id(line) for _, line in candidates}
    for segment in entry.segments:
        marker_lines = [line for line in segment.lines if id(line) in marker_ids]
        marker_rows = []
        for group in rows(marker_lines):
            for line in group:
                source_labels[marker_label(line)].append((segment.page, line.box, original_marker_label(line)))
            marker_rows.append((group[0].box.y0, [(marker_label(line), line.box) for line in group]))

        def owner(box, visual=False):
            preceding = active
            for y, markers in marker_rows:
                threshold = y - 6 if visual else y - 2
                if (box.y0 if visual else midpoint(box) - 4) < threshold:
                    break
                preceding = markers
            return option_cell(preceding, box)

        for line in segment.lines:
            if line.box.x0 < 59:
                continue
            label = marker_label(line) if id(line) in marker_ids else None
            if label:
                text = OPTION.sub("", line.text.lstrip(), count=1)
                if text.strip():
                    options[label].lines.append((segment.page, type(line)(line.box, text.lstrip(), line.spans)))
                continue
            label = owner(line.box)
            (options[label] if label else stem).lines.append((segment.page, line))
        for kind, rectangles in (("graphic", segment.rasters), ("table", segment.tables),
                                 ("equation", segment.formulas)):
            for box in rectangles:
                if kind == "equation" and any(overlap_ratio(raster, box) > .9 for raster in segment.rasters):
                    continue
                label = owner(box, True)
                (options[label] if label else stem).visuals.append((segment.page, kind, box))
        if marker_rows:
            active = marker_rows[-1][1]
    return stem, options, source_labels
