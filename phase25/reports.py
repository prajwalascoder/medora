"""Audit tables and validated local publication artifacts."""
from collections import Counter
from itertools import groupby

from ingestion.io import atomic_csv, atomic_json
from phase2.reports import track_metrics, write_records

from .feasibility import analyze
from .images import variant_payload, verify_png
from .recovery import build_queue, graphical_options

USABLE_ANSWER = {"official_verified", "publisher_verified", "independently_calculated"}


def source_fields(q, inventory):
    source = inventory[q.source_pdf]
    return {"subject": q.subject, "year": q.year, "session": q.session, "layout": source.layout,
            "layout_spacing": source.layout_details.get("spacing", "unknown")}


def grouped_report(path, entries):
    fields = ("reason", "subject", "year", "session", "layout", "layout_spacing", "appearances")
    rows = []
    for values, grouped in groupby(sorted(set(entries)), key=lambda entry: entry[:-1]):
        rows.append(dict(zip(fields, (*values, sum(1 for _ in grouped)))))
    atomic_csv(path, fields, rows)


def output_tables(folder, baseline, revised, inventory):
    extraction, classification, difficulty, visual = [], [], [], []
    for old, row in zip(baseline, revised):
        q = row.original
        grouping = source_fields(q, inventory)
        source = tuple(grouping.values())
        codes = {finding.code for finding in old.findings if finding.scope in {"question", "solution", "source"}
                 and finding.severity != "info"}
        if not q.question_text_complete or any(not option.text_complete for option in q.answer_options):
            codes.add("original_question_or_options_incomplete")
        if graphical_options(q):
            codes.add("graphical_options_in_source")
        if not old.solution_text_reliable:
            codes.add("solution_unavailable_for_reliable_transcription")
        if row.image_audit:
            codes.update(row.image_audit.reasons)
        extraction.extend((code, *source, row.id) for code in codes)
        if row.classification.status != "classified":
            classification.append((row.classification_reason, *source, row.id))
        if old.classification.status != "classified":
            classification.append(("phase2_" + old.classification.status, *source, row.id))
        if q.subject == "Biology" and row.classification.subject == "Biology":
            classification.append(("biology_track_unresolved_or_interdisciplinary", *source, row.id))
        diff = row.difficulty
        difficulty.append({
            "id": row.id, **grouping, "previous_level": old.difficulty.level, "level": diff.level,
            "score": diff.score, "confidence": diff.confidence, "reason": diff.reason, "rubric": diff.rubric,
            "question_text_reliable": row.question_text_reliable, "solution_text_reliable": row.solution_text_reliable,
            "solving_seconds": diff.solving_seconds, **diff.features,
        })
        if row.image_audit:
            a = row.image_audit
            visual.append({
                "id": row.id, **grouping, "source_pdf": q.source_pdf, "original_number": q.question_number,
                "source_pages": "|".join(map(str, q.source_page_numbers)), "audit_status": a.status,
                "reasons": "|".join(a.reasons), "segments": a.segment_count, "option_labels": "".join(a.option_labels),
                "graphical_options": graphical_options(q), "unsafe_answer_content": a.unsafe_answer_content,
                "has_solution_images": a.solution_images_available, "answer_quarantined": row.answer_quarantined,
                "previous_practice_ready": old.readiness.practice_ready, "visual_practice_ready": row.visual_practice_ready,
                "mock_ready": row.readiness.mock_ready, "ai_reference_ready": row.readiness.ai_reference_ready,
            })
    grouped_report(folder / "extraction_failure_analysis.csv", extraction)
    grouped_report(folder / "classification_failure_analysis.csv", classification)
    atomic_csv(folder / "difficulty_audit.csv", tuple(difficulty[0]), difficulty)
    atomic_csv(folder / "image_first_readiness.csv", tuple(visual[0]) if visual else ("id", "audit_status"), visual)


def feasibility_row(row):
    c = row.classification
    return {"id": row.id, "subject": row.original.subject, "difficulty": row.difficulty.level,
            "chapter": c.chapter, "class": c.class_level, "mock_ready": row.readiness.mock_ready,
            "verified": row.answer.status in USABLE_ANSWER and not row.answer_quarantined,
            "official": row.answer.official_verified, "verification_status": row.answer.status,
            "eligibility": c.syllabus_eligibility, "quarantined": row.answer_quarantined,
            "duplicate_cluster_ids": row.duplicate_cluster_ids}


