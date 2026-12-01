"""Audit the original question crops against source layout and answer boundaries."""
import re
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor

import pymupdf
from pydantic import BaseModel

from ingestion.layout import collect_entries, split_question
from ingestion.pdf import file_hash, line_data, page_markers

METHOD = "pracbee-source-geometry/1"
DISCLOSURE = re.compile(
    r"^\s*(?:scan for the answer|step-by-step hints|and solution on hive|answer key\b|worked solution\b|"
    r"(?:correct\s+)?answer\s*[:=]\s*(?:\(?[A-D1-4]\)?\b)|(?:worked\s+)?solution\s*:|"
    r"(?:correct\s+)?(?:answer|option)\s+is\s+\(?[A-D1-4]\)?)", re.I,
)


class ImageAudit(BaseModel):
    status: str
    reasons: list[str]
    method: str = METHOD
    segment_count: int
    option_labels: list[str]
    unsafe_answer_content: bool = False
    solution_images_available: bool = False


def requires_image(row):
    return row.presentation != "text" or not row.question_text_reliable


def intersects(a, b):
    overlap = a & b
    return overlap.width * overlap.height > .2


def contains(rect, item):
    return (rect + (-.7, -.7, .7, .7)).contains(item)


def disclosures(page, lines, drawings, images):
    sensitive = [line.box for line in lines if DISCLOSURE.search(line.text)]
    for item in drawings:
        rect = pymupdf.Rect(item["rect"])
        fill = item.get("fill")
        # The branded worksheet paints answer QRs as a single compound path.
        if fill and max(fill) < .16 and len(item["items"]) >= 90 and rect.x0 > .68 * page.rect.width:
            if 18 <= rect.width <= 150 and .72 < rect.height / rect.width < 1.35:
                sensitive.append(rect)
    for item in images:
        rect = pymupdf.Rect(item["bbox"])
        if rect.x0 > .75 * page.rect.width and 22 < rect.width < 140 and .85 < rect.height / rect.width < 1.16:
            sensitive.append(rect)
    for link in page.get_links():
        uri = link.get("uri", "").lower()
        rect = link["from"]
        if "hive" in uri and rect.x0 > .68 * page.rect.width and 75 < rect.y0 < 750:
            sensitive.append(rect)
    return sensitive


def verify_png(root, asset):
    path = root / asset.path
    if not path.is_file() or (root / "data/assets").resolve() not in path.resolve().parents:
        return False
    try:
        if asset.dpi < 200 or file_hash(path) != asset.sha256:
            return False
        with path.open("rb") as handle:
            header = handle.read(24)
        if header[:8] != b"\x89PNG\r\n\x1a\n":
            return False
        width, height = (int.from_bytes(header[i:i+4], "big") for i in (16, 20))
        box = pymupdf.Rect(asset.bbox)
        return abs(width - box.width * asset.dpi / 72) <= 3 and abs(height - box.height * asset.dpi / 72) <= 3
    except OSError:
        return False


