import json
import math
import os
import tempfile
from collections import Counter, defaultdict

from ingestion.io import atomic_csv, atomic_json

from .models import SCHEMA_VERSION


READINESS = ("archive_ready", "practice_ready", "mock_ready", "ai_reference_ready", "review_required", "rejected")


def write_records(path, records):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(fd, "w", encoding="utf8") as handle:
            handle.write("[\n")
            for index, question in enumerate(records):
                if index:
                    handle.write(",\n")
                handle.write(question.model_dump_json(by_alias=True))
            handle.write("\n]\n")
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def track_metrics(records):
    return {
        "questions": len(records),
        "classifications": dict(Counter(item.classification.status for item in records)),
        "subject_distribution": dict(Counter(item.classification.subject for item in records)),
        "classes": dict(Counter(str(item.classification.class_level or "unknown") for item in records)),
        "difficulty": dict(Counter(item.difficulty.level for item in records)),
        "question_types": dict(Counter(kind for item in records for kind in item.classification.question_types)),
        "officially_verified": sum(item.answer.official_verified for item in records),
        "publisher_verified": sum(item.answer.publisher_verified for item in records),
        "answer_statuses": dict(Counter(item.answer.status for item in records)),
        "independent_answer_evidence": sum(item.answer.independent is not None for item in records),
        "syllabus_statuses": dict(Counter(item.classification.syllabus_eligibility for item in records)),
        "presentation": dict(Counter(item.presentation for item in records)),
        **{flag: sum(getattr(item.readiness, flag) for item in records) for flag in READINESS},
    }


def coverage_rows(topics, records):
    mapped = defaultdict(list)
    for item in records:
        c = item.classification
        if c.status == "classified":
            mapped[c.taxon_id].append(item)
    for topic in topics:
        items = mapped[topic.id]
        yield {
            "id": topic.id, "subject": topic.subject, "class": topic.class_level, "unit": topic.unit,
            "chapter": topic.chapter, "topic": topic.topic, "baseline": topic.baseline,
            "classified": len(items),
            "currently_eligible": sum(q.classification.syllabus_eligibility == "currently_eligible" for q in items),
            "practice_ready": sum(q.readiness.practice_ready for q in items),
            "mock_ready": sum(q.readiness.mock_ready for q in items),
            "ai_reference_ready": sum(q.readiness.ai_reference_ready for q in items),
        }


def chapter_rows(topic_rows):
    grouped = {}
    for item in topic_rows:
        key = item["subject"], item["class"], item["chapter"]
        chapter = grouped.setdefault(key, {
            "subject": key[0], "class": key[1], "chapter": key[2], "topics": 0,
            "baseline_topics": 0, "covered_baseline_topics": 0, "classified": 0, "currently_eligible": 0,
            "practice_ready": 0, "mock_ready": 0, "ai_reference_ready": 0,
        })
        chapter["topics"] += 1
        if item["baseline"] == "included":
            chapter["baseline_topics"] += 1
            chapter["covered_baseline_topics"] += bool(item["currently_eligible"])
        for field in ("classified", "currently_eligible", "practice_ready", "mock_ready", "ai_reference_ready"):
            chapter[field] += item[field]
    return sorted(grouped.values(), key=lambda row: (row["subject"], row["class"], row["chapter"]))


def weighted(records, half_life, by_topic):
    reference_year = max((item.original.year or 0 for item in records), default=0)
    grouped = defaultdict(lambda: [0, 0.0])
    totals = Counter()
    for item in records:
        c = item.classification
        if c.status != "classified" or c.syllabus_eligibility != "currently_eligible" or not item.original.year:
            continue
        key = (c.subject, c.class_level, c.chapter, c.topic if by_topic else None)
        weight = math.exp2(-(reference_year - item.original.year) / half_life) if hasattr(math, "exp2") else (
            2 ** (-(reference_year - item.original.year) / half_life)
        )
        grouped[key][0] += 1
        grouped[key][1] += weight
        totals[c.subject] += weight
    rows = [
        {"subject": key[0], "class": key[1], "chapter": key[2],
         **({"topic": key[3]} if by_topic else {}), "historical_count": count,
         "weighted_count": round(weight, 6),
         "within_subject_weighted_share": round(weight / totals[key[0]], 6)}
        for key, (count, weight) in grouped.items()
    ]
    return {
        "reference_year": reference_year, "half_life_years": half_life,
        "basis": "Historical appearances classified with current syllabus eligibility; estimates are descriptive.",
        "rows": sorted(rows, key=lambda row: (row["subject"], -row["weighted_count"], row["chapter"], row.get("topic", ""))),
    }


