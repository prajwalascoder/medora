import logging
import os
import re
from collections import Counter
from datetime import date
from pathlib import Path

import pymupdf

from .io import atomic_csv, atomic_json
from .models import SourceInventory, SubjectBoundary
from .pdf import clean_body, file_hash, is_formula_path, line_data, midpoint, overlap_ratio, page_markers

from .references import check_historical_metadata

LOG = logging.getLogger(__name__)
SUBJECTS = ("Physics", "Chemistry", "Biology")
LAYOUT = "pracbee_single_column_v2"
REPORT_SOURCE_FIELDS = tuple(SourceInventory.model_fields)
PDF_HEADER = re.compile(rb"(?m)^%PDF-[0-9]\.[0-9][\r\n]")


def discover(root):
    for directory, names, files in os.walk(root):
        relative = Path(directory).relative_to(root)
        generated = relative.parts == ("data",)
        if generated:
            names[:] = [name for name in names if name not in {
                "assets", "processed", "verified", "review", "extracted", "phase2_sources", "phase2_cache",
            }]
        names[:] = sorted(name for name in names if name not in {
            ".git", ".venv", "node_modules", "__pycache__", ".pytest_cache",
        })
        for name in sorted(files):
            path = Path(directory) / name
            try:
                with path.open("rb") as handle:
                    prefix = handle.read(1024)
                if path.suffix.lower() == ".pdf" or PDF_HEADER.search(prefix):
                    yield path
            except OSError as err:
                LOG.warning("Cannot inspect %s: %s", path, err)


def after_heading(text, heading):
    match = re.search(rf"(?m)^{heading}\s*\n([^\n]+)", text)
    return match.group(1).strip() if match else None


def cover_date(value):
    if value:
        match = re.fullmatch(r"(\d{1,2}) ([A-Za-z]+) (\d{4})", value)
        months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".lower().split()
        if match and match[2][:3].lower() in months:
            try:
                return date(int(match[3]), months.index(match[2][:3].lower()) + 1, int(match[1]))
            except ValueError:
                return None
    return None


def identify_title(title):
    match = re.fullmatch(r"(RE-NEET|NEET(?:\s*\(UG\))?|AIPMT)\s+((?:19|20)\d\d)(.*)", title or "", re.I)
    if not match:
        return None, None, None
    exam, year, suffix = match.groups()
    suffix = suffix.strip().strip("()").lower()
    if exam.upper() == "RE-NEET":
        session = "re_examination"
    elif not suffix:
        session = "main"
    else:
        session = {
            "prelims": "preliminary", "preliminary": "preliminary", "mains": "mains",
            "cancelled paper": "cancelled", "karnataka": "karnataka", "manipur": "manipur", "odisha": "odisha",
            "re-examination": "re_examination", "phase 1": "phase_1", "phase 2": "phase_2",
            "phase 3": "phase_3",
        }.get(suffix)
    return ("AIPMT" if exam.upper() == "AIPMT" else "NEET"), int(year), session


def section_reference(cover, heading, count=False):
    extra = r"\n(\d+)[^\n]*" if count else ""
    pattern = rf"(?im)^{heading}{extra}\s*\np\.\s*(\d+)\s*$"
    match = re.search(pattern, cover)
    return tuple(map(int, match.groups())) if match else None


