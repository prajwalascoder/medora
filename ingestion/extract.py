import hashlib
import json
import re
from collections import Counter, defaultdict

import pymupdf

from .answers import agrees, map_numeric_labels, parse_key, solution_claims
from .io import atomic_bytes
from .layout import collect_entries, join_rectangles, split_question
from .models import Asset, Issue, Option, Question, Verification, WorkedSolution
from .pdf import ordered_text, overlap_ratio, source_box

CORRUPTION = re.compile(r'[\uFFFD\uF000-\uF8FF]|\(cid:\d+\)|=\s*""|</?[a-z][^>]*>|Ã[\x80-\xBF]|â[€\x80-\xBF]', re.I)


def record_issue(issues, code, detail, severity="review"):
    issues.append(Issue(code=code, detail=detail, severity=severity))


def text_from_segments(lines):
    by_page = defaultdict(list)
    for page, line in lines:
        by_page[page].append(line)
    sections = [ordered_text(by_page[page]) for page in sorted(by_page)]
    return "\n".join(section for section in sections if section) or None


def normalize_text(value):
    return " ".join((value or "").split()).casefold()


def text_fingerprint(stem, options):
    return [
        " ".join((stem or "").split()),
        [(option.label, " ".join((option.text or "").split())) for option in options],
    ]