def audit_question(root, row, entry, page_info):
    q = row.original
    images = q.original_question_image_assets
    solution_available = bool(q.worked_solution and q.worked_solution.original_assets and
                              all((root / asset.path).is_file() for asset in q.worked_solution.original_assets))
    labels = []
    reasons = []
    if not entry:
        reasons.append("source_question_anchor_unavailable")
    if not images or not all(verify_png(root, asset) for asset in images):
        reasons.append("original_crop_digest_size_or_resolution_failed")
    if any(issue.severity == "blocking" and issue.scope in {"question", "source"} for issue in row.findings):
        reasons.append("existing_source_content_blocker")
    unsafe = False
    by_page = {asset.page: pymupdf.Rect(asset.bbox) for asset in images}
    if len(by_page) != len(images) or not set(by_page) <= set(page_info):
        reasons.append("crop_page_outside_question_section")
    for number, clip in by_page.items():
        if number not in page_info:
            continue
        page, obstacles, anchors = page_info[number]
        if not page.contains(clip):
            reasons.append("crop_outside_source_page")
        if any(intersects(clip, rect) for rect in obstacles):
            unsafe = True
            reasons.append("answer_link_qr_or_solution_overlap")
        if any(marker != q.question_number and intersects(clip, rect) for marker, rect in anchors):
            reasons.append("adjacent_question_overlap")
    if entry:
        if [seg.page for seg in entry.segments] != [asset.page for asset in images]:
            reasons.append("source_segments_do_not_match_crop_order")
        stem, options, markers = split_question(entry)
        labels = sorted(label for label, hits in markers.items() if len(hits) == 1)
        if labels != list("ABCD") or [option.label for option in q.answer_options] != list("ABCD"):
            reasons.append("four_option_anchors_unproven")
        for label in "ABCD":
            if not options[label].lines and not options[label].visuals:
                reasons.append("option_content_missing_in_source")
            for number, box, _ in markers[label]:
                if number not in by_page or not contains(by_page[number], box):
                    reasons.append("option_label_outside_crop")
        if not stem.lines and not stem.visuals:
            reasons.append("question_stem_unproven")
        for segment in entry.segments:
            clip = by_page.get(segment.page)
            if not clip:
                continue
            components = [line.box for line in segment.lines] + segment.rasters + segment.formulas + segment.tables
            if any(not contains(clip, rect) for rect in components):
                reasons.append("question_content_outside_crop")
        for asset in [*q.mathematical_expressions, *q.diagram_assets]:
            if asset.context == "question" and asset.kind != "equation":
                clip = by_page.get(asset.page)
                if clip is None or not contains(clip, pymupdf.Rect(asset.bbox)):
                    reasons.append("graphical_asset_outside_crop")
    return ImageAudit(status="passed" if not reasons else "blocked", reasons=sorted(set(reasons)),
                      segment_count=len(images), option_labels=labels, unsafe_answer_content=unsafe,
                      solution_images_available=solution_available)


def audit_source(job):
    root, source, members = job
    path = root / source.path
    if source.layout != "pracbee_single_column_v2" or not source.subject_boundaries:
        raise ValueError(f"Unsupported source layout for the Phase 2.5 crop audit: {source.path}")
    target_pages = {page for row in members for page in row.original.source_page_numbers}
    scopes = source.subject_boundaries
    page_info = {}

    with pymupdf.open(path) as document:
        end = min((scopes[-1].last_page + 1), *(source.answer_key_pages + source.solution_pages + [len(document) + 1]))
        entries, _ = collect_entries(document, range(scopes[0].first_page, end), scopes)
        for number in sorted(target_pages):
            if scopes[0].first_page <= number < end:
                page = document[number - 1]
                lines = list(line_data(page))
                cues = disclosures(page, lines, page.get_cdrawings(), page.get_image_info())
                page_info[number] = (page.rect, cues, page_markers(lines))
    by_number = {}
    repeated = set()
    for entry in entries:
        if entry.number in by_number:
            repeated.add(entry.number)
        by_number[entry.number] = entry
    valid_hash = file_hash(path) == source.sha256
    result = []
    for row in members:
        q = row.original
        entry = by_number.get(q.question_number) if valid_hash and q.source_pdf_sha256 == source.sha256 else None
        if entry and (entry.number in repeated or entry.subject != q.subject):
            entry = None
        result.append((row.id, audit_question(root, row, entry, page_info)))
    return result


def audit_crops(root, rows, inventory, workers=1):
    grouped = defaultdict(list)
    for row in rows:
        if requires_image(row):
            grouped[row.original.source_pdf].append(row)
    jobs = [(root, inventory[path], members) for path, members in grouped.items()]
    if workers == 1:
        for job in jobs:
            yield from audit_source(job)
        return
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for result in pool.map(audit_source, jobs):
            yield from result


def variant_payload(row, audit):
    q = row.original
    if audit.status != "passed":
        raise ValueError("A visual practice payload requires a clean source crop")
    return {
        "id": row.id, "exam": q.examination, "year": q.year, "session": q.session,
        "source_pdf": q.source_pdf, "source_pdf_sha256": q.source_pdf_sha256,
        "question_number": q.question_number, "display_mode": "ordered_question_images",
        "segment_paths": [image.path for image in q.original_question_image_assets],
        "segments": [image.model_dump(mode="json") for image in q.original_question_image_assets],
        "option_controls": [{"id": option.label, "source_label": option.source_label,
                             "images": [asset.path for asset in option.assets if asset.kind == "graphic_option"
                                        and any(asset.page == image.page and contains(
                                            pymupdf.Rect(image.bbox), pymupdf.Rect(asset.bbox))
                                                for image in q.original_question_image_assets)]}
                            for option in q.answer_options],
        "zoom": {"native_images": True, "min_percent": 100, "max_percent": 300},
        "machine_readable_text_complete": False,
    }