def inspect_document(root, path, digest):
    item = SourceInventory(filename=path.name, path=path.relative_to(root).as_posix(), sha256=digest)
    with pymupdf.open(path) as document:
        item.pages = len(document)
        if not document.is_pdf or document.needs_pass or not len(document):
            item.warnings.append("document_unreadable_or_encrypted")
            return item
        cover = document[0].get_text()
        title_match = re.search(r"(?mi)^([^\n]+)\nQuestion paper[^\n]*", cover)
        item.original_title = title_match[1].strip() if title_match else None
        if item.original_title and re.match(r"^(?:19|20)\d{2}", item.original_title):
            item.original_title = f"NEET {item.original_title}"
        item.examination, item.year, item.session = identify_title(item.original_title)
        item.examination_date = cover_date(after_heading(cover, "EXAM DATE"))
        item.language = after_heading(cover, "LANGUAGE")
        count = after_heading(cover, "QUESTIONS")
        item.expected_questions = int(count) if count and count.isdecimal() else None
        code_match = re.search(r"(?im)^(?:paper|booklet|test booklet)\s*code\s*[:#]?\s*([A-Z0-9-]{1,12})\s*$", cover)
        item.paper_code = code_match[1] if code_match else None
        branded = "PRACBEE" in cover and "INSIDE THIS PDF" in cover and "Worked solutions" in cover
        cover_key = section_reference(cover, "Answer key")
        cover_solution = section_reference(cover, "Worked solutions")
        subject_refs = [(subject, section_reference(cover, subject, count=True)) for subject in SUBJECTS]
        headings = {}
        numbered = {}
        page_typography = {}
        continuation = {}
        image_count = body_images = 0
        formula_found = False
        narrative_pages = 0
        for page in document:
            number = page.number + 1
            lines = clean_body(list(line_data(page)))
            for line in lines:
                text = line.text.strip()
                if number > 1 and line.bold and 48 <= line.box.x0 <= 59 and text in (*SUBJECTS, "Answer Key", "Solutions"):
                    headings.setdefault(text, (number, line.box.y0))
            image_info = page.get_image_info()
            image_count += len(image_info)
            body_images += sum(pymupdf.Rect(image["bbox"]).y0 >= 96 for image in image_info)
            substantive = any(line.box.x0 < 485 for line in lines) and number > 1
            narrative_pages += substantive
            if not substantive and number > 1 and any(
                overlap_ratio(pymupdf.Rect(image["bbox"]), page.rect) > .65
                for image in image_info
            ):
                item.image_only_pages.append(number)
            if branded:
                anchors = page_markers(lines)
                numbered[number] = sorted(anchors, key=lambda marker: marker[1].y0)
                page_typography[number] = Counter(
                    round(line.spans[0]["size"], 2) for line in lines if 59 <= line.box.x0 <= 240
                )
                cutoff = min((box.y0 for _, box in anchors), default=751.5) - 4.5
                body_lines = [
                    line for line in lines if midpoint(line.box) < cutoff and 59 <= line.box.x0 < 483
                ]
                continuation[number] = bool(body_lines) or any(
                    60 <= image["bbox"][0] < 490 and 83 <= image["bbox"][1] < cutoff
                    for image in image_info
                )
                if not formula_found and number > 1 and "Answer Key" not in headings:
                    formula_found = any(is_formula_path(drawing) for drawing in page.get_drawings())
        item.embedded_image_placements = image_count
        item.body_image_placements = body_images
        item.content_origin = (
            "mixed_text_and_image_only_pages" if item.image_only_pages and narrative_pages
            else "image_only" if item.image_only_pages else "digitally_generated" if branded
            else "selectable_text_origin_unconfirmed" if narrative_pages else None
        )
        item.mathematical_equation_format = "outlined_vector_glyphs_and_selectable_text" if formula_found else None
        item.metadata_evidence = "publisher_cover_page_1_and_internal_headings" if branded else None
        key_start = headings.get("Answer Key", (None,))[0]
        solution_start = headings.get("Solutions", (None,))[0]
        if key_start and solution_start and solution_start <= key_start:
            item.warnings.append("solution_heading_precedes_key")
        item.answer_key_available = bool(key_start) if branded or key_start else None
        item.worked_solutions_available = bool(solution_start) if branded or solution_start else None
        if key_start:
            item.answer_key_pages = list(range(key_start, solution_start if solution_start and solution_start > key_start else len(document) + 1))
        if solution_start:
            item.solution_pages = list(range(solution_start, len(document) + 1))
        for value, observed, field in (
            (cover_key, key_start, "answer_key"), (cover_solution, solution_start, "worked_solutions"),
        ):
            if value and value[0] != observed:
                item.warnings.append(f"{field}_cover_page_disagrees_with_internal_heading")
        content_end = min([n for n in [key_start, solution_start, len(document) + 1] if n])
        if branded and all(reference for _, reference in subject_refs):
            starts = [reference[1] for _, reference in subject_refs]
            counts = [reference[0] for _, reference in subject_refs]
            positions = [headings.get(subject, (None, None)) for subject in SUBJECTS]
            confirmed_pages = starts == [position[0] for position in positions]
            if confirmed_pages and positions == sorted(set(positions)) and starts[-1] < content_end:
                item.layout = LAYOUT
                last = 0
                stops = positions[1:] + [(content_end, 0)]
                for index, (subject, start) in enumerate(zip(SUBJECTS, positions)):
                    stop = stops[index]
                    observed = [(page, number) for page in range(start[0], min(stop[0] + 1, content_end))
                                for number, box in numbered[page] if start <= (page, box.y0) < stop]
                    previous_at_top = continuation.get(stop[0], False) and stop[1] >= 135
                    last_page = stop[0] if previous_at_top else stop[0] - 1
                    item.subject_boundaries.append(SubjectBoundary(
                        subject=subject, first_page=start[0], last_page=max(
                            last_page, observed[-1][0] if observed else start[0]
                        ), first_heading_y=round(start[1], 3),
                        expected_questions=counts[index], declared_first_question=last + 1,
                        declared_last_question=last + counts[index],
                        observed_first_question=observed[0][1] if observed else None,
                        observed_last_question=observed[-1][1] if observed else None,
                        observed_question_count=len(observed),
                    ))
                    last += counts[index]
                    if len(observed) != counts[index]:
                        item.warnings.append(f"{subject.lower()}_cover_count_disagrees_with_numbered_questions")
                font_sizes = sum((page_typography[page] for page in range(starts[0], content_end)), Counter())
                body_size = font_sizes.most_common(1)[0][0] if font_sizes else None
                item.layout_details = {
                    "page_width_points": round(document[starts[0] - 1].rect.width, 2),
                    "page_height_points": round(document[starts[0] - 1].rect.height, 2),
                    "body_font_size_points": body_size,
                    "spacing": "compact" if body_size is not None and body_size < 10 else "regular",
                    "questions_per_layout": "single_column",
                    "options_per_row": "coordinate_detected",
                    "key_layout": "tabular" if key_start else None,
                    "key_spans_multiple_pages": len(item.answer_key_pages) > 1,
                    "shares_subject_boundary_page": any(
                        first.last_page == second.first_page
                        for first, second in zip(item.subject_boundaries, item.subject_boundaries[1:])
                    ),
                }
                all_numbers = [number for page in range(starts[0], content_end) for number, _ in numbered[page]]
                prior = None
                for page in range(starts[0], content_end):
                    if page != starts[0] and continuation[page] and prior is not None:
                        item.cross_page_questions.append(prior)
                    if numbered[page]:
                        prior = numbered[page][-1][0]
                item.cross_page_questions = sorted(set(item.cross_page_questions))
                item.observed_question_count = len(all_numbers)
                item.question_numbering = "publisher_subject_grouped_sequential"
                if all_numbers != list(range(1, len(all_numbers) + 1)):
                    item.warnings.append("nonsequential_or_duplicate_numbering")
                if last != item.expected_questions or len(all_numbers) != item.expected_questions:
                    item.warnings.append("cover_count_disagrees_with_numbered_questions")
            else:
                item.warnings.append("subject_boundaries_unconfirmed")
        if item.layout == "unsupported":
            item.warnings.append("unsupported_layout_requires_manual_inspection")
        if not all((item.examination, item.year, item.session, item.examination_date, item.language)):
            item.warnings.append("incomplete_examination_metadata")
        if not item.paper_code:
            item.warnings.append("paper_code_unavailable")
        if item.examination_date and item.examination_date.year != item.year:
            item.warnings.append("examination_date_year_conflict")
        embedded_title = (document.metadata or {}).get("title", "").split(" — ", 1)[0].strip()
        if embedded_title and item.original_title and embedded_title != item.original_title:
            item.warnings.append("cover_title_differs_from_embedded_title")
        return item


