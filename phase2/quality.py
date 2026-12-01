import re
import unicodedata
from collections import Counter

from .models import Finding, Readiness

NOTATION = re.compile(r"(?:\^\s*(?:$|[.,;])|_\s*(?:$|[.,;])|[×±=]\s*(?:$|[.,;]))", re.M)
CHEMICAL = re.compile(r"\b(?:[A-Z][a-z]?\d*){2,}(?:[+−-]|\d)\b")
FIGURE = re.compile(r"\b(?:as shown in (?:the )?|refer to (?:the )?)(?:figure|diagram|graph)\b", re.I)
CORRUPT = re.compile(r'[\uFFFD\uF000-\uF8FF]|\(cid:\d+\)|=\s*""|</?[a-z][^>]*>', re.I)


def scientific_checks(question, root, source, visual_review=None):
    findings = []

    def add(code, detail, scope="question", severity="review"):
        findings.append(Finding(code=code, detail=detail, scope=scope, severity=severity))

    raw = question.question_content or ""
    options = question.answer_options
    values = [raw, *(option.text or "" for option in options)]
    original = question.original_question_image_assets
    asset_path = root / "data/assets"
    image_asset_valid = all(
        (root / asset.path).is_file() and (root / asset.path).stat().st_size > 0
        and str((root / asset.path).resolve()).startswith(str(asset_path.resolve()) + "/")
        for asset in original
    )
    source_valid = bool(
        source and (root / question.source_pdf).is_file() and source["sha256"] == question.source_pdf_sha256
        and all(1 <= asset.page <= source["pages"] for asset in original)
    )
    crop_valid = (
        bool(original) and image_asset_valid and source_valid
        and [asset.page for asset in original] == question.source_page_numbers
        and [asset.bbox for asset in original] == [box.bbox for box in question.source_bounding_boxes]
    )
    if not crop_valid:
        add("source_or_crop_incomplete", "Source identity, ordered question crop pages or geometry failed.",
            "source", "blocking")
    expected_labels = ["A", "B", "C", "D"]
    if [option.label for option in options] != expected_labels:
        add("missing_or_unordered_options", "The question must have four distinct ordered choices.",
            severity="blocking")
    native = [option.source_label for option in options]
    if native not in (expected_labels, ["1", "2", "3", "4"], [None] * 4):
        add("incorrect_source_option_order", "Original labels do not form a known ordered choice sequence.",
            severity="blocking")
    if any(not option.text and not option.assets for option in options):
        add("missing_option_content", "At least one option lacks both text and a visual asset.", severity="blocking")
    if not raw.strip():
        add("incomplete_statement_text", "Reading the complete statement requires a source crop.")
    if any(CORRUPT.search(value) or any(unicodedata.category(ch) in {"Cc", "Cs"} and ch not in "\n\r\t"
                                       for ch in value) for value in values):
        add("corrupted_symbols_or_markup", "Source wording contains damaged symbols or renderer markup.",
            severity="blocking")
    if any(NOTATION.search(value) for value in values):
        add("possibly_broken_notation", "An operator or scientific marker has no visible operand in text.")
    if question.subject == "Chemistry" and any(CHEMICAL.search(value) and (
        value.count("(") != value.count(")") or value.count("[") != value.count("]")
    ) for value in values):
        add("possibly_broken_chemical_formula", "Chemistry text has unmatched brackets near a formula.")
    if any(asset.context == "question" for asset in question.mathematical_expressions):
        add("math_or_scripts_missing_in_text", "Use the original crop for equations and raised or lowered glyphs.")
    if question.worked_solution and any(asset.context == "solution" for asset in question.mathematical_expressions):
        add("solution_math_or_scripts_missing_in_text", "Use the original solution crop for notation.", "solution")
    diagrams = [asset for asset in question.diagram_assets if asset.context == "question"]
    if FIGURE.search(raw) and not diagrams:
        add("diagram_reference_without_asset", "The wording refers to a figure without a matching asset.",
            severity="blocking")
    if diagrams and not all((root / asset.path).is_file() and (root / asset.path).stat().st_size > 0
                            for asset in diagrams):
        add("diagram_asset_missing", "At least one referenced question visual is absent.", severity="blocking")
    if len(question.source_page_numbers) > 1:
        add("multi_page_question", "Display the original segments in their stored order.", severity="info")
    if not question.worked_solution:
        add("worked_solution_unavailable", "The publisher worked solution was unavailable.", "solution")
    if question.worked_solution and CORRUPT.search(question.worked_solution.text or ""):
        add("corrupted_solution_symbols_or_markup", "The solution text has damaged symbols.", "solution")
    for code, severity, scope in (
        ("corrupted_question_text", "blocking", "question"),
        ("possible_missing_diagram", "blocking", "question"),
        ("examination_metadata_review", "review", "source"),
    ):
        for issue in question.extraction_warnings:
            if issue.code == code:
                add(f"phase1_{code}", issue.detail, scope, severity)
    if visual_review:
        add("visual_review_evidence", visual_review, "source", "info")
    return findings, crop_valid