def compact_metrics(rows):
    old = track_metrics(rows)
    return {key: old[key] for key in (
        "questions", "archive_ready", "practice_ready", "mock_ready", "ai_reference_ready", "review_required",
        "rejected", "classifications", "difficulty", "officially_verified", "publisher_verified", "subject_distribution",
    )} | {
        "incomplete_original_question_text_or_options": sum(
            not row.original.question_text_complete or any(not option.text_complete for option in row.original.answer_options)
            for row in rows
        ),
        "question_text_reliable": sum(row.question_text_reliable for row in rows),
    }


def write_outputs(root, baseline, revised, inventory, taxa, official_evidence):
    data, reports = root / "data/phase25", root / "reports"
    if len(revised) != len(baseline) or [(q.id, q.original) for q in revised] != [(q.id, q.original) for q in baseline]:
        raise ValueError("Historical source content changed")
    grouped_keys = [(item.original.examination, item.original.year, item.original.session) for item in revised]
    visual_rows = [row for row in revised if row.visual_practice_ready]
    image_assets = [variant_payload(row, row.image_audit) for row in visual_rows]
    solutions = []
    for row in visual_rows:
        q = row.original
        assets = q.worked_solution.original_assets if q.worked_solution and row.image_audit.solution_images_available else []
        if assets and not all(verify_png(root, asset) for asset in assets):
            assets = []
        solutions.append({"id": row.id, "accepted_options": row.answer.effective_options,
                          "answer_status": row.answer.status, "answer_source": (
                              row.answer.official.model_dump(mode="json") if row.answer.official
                              else row.answer.publisher_key.model_dump(mode="json") if row.answer.publisher_key
                              else row.answer.independent.model_dump(mode="json") if row.answer.independent else None
                          ), "solution_images": [asset.model_dump(mode="json") for asset in assets]})
    before, after = compact_metrics(baseline), compact_metrics(revised)
    before["visual_practice_ready"] = sum(
        row.readiness.practice_ready and not row.question_text_reliable for row in baseline
    )
    after["visual_practice_ready"] = len(visual_rows)
    fe = analyze([feasibility_row(row) for row in revised], taxa)
    queue = build_queue(root, revised)
    old_by_id = {row.id: row for row in baseline}
    summary = {
        "before": before, "after": after,
        "session_count": len(set(grouped_keys)),
        "year_count": len({year for _, year, _ in grouped_keys}),
        "source_layouts": dict(Counter(item.layout for item in inventory.values())),
        "source_layout_variants": dict(Counter(item.layout_details.get("spacing", "unknown") for item in inventory.values())),
        "former_easy_with_incomplete_question_and_no_reliable_solution": sum(
            row.difficulty.level == "easy" and not row.question_text_reliable and not row.solution_text_reliable
            for row in baseline
        ),
        "former_easy_now_unknown": sum(
            row.difficulty.level == "unknown" and old_by_id[row.id].difficulty.level == "easy" for row in revised
        ),
        "visual_audit": dict(Counter(row.image_audit.status for row in revised if row.image_audit)),
        "unsafe_answer_content_question_images": sum(bool(row.image_audit and row.image_audit.unsafe_answer_content) for row in revised),
        "new_visual_practice": sum(not old_by_id[row.id].readiness.practice_ready for row in visual_rows),
        "visual_practice_with_source_solution_images": sum(bool(item["solution_images"]) for item in solutions),
        "phase2_5_official_evidence": official_evidence,
        "official_publisher_disagreements": [
            {"id": row.id, "source_pdf": row.original.source_pdf, "question_number": row.original.question_number,
             "publisher": row.answer.publisher_key.options, "official": row.answer.official.accepted_options}
            for row in revised if any(f.code == "official_publisher_disagreement" for f in row.findings)
        ],
        "all_answer_quarantines": [row.id for row in revised if row.answer_quarantined],
        "paid_api_requests": 0,
        "observed_difficulty_by_subject": {
            subject: dict(Counter(row.difficulty.level for row in revised if row.original.subject == subject))
            for subject in ("Physics", "Chemistry", "Biology")
        },
    }

    output_tables(reports, baseline, revised, inventory)
    atomic_json(reports / "paper_generation_feasibility.json", fe)
    atomic_json(reports / "ai_recovery_queue.json", queue, indent=None)
    atomic_json(data / "image_practice_items.json", image_assets, indent=None)
    atomic_json(data / "image_practice_solutions.json", solutions, indent=None)
    write_records(data / "question_bank_canonical.json", revised)
    for flag in ("practice_ready", "mock_ready", "ai_reference_ready"):
        write_records(data / f"question_bank_{flag}.json", (row for row in revised if getattr(row.readiness, flag)))
    write_records(data / "question_bank_visual_practice_ready.json", visual_rows)
    atomic_json(reports / "phase2_5_summary.json", summary)
    return summary