def build_inventory(root):
    result = []
    seen = {}
    for path in discover(root):
        digest = file_hash(path)
        if digest in seen:
            item = seen[digest].model_copy(update={
                "filename": path.name, "path": path.relative_to(root).as_posix(),
                "duplicate_of": seen[digest].path,
            })
        else:
            try:
                item = inspect_document(root, path, digest)
            except (pymupdf.FileDataError, RuntimeError, ValueError) as err:
                LOG.warning("Could not inspect %s: %s", path, err)
                item = SourceInventory(filename=path.name, path=path.relative_to(root).as_posix(),
                                       sha256=digest, warnings=["document_inspection_failed"])
            check_historical_metadata(item)
            seen[digest] = item
        result.append(item)
        LOG.info("Inspected %s (%s pages, %s numbered questions)", item.path, item.pages,
                 item.observed_question_count)
    conflicts = Counter(
        (source.examination, source.year, source.session, source.paper_code, source.language)
        for source in result if not source.duplicate_of and source.session
    )
    for source in result:
        signature = (source.examination, source.year, source.session, source.paper_code, source.language)
        if conflicts[signature] > 1:
            source.warnings.append("multiple_distinct_documents_share_exam_metadata")
    return result


def write_inventory(root, inventory):
    rows = [source.model_dump(mode="json") for source in inventory]
    atomic_json(root / "reports/source_inventory.json", rows)
    atomic_csv(root / "reports/source_inventory.csv", REPORT_SOURCE_FIELDS, rows)