def evaluate_readiness(question, content, answer, classification, difficulty, findings, *,
                       crop_valid, reliable, safe_solution, visual_review, require_official=False):
    blocking_question = any(issue.severity == "blocking" and issue.scope in {"question", "source"}
                            for issue in findings)
    archive = crop_valid and not question.verification_status.rejected
    rejected = not archive
    usable = answer.status in {"official_verified", "publisher_verified", "independently_calculated"}
    graphical_choices = question.question_text_complete and all(
        (option.text_complete and option.text) or any(asset.kind == "graphic_option" for asset in option.assets)
        for option in question.answer_options
    ) and not any(issue.code in {"math_or_scripts_missing_in_text", "possibly_broken_notation",
                                 "possibly_broken_chemical_formula"} for issue in findings)
    recovered = content == "image_first" and crop_valid and (visual_review or graphical_choices)
    practice = (archive and usable and (reliable or recovered) and not blocking_question
                and answer.solution_consistency != "conflicts")
    has_key_standard = answer.official_verified if require_official else usable
    mock = (
        practice and has_key_standard and classification.status == "classified"
        and classification.syllabus_eligibility == "currently_eligible" and classification.confidence >= .76
        and difficulty.confidence >= .55 and (reliable or bool(visual_review))
        and answer.solution_consistency != "conflicts"
        and not any(i.scope == "source" and i.severity == "review" for i in findings)
    )
    reference = (
        practice and reliable and safe_solution and classification.status == "classified"
        and answer.solution_consistency == "agrees"
        and not any(issue.scope in {"source", "question", "solution"} and issue.severity != "info"
                    for issue in findings)
    )
    return Readiness(
        archive_ready=archive, practice_ready=practice, mock_ready=mock,
        ai_reference_ready=reference, rejected=rejected,
        review_required=any(issue.severity != "info" for issue in findings),
    )


def audit_phase1(root, raw, sources):
    scope = {}
    for source in sources:
        scope[source["path"]] = source
    ids = {record.id for record in raw}
    if len(ids) != len(raw):
        raise ValueError("Phase 1 contains duplicate historical IDs")
    questions = Counter(question.source_pdf for question in raw)
    unmatched = sorted(questions.keys() - scope.keys())
    if unmatched:
        raise ValueError(f"Uninventoried input PDFs: {unmatched}")
    source_scope = [item for item in sources if not item["duplicate_of"]]
    mismatches = sorted(
        source["path"] for source in source_scope
        if source.get("observed_question_count") is not None
        and source["observed_question_count"] != questions[source["path"]]
    )
    phase1_issues = Counter(issue.code for question in raw for issue in question.extraction_warnings)
    return {
        "pdfs": len(sources), "unique_pdfs": len(source_scope),
        "years": sorted({source["year"] for source in source_scope if source["year"] is not None}),
        "sessions": len({(question.examination, question.year, question.session) for question in raw}),
        "expected": sum(source["expected_questions"] or 0 for source in source_scope), "extracted": len(raw),
        "structurally_valid": sum(q.verification_status.structurally_validated for q in raw),
        "incomplete_question_text_or_options": sum(
            not q.question_text_complete or any(not choice.text_complete for choice in q.answer_options) for q in raw
        ),
        "source_count_disagreements": mismatches,
        "pdfs_with_key": sum(source["answer_key_available"] is True for source in source_scope),
        "pdfs_with_worked_solutions": sum(source["worked_solutions_available"] is True for source in source_scope),
        "questions_with_key_entry": sum(q.answer_key_source is not None for q in raw),
        "questions_with_worked_solution": sum(q.worked_solution is not None for q in raw),
        "source_files_missing": [item["path"] for item in source_scope if not (root / item["path"]).is_file()],
        "extraction_findings": dict(phase1_issues),
    }, scope
