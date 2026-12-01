from collections import defaultdict

from .extract import digest_json
from .io import atomic_csv, atomic_json
from .references import SESSION_REFERENCES


def json_record(model):
    return model.model_dump(mode="json", by_alias=True)


def duplicate_questions(questions):
    by_content = defaultdict(list)
    for item in questions:
        stem = " ".join((item.question_content or "").split())
        options = sorted(" ".join((option.text or "").split()) for option in item.answer_options)
        if len(stem) >= 24 and len(options) == 4 and len(set(options) - {""}) >= 2:
            fingerprint = digest_json([stem, options])
            by_content[fingerprint].append(item)
    for fingerprint, members in sorted(by_content.items()):
        if len({(item.examination, item.year, item.session) for item in members}) < 2:
            continue
        exact = all(
            item.question_text_complete and all(option.text_complete for option in item.answer_options)
            and not any(asset.context == "question" for asset in item.diagram_assets)
            for item in members
        )
        yield {
            "signature": fingerprint,
            "match_level": "normalized_text_and_choices" if exact else "candidate_requires_visual_review",
            "occurrences": len(members),
            "question_ids": [item.id for item in members],
            "source_pdfs": [item.source_pdf for item in members],
            "question_numbers": [item.question_number for item in members],
            "option_orders": [[option.text for option in item.answer_options] for item in members],
        }


def question_metrics(items):
    def issue_count(code):
        return sum(any(issue.code == code for issue in item.extraction_warnings) for item in items)

    return {
        "questions_extracted": len(items),
        "structurally_valid_questions": sum(item.verification_status.structurally_validated for item in items),
        "publisher_answers_matched": sum(item.verification_status.publisher_answer_matched for item in items),
        "official_answers_verified": sum(item.verification_status.official_answer_verified for item in items),
        "questions_requiring_manual_review": sum(item.verification_status.content_review_required for item in items),
        "questions_with_missing_equation_transcription": issue_count("question_equation_transcription_missing"),
        "solutions_with_missing_equation_transcription": issue_count("solution_equation_transcription_missing"),
        "questions_with_diagrams": sum(any(asset.kind == "graphic" and asset.context == "question"
                                           for asset in item.diagram_assets) for item in items),
        "questions_with_graphical_options": issue_count("graphical_options"),
        "questions_with_tables": sum(any(asset.kind == "table" and asset.context == "question"
                                         for asset in item.diagram_assets) for item in items),
        "cross_page_questions": issue_count("cross_page_question"),
        "questions_with_missing_answers": issue_count("missing_answer"),
        "questions_with_invalid_answer_references": issue_count("invalid_answer_reference"),
        "dropped_questions": sum(item.answer_status == "dropped" for item in items),
        "answer_mismatches": issue_count("answer_key_solution_mismatch"),
        "eligible_for_scored_exams": sum(item.verification_status.eligible_for_scored_exams for item in items),
    }