def digest_json(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


class AssetWriter:
    def __init__(self, root, document, source_hash, dpi):
        self.root = root
        self.document = document
        self.source_hash = source_hash
        self.dpi = dpi

    def write(self, question_id, number, box, kind, index, option=None, context="question"):
        folder = {"question": "questions", "solution": "solutions"}.get(kind, "diagrams")
        box = pymupdf.Rect(box)
        page = self.document[number - 1]
        box &= page.rect
        path = (self.root / "data/assets" / folder / self.source_hash /
                f"dpi-{self.dpi}" / f"{question_id}-{context}-{kind}-{index:02d}-p{number}.png")
        # An interrupted document can reuse deterministic, lossless PNGs. The name
        # includes the geometry so a revised boundary cannot reuse an old crop.
        rect_hash = digest_json([round(coordinate, 3) for coordinate in box])[:12]
        path = path.with_stem(f"{path.stem}-{rect_hash}")
        if path.is_file():
            data = path.read_bytes()
            try:
                image = pymupdf.Pixmap(data)
                scale = self.dpi / 72
                expected_rect = (box * pymupdf.Matrix(scale, scale)).irect
                valid = (image.width, image.height) == (expected_rect.width, expected_rect.height)
            except (ValueError, RuntimeError):
                valid = False
        else:
            valid = False
        if not valid:
            data = page.get_pixmap(clip=box, dpi=self.dpi, alpha=False, annots=False).tobytes("png")
            atomic_bytes(path, data)
        reference = source_box(number, box)
        return Asset(**reference.model_dump(), path=path.relative_to(self.root).as_posix(), kind=kind,
                     sha256=hashlib.sha256(data).hexdigest(), dpi=self.dpi, option=option, context=context)


def visuals_to_assets(visuals, writer, qid, counters, option=None, context="question"):
    by_page = defaultdict(list)
    result = []
    for page, kind, box in visuals:
        if kind == "equation":
            by_page[page].append(box)
        else:
            result.append((page, "graphic_option" if option and kind == "graphic" else kind, box))
    for page, rectangles in by_page.items():
        result.extend((page, "equation", box + (-1.5, -1.5, 1.5, 1.5))
                      for box in join_rectangles(rectangles, 5, 3))
    assets = []
    for page, kind, box in sorted(result, key=lambda item: (item[0], item[2].y0, item[2].x0)):
        counters[(context, kind)] += 1
        assets.append(writer.write(qid, page, box, kind, counters[(context, kind)], option, context))
    return assets


def extract_worked_solution(entry, writer, qid, counters, source, option_labels):
    if entry is None:
        return None, []
    text_lines = []
    claims = []
    visuals = []
    original = []
    for index, segment in enumerate(entry.segments, 1):
        original.append(writer.write(qid, segment.page, segment.box, "solution", index, context="solution"))
        lines = [line for line in segment.lines if line.box.x0 > 55]
        text_lines.extend((segment.page, line) for line in lines)
        claims.extend(map_numeric_labels(claim, option_labels)
                      for claim in solution_claims(lines, segment.page, source.path))
        visuals.extend((segment.page, kind, box) for kind, rectangles in (
            ("graphic", segment.rasters), ("table", segment.tables), ("equation", segment.formulas),
        ) for box in rectangles if kind != "equation" or not any(
            overlap_ratio(raster, box) > .9 for raster in segment.rasters
        ))
    assets = visuals_to_assets(visuals, writer, qid, counters, context="solution")
    recognized = [claim for claim in claims if claim.status in {"accepted", "dropped"}]
    text = text_from_segments(text_lines)
    return WorkedSolution(
        text=text,
        text_complete=bool(text) and not assets and not CORRUPTION.search(text or ""),
        original_assets=original,
        answer=recognized[0] if recognized else (claims[0] if claims else None),
        explicit_answer_claims=claims,
    ), assets


def classify(stem, options):
    text = normalize_text(stem)
    if not options:
        return None
    if "assertion" in text and "reason" in text:
        return "assertion_reason"
    if re.search(r"match\s+(?:the|list|column)|\blist\s*-?\s*i\b.*\blist\s*-?\s*ii\b", text):
        return "match_the_following"
    if re.search(r"\b(?:two|following) statements\b|\bstatement\s+(?:i|1)\b", text):
        return "statement_based"
    return "multiple_choice"


def build_question(entry, writer, source, key, solutions, duplicated, metadata_issues, occurrence):
    number = entry.number
    qid = f"{source.examination.lower()}-{source.year}-{source.session}-{source.sha256[:16]}-{number:03d}"
    if occurrence > 1:
        qid += f"-{occurrence}"
    issues = list(metadata_issues)
    counters = Counter()
    stem_data, options_data, markers = split_question(entry)
    stem = text_from_segments(stem_data.lines)
    stem_assets = visuals_to_assets(stem_data.visuals, writer, qid, counters)
    question_assets = list(stem_assets)
    boxes = []
    crops = []
    for index, segment in enumerate(entry.segments, 1):
        box = source_box(segment.page, segment.box)
        boxes.append(box)
        crops.append(writer.write(qid, segment.page, segment.box, "question", index))
    pages = sorted({box.page for box in boxes})
    if len(pages) > 1:
        record_issue(issues, "cross_page_question", f"Question continues across pages {pages}.", "info")
    if duplicated:
        record_issue(issues, "duplicate_question_number", "Repeated question number within this source.", "structural")
    if not stem and not stem_assets:
        record_issue(issues, "missing_question_content", "No statement text or statement asset.", "structural")
    elif not stem:
        record_issue(issues, "visual_only_question_statement", "Statement requires reading the retained source figure.")
    if not entry.subject:
        record_issue(issues, "subject_unconfirmed", "Question is outside the proven subject boundaries.", "structural")
    graphic_reference = re.search(
        r"\b(?:figure|diagram|graph|structure|plot)\s+(?:shown|below|above|given)\b|\bas shown in the figure\b",
        stem or "", re.I,
    )
    if graphic_reference and not any(asset.kind in {"graphic", "table"} for asset in stem_assets):
        record_issue(issues, "possible_missing_diagram", "The statement refers to a graphic with no separate asset.")
    options = []
    for label in "ABCD":
        labels = markers.get(label, [])
        if not labels:
            record_issue(issues, "missing_option_label", f"Option {label} has no anchored label.", "structural")
            continue
        if len(labels) > 1:
            record_issue(issues, "duplicate_option_label", f"Option label {label} is ambiguous.", "structural")
        data = options_data[label]
        text = text_from_segments(data.lines)
        assets = visuals_to_assets(data.visuals, writer, qid, counters, option=label)
        if not text and not assets:
            record_issue(issues, "missing_option_content", f"Option {label} contains no captured content.", "structural")
        options.append(Option(label=label, text=text, text_complete=bool(text) and not assets
                              and not CORRUPTION.search(text or ""),
                              source=source_box(*labels[0][:2]), source_label=labels[0][2], assets=assets))
        question_assets.extend(assets)
    if any(asset.kind == "equation" for asset in question_assets):
        record_issue(issues, "question_equation_transcription_missing",
                     "Vector notation or positioned scientific symbols are retained as images. Text transcription is incomplete.")
    if any(asset.kind == "graphic_option" for asset in question_assets):
        record_issue(issues, "graphical_options", "One or more options are represented by source images.", "info")
    if any(CORRUPTION.search(text or "") for text in [stem, *(option.text for option in options)]):
        record_issue(issues, "corrupted_question_text",
                     "Source contains suspicious text encoding or embedded markup. Compare the original crop.")
    if len(key) > 1:
        record_issue(issues, "duplicate_key_entry", "Multiple key entries have the same number.", "structural")
    option_labels = {option.source_label: option.label for option in options}
    answer = map_numeric_labels(key[0], option_labels) if len(key) == 1 else None
    if not answer or answer.status == "unavailable":
        record_issue(issues, "missing_answer", "No usable publisher key entry.")
    elif answer.status == "unrecognized":
        record_issue(issues, "invalid_answer_reference", f"Unrecognized publisher key value {answer.raw!r}.")
    elif set(answer.options) - {option.label for option in options}:
        record_issue(issues, "invalid_answer_reference", "The key refers to an option that was not captured.", "structural")
    if len(solutions) > 1:
        record_issue(issues, "duplicate_solution_entry", "Multiple worked solutions have the same number.", "structural")
    solution, solution_assets = extract_worked_solution(
        solutions[0] if len(solutions) == 1 else None, writer, qid, counters, source, option_labels,
    )
    comparable = [claim for claim in solution.explicit_answer_claims
                  if claim.status in {"accepted", "dropped"}] if solution else []
    if not solution:
        record_issue(issues, "missing_solution", "No uniquely anchored worked solution was captured.")
    elif not comparable:
        record_issue(issues, "solution_answer_unconfirmed", "No supported explicit choice in the worked solution.")
    if any(asset.kind == "equation" for asset in solution_assets):
        record_issue(issues, "solution_equation_transcription_missing",
                     "Solution equations are retained as images. Text transcription is incomplete.")
    if solution and CORRUPTION.search(solution.text or ""):
        record_issue(issues, "corrupted_solution_text", "Worked solution contains suspicious source text.")
    matched = False
    if answer and answer.status in {"accepted", "dropped"} and comparable:
        comparisons = [agrees(answer, claim) for claim in comparable]
        matched = all(comparisons)
        if not matched:
            record_issue(issues, "answer_key_solution_mismatch", "Publisher key and explicit solution claims differ.")
    if answer and answer.status == "dropped":
        record_issue(issues, "publisher_dropped_question", "The publisher marks this question as dropped.")
    if not crops:
        record_issue(issues, "missing_question_image", "There is no original question crop.", "structural")
    issues.sort(key=lambda issue: issue.code)
    review = any(issue.severity != "info" for issue in issues)
    structural = not any(issue.severity == "structural" for issue in issues)
    status = answer.status if answer else "unavailable"
    eligible = structural and matched and not review and status == "accepted" and bool(crops)
    all_assets = question_assets + solution_assets
    hash_input = text_fingerprint(stem, options) + [
        (asset.kind, asset.option, asset.sha256) for asset in question_assets
    ]
    stem_complete = bool(stem) and not CORRUPTION.search(stem or "") and not any(
        asset.kind == "equation" for asset in stem_assets
    )
    return Question(
        id=qid, examination=source.examination, year=source.year, session=source.session,
        examination_date=source.examination_date, paper_code=source.paper_code, language=source.language,
        question_number=number, subject=entry.subject, question_type=classify(stem, options),
        question_content=stem, question_text_complete=stem_complete,
        answer_options=options, correct_options=answer.options if answer else [],
        answer_status=status, worked_solution=solution,
        mathematical_expressions=[asset for asset in all_assets if asset.kind == "equation"],
        diagram_assets=[asset for asset in all_assets if asset.kind != "equation"],
        original_question_image_assets=crops, source_pdf=source.path, source_pdf_sha256=source.sha256,
        source_page_numbers=pages, source_bounding_boxes=boxes, answer_key_source=answer,
        content_hash=digest_json(hash_input), extraction_warnings=issues,
        verification_status=Verification(
            structurally_validated=structural, publisher_answer_matched=matched,
            content_review_required=review, rejected=not structural, eligible_for_scored_exams=eligible,
        ),
    )


def extract_document(root, source, dpi):
    with pymupdf.open(root / source.path) as document:
        last = source.subject_boundaries[-1].last_page
        entries, orphans = collect_entries(document, range(source.subject_boundaries[0].first_page, last + 1),
                                           source.subject_boundaries)
        solution_entries, orphan_solutions = collect_entries(document, source.solution_pages)
        keys = parse_key(document, source)
        solutions = defaultdict(list)
        for entry in solution_entries:
            solutions[entry.number].append(entry)
        counts = Counter(entry.number for entry in entries)
        duplicates = sorted(number for number, count in counts.items() if count > 1)
        expected = set(range(1, (source.expected_questions or 0) + 1))
        missing = sorted(expected - counts.keys()) if expected else []
        extras = sorted(counts.keys() - expected) if expected else []
        metadata_warnings = [warning for warning in source.warnings if warning in {
            "incomplete_examination_metadata", "examination_date_year_conflict",
            "cover_title_differs_from_embedded_title", "multiple_distinct_documents_share_exam_metadata",
            "subject_boundaries_unconfirmed", "publisher_date_conflicts_with_official_session_notice",
        }]
        if source.session == "cancelled":
            metadata_warnings.append("publisher_labels_session_cancelled")
        metadata_issues = [
            Issue(code="examination_metadata_review", detail=warning) for warning in metadata_warnings
        ]
        writer = AssetWriter(root, document, source.sha256, dpi)
        occurrences = Counter()
        questions = []
        for entry in entries:
            occurrences[entry.number] += 1
            questions.append(build_question(
                entry, writer, source, keys[entry.number], solutions[entry.number],
                counts[entry.number] > 1, metadata_issues, occurrences[entry.number],
            ))
        return questions, {
            "missing": missing, "duplicates": duplicates, "unexpected": extras,
            "orphan_question_pages": orphans, "orphan_solution_pages": orphan_solutions,
            "key_numbers_without_questions": sorted(number for number, values in keys.items()
                                                    if values and number not in counts),
            "solution_numbers_without_questions": sorted(number for number, values in solutions.items()
                                                         if values and number not in counts),
        }