def question_rows(items):
    for q in items:
        c = q.classification
        s = q.original
        yield {
            "id": q.id, "year": s.year, "session": s.session, "examination": s.examination,
            "source_pdf": s.source_pdf, "number": s.question_number, "source_pages": s.source_page_numbers,
            **c.model_dump(mode="json"), "difficulty": q.difficulty.level, "difficulty_score": q.difficulty.score,
        }


def write_outputs(root, items, audit, taxonomy, matches, official_inventory, duplicate_groups, half_life,
                  config, advisor):
    data, reports = root / "data", root / "reports"
    write_records(data / "question_bank_canonical.json", items)
    for flag in ("practice_ready", "mock_ready", "ai_reference_ready"):
        write_records(data / f"question_bank_{flag}.json", (item for item in items if getattr(item.readiness, flag)))
    atomic_json(data / "syllabus_taxonomy.json", taxonomy)
    atomic_json(data / "chapter_weightage.json", weighted(items, half_life, False))
    atomic_json(data / "topic_weightage.json", weighted(items, half_life, True))
    counts = track_metrics(items)
    classification_rows = list(question_rows(items))
    atomic_csv(reports / "classification_report.csv", tuple(classification_rows[0]), classification_rows)
    difficulty = Counter((item.classification.subject, item.difficulty.level) for item in items)
    rows = [{"subject": subject, "estimated_level": level, "count": count}
            for (subject, level), count in sorted(difficulty.items())]
    atomic_csv(reports / "difficulty_distribution.csv", ("subject", "estimated_level", "count"), rows)

    coverage = list(coverage_rows(config["topics"], items))
    chapters = chapter_rows(coverage)
    atomic_csv(reports / "syllabus_coverage.csv", tuple(coverage[0]), coverage)
    atomic_csv(reports / "chapter_coverage.csv", tuple(chapters[0]), chapters)
    by_year = defaultdict(list)
    by_session = defaultdict(list)
    for item in items:
        original = item.original
        by_year[original.year].append(item)
        by_session[(original.year, original.examination, original.session)].append(item)
    trends = []
    for level, groups in (("year", by_year), ("session", by_session)):
        for key, members in sorted(groups.items(), key=lambda pair: str(pair[0])):
            year, exam, session = (key, None, None) if level == "year" else key
            trends.append({"level": level, "year": year, "examination": exam, "session": session,
                           **track_metrics(members)})
    atomic_csv(reports / "historical_trends.csv", tuple(trends[0]), trends)

    missing_chapters = [{"subject": row["subject"], "class": row["class"], "chapter": row["chapter"]}
                        for row in chapters if row["baseline_topics"] and not row["covered_baseline_topics"]]
    missing_units = sorted({row["unit"] for row in coverage if row["baseline"] == "included"} -
                           {row["unit"] for row in coverage if row["currently_eligible"]})
    duplicate_types = Counter(kind for row in duplicate_groups for kind in row["types"])
    atomic_json(reports / "duplicate_clusters.json", duplicate_groups)
    answers = [
        {"id": item.id, "source_pdf": item.original.source_pdf, "number": item.original.question_number,
         **item.answer.model_dump(mode="json")}
        for item in items
    ]
    atomic_csv(reports / "answer_verification.csv", tuple(answers[0]), answers)
    manual = []
    readiness = []
    findings = Counter()
    for item in items:
        status = item.readiness
        findings.update(issue.code for issue in item.findings)
        priority = "content_or_answer" if not status.practice_ready else (
            "classification" if item.classification.status != "classified" else "verification"
        )
        tags = [issue.code for issue in item.findings if issue.severity != "info"]
        readiness.append({"id": item.id, "source_pdf": item.original.source_pdf, "number": item.original.question_number,
                          "presentation": item.presentation, **status.model_dump(mode="json"), "reasons": tags})
        if status.review_required:
            manual.append({
                "phase": 2, "question_id": item.id, "source_pdf": item.original.source_pdf,
                "question_number": item.original.question_number, "pages": item.original.source_page_numbers,
                "priority": priority, "findings": [issue.model_dump() for issue in item.findings if issue.severity != "info"],
                "image_paths": [asset.path for asset in item.original.original_question_image_assets],
                "answer_status": item.answer.status, "classification_status": item.classification.status,
            })
    atomic_csv(reports / "data_readiness_report.csv", tuple(readiness[0]), readiness)
    order = {"content_or_answer": 0, "classification": 1, "verification": 2}
    manual.sort(key=lambda entry: (order[entry["priority"]], entry["source_pdf"], entry["question_number"]))
    atomic_json(reports / "manual_review_queue.json", manual)
    baseline = [row for row in coverage if row["baseline"] == "included"]
    years = sorted(year for year in by_year if year is not None)
    recent, earlier = years[-5:], years[-10:-5]
    windows = []
    for name, selected in (("recent", recent), ("preceding", earlier)):
        subset = [item for year in selected for item in by_year[year]]
        windows.append({"window": name, "years": selected, **track_metrics(subset)})
    pattern_changes = {}
    if all(window["questions"] for window in windows):
        recent_window, earlier_window = windows
        for kind in sorted(recent_window["question_types"].keys() | earlier_window["question_types"].keys()):
            recent_share = recent_window["question_types"].get(kind, 0) / recent_window["questions"]
            earlier_share = earlier_window["question_types"].get(kind, 0) / earlier_window["questions"]
            pattern_changes[kind] = {"recent_share": round(recent_share, 6),
                                     "preceding_share": round(earlier_share, 6),
                                     "percentage_point_change": round(100 * (recent_share - earlier_share), 3)}
    summary = {
        "schema_version": SCHEMA_VERSION, "phase1_audit": audit, "canonical_questions": len(items),
        **counts, "classified": counts["classifications"].get("classified", 0),
        "unclassified_or_low_confidence": len(items) - counts["classifications"].get("classified", 0),
        "official_key_inventory": official_inventory, "official_crosswalk_matches": len(matches),
        "official_crosswalk_authority_booklet_matches": sum(match.authority_booklet for match in matches.values()),
        "findings": dict(findings), "duplicate_clusters": len(duplicate_groups),
        "duplicate_members": sum(len(row["historical_ids"]) for row in duplicate_groups),
        "duplicate_cluster_types": dict(duplicate_types), "baseline_year": taxonomy["baseline_year"],
        "baseline_provisional": taxonomy["provisional"], "taxonomy_version": taxonomy["version"],
        "baseline_topics": len(baseline), "baseline_topics_with_coverage": sum(bool(row["currently_eligible"]) for row in baseline),
        "baseline_chapters": sum(bool(row["baseline_topics"]) for row in chapters),
        "baseline_chapters_missing_coverage": missing_chapters, "baseline_units_missing_coverage": missing_units,
        "trends_recent_vs_preceding": windows, "pattern_share_changes": pattern_changes,
        "recency_half_life_years": half_life,
        "mock_requires_official": config["require_official"],
        "ai": {"provider": advisor.provider if advisor else None, "live_requests": advisor.calls if advisor else 0,
               "cache_hits": advisor.cache_hits if advisor else 0, "errors": advisor.errors if advisor else 0,
               "estimated_cost_ceiling_usd": round(advisor.cost_ceiling, 6) if advisor else 0},
    }
    atomic_json(reports / "phase2_summary.json", summary)
    return summary