def write_results(root, inventory, runs, pilot_state, mode):
    reports = root / "reports"
    data = root / "data"
    for directory in ("processed", "verified", "review", "assets/questions", "assets/diagrams", "assets/solutions"):
        (data / directory).mkdir(parents=True, exist_ok=True)
    questions = []
    coverage = []
    expected_gaps = []
    errors = []
    missing = []
    mismatches = []
    review_queue = []
    sessions = defaultdict(list)
    unique = [source for source in inventory if not source.duplicate_of]
    known_years = sorted({source.year for source in unique if source.year})
    known_sessions = {(source.examination, source.year, source.session) for source in unique if source.session}
    for reference in SESSION_REFERENCES:
        if (reference["examination"], reference["year"], reference["session"]) not in known_sessions:
            expected_gaps.append(reference)

    for source in unique:
        run = runs.get(source.sha256, {})
        items = run.get("questions", [])
        diagnostics = run.get("diagnostics", {})
        status = run.get("status", "unsupported" if source.layout == "unsupported" else "pending")
        row = {
            "source_pdf": source.path, "sha256": source.sha256, "examination": source.examination,
            "year": source.year, "session": source.session, "pages": source.pages, "status": status,
            "expected_questions": source.expected_questions, "observed_numbered_questions": source.observed_question_count,
            "answer_key_available": source.answer_key_available, "missing_questions": (
                len(diagnostics["missing"]) if "missing" in diagnostics else None
            ), "diagnostics": diagnostics, "source_warnings": source.warnings, **question_metrics(items),
        }
        coverage.append(row)
        source_reference = {"source_pdf": source.path, "year": source.year, "session": source.session}
        for code in source.warnings:
            errors.append({**source_reference, "code": code, "severity": "source", "pages": [1]})
        if status in {"unsupported", "failed"}:
            detail = run.get("error", "No compatible source layout was confirmed.")
            errors.append({**source_reference, "code": status, "detail": detail, "severity": "structural"})
            review_queue.append({**source_reference, "type": "source", "code": status, "detail": detail})
        for code, values in diagnostics.items():
            if not values:
                continue
            errors.append({**source_reference, "code": code, "detail": json_value(values), "severity": "structural"})
            review_queue.append({**source_reference, "type": "source", "code": code, "values": values})
        for number in diagnostics.get("missing", []):
            missing.append({**source_reference, "question_number": number})
        if items:
            sessions[(source.examination, source.year, source.session)].extend(items)
        questions.extend(items)

    session_exports = []
    for session, items in sorted(sessions.items()):
        path = f"{session[0].lower()}-{session[1]}-{session[2]}.json"
        atomic_json(data / "processed" / path, [json_record(item) for item in items])
        session_exports.append({"examination": session[0], "year": session[1], "session": session[2],
                                "questions": len(items), "path": f"data/processed/{path}"})
    verified = []
    review_records = []
    for item in questions:
        question_reference = {
            "question_id": item.id, "source_pdf": item.source_pdf, "year": item.year,
            "session": item.session, "number": item.question_number, "pages": item.source_page_numbers,
        }
        for issue in item.extraction_warnings:
            if issue.severity != "info":
                errors.append({**question_reference, **json_record(issue)})
                if issue.code == "answer_key_solution_mismatch":
                    mismatches.append({
                        **question_reference, "publisher_key": json_record(item.answer_key_source),
                        "solution_claims": [json_record(claim) for claim in item.worked_solution.explicit_answer_claims],
                    })
        if item.verification_status.content_review_required:
            review_records.append(json_record(item))
            review_queue.append({
                **question_reference, "type": "question",
                "warnings": [json_record(issue) for issue in item.extraction_warnings if issue.severity != "info"],
                "original_question_image_assets": [asset.path for asset in item.original_question_image_assets],
                "worked_solution_image_assets": [asset.path for asset in item.worked_solution.original_assets]
                if item.worked_solution else [],
            })
        if item.verification_status.eligible_for_scored_exams:
            verified.append(json_record(item))
    repeats = list(duplicate_questions(questions))
    metrics = question_metrics(questions)
    confirmed = [item for item in repeats if item["match_level"] == "normalized_text_and_choices"]
    possible = [item for item in repeats if item["match_level"] == "candidate_requires_visual_review"]
    totals = {
        "run_mode": mode, "pilot": pilot_state,
        "total_pdf_files_discovered": len(inventory), "unique_pdf_files": len(unique),
        "duplicate_pdf_files": len(inventory) - len(unique), "processed_pdf_files": sum(
            row["status"] == "processed" for row in coverage
        ), "unsupported_pdf_files": sum(row["status"] == "unsupported" for row in coverage),
        "failed_pdf_files": sum(row["status"] == "failed" for row in coverage),
        "examination_years_covered": known_years, "examination_sessions_covered": len(known_sessions),
        "missing_years_within_observed_range": sorted(set(range(known_years[0], known_years[-1] + 1))
                                                     - set(known_years)) if known_years else [],
        "reference_supported_sessions_absent": expected_gaps,
        "expected_questions": sum(source.expected_questions or 0 for source in unique),
        "pdf_files_with_unknown_expected_count": sum(source.expected_questions is None for source in unique),
        "pdf_files_without_answer_key": sum(source.answer_key_available is False for source in unique),
        "pdf_files_with_unconfirmed_answer_key": sum(source.answer_key_available is None for source in unique),
        "missing_questions_in_processed_sources": len(missing),
        "duplicate_question_numbers": sum(len(row["diagnostics"].get("duplicates", [])) for row in coverage),
        "cross_exam_duplicate_text_groups": len(confirmed),
        "cross_exam_duplicate_text_occurrences": sum(item["occurrences"] for item in confirmed),
        "cross_exam_possible_visual_duplicate_groups": len(possible),
        "cross_exam_possible_visual_duplicate_occurrences": sum(item["occurrences"] for item in possible),
        "session_exports": session_exports,
        **metrics,
    }
    for gap in expected_gaps:
        coverage.append({"examination": gap["examination"], "year": gap["year"], "session": gap["session"],
                         "status": "reference_supported_session_absent", "reference": gap["reference"]})
    atomic_csv(reports / "coverage_report.csv", (
        "source_pdf", "sha256", "examination", "year", "session", "pages", "status", "expected_questions",
        "observed_numbered_questions", "answer_key_available", "missing_questions", "diagnostics",
        "source_warnings", "reference", *metrics,
    ), coverage)
    atomic_csv(reports / "extraction_errors.csv", (
        "source_pdf", "year", "session", "number", "question_id", "pages", "code", "severity", "detail",
    ), errors)
    atomic_csv(reports / "missing_questions.csv", ("source_pdf", "year", "session", "question_number"), missing)
    atomic_csv(reports / "answer_mismatches.csv", (
        "source_pdf", "year", "session", "number", "question_id", "pages", "publisher_key", "solution_claims",
    ), mismatches)
    atomic_csv(reports / "duplicate_questions.csv", (
        "signature", "match_level", "occurrences", "question_ids", "source_pdfs", "question_numbers", "option_orders",
    ), repeats)
    if (reports / "phase2_summary.json").exists():
        atomic_json(reports / "phase1_manual_review_queue.json", review_queue)
    else:
        atomic_json(reports / "manual_review_queue.json", review_queue)
    atomic_json(data / "review/manual_review_queue.json", review_queue)
    atomic_json(data / "review/question_bank.json", review_records)
    atomic_json(data / "verified/question_bank.json", verified)
    atomic_json(data / "question_bank.json", [json_record(item) for item in questions])
    atomic_json(data / "processed/index.json", session_exports)
    atomic_json(reports / "ingestion_summary.json", totals)
    return totals


def json_value(values):
    return ", ".join(map(str, values))
