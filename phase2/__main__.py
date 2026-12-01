import argparse
import json
from collections import Counter
from pathlib import Path

from ingestion.cli import run_lock
from ingestion.io import atomic_bytes
from ingestion.models import Question
from ingestion.pdf import file_hash

from .ai import AIAdvisor
from .classify import Classifier, difficulty
from .duplicates import detect
from .models import CanonicalQuestion, Finding, IndependentAnswer, Transformation
from .official import load_official, verify_answer
from .quality import audit_phase1, evaluate_readiness, scientific_checks
from .reports import write_outputs
from .taxonomy import VERSION as TAXONOMY_VERSION, load_taxonomy, taxonomy_export

LOCAL_DIR = Path(__file__).resolve().parent


def load_json(path):
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def load_evidence(name):
    path = LOCAL_DIR / name
    return {item["id"]: item for item in load_json(path)} if path.is_file() else {}


def run(root, half_life=5, require_official=False, provider=None, allow_live=False):
    original_path = root / "data/question_bank.json"
    archive_sha = file_hash(original_path)
    questions = [Question.model_validate(item) for item in load_json(original_path)]
    if not questions:
        raise ValueError("The Phase 1 bank is empty")
    sources = load_json(root / "reports/source_inventory.json")
    audit, scope = audit_phase1(root, questions, sources)
    phase1 = load_json(root / "reports/ingestion_summary.json")
    audit["phase1_duplicate_text_groups"] = phase1["cross_exam_duplicate_text_groups"]
    audit["phase1_visual_duplicate_candidates"] = phase1["cross_exam_possible_visual_duplicate_groups"]
    audit["input_sha256"] = archive_sha
    print(f"Audited {len(questions):,} records from {audit['unique_pdfs']} PDFs.", flush=True)
    if audit["source_count_disagreements"] or audit["source_files_missing"]:
        raise ValueError("Phase 1 bank does not reconcile to the source inventory")
    topics = load_taxonomy()
    classification_engine = Classifier(topics)
    matches, official_inventory = load_official(root, questions)
    print(f"Matched {len(matches)} official key entries through booklet content.", flush=True)
    reviewed = load_evidence("visual_reviews.json")
    independent = load_evidence("independent_answers.json")
    assessments = {}
    reliable = {}
    for q in questions:
        visual = reviewed.get(q.id)
        if visual and (visual["source_sha256"] != q.source_pdf_sha256 or visual["asset_sha256"] != [
            asset.sha256 for asset in q.original_question_image_assets
        ]):
            visual = None
        q_findings, image = scientific_checks(q, root, scope[q.source_pdf], visual["evidence"] if visual else None)
        if visual and visual["status"] == "blocked":
            q_findings.append(Finding(code="visual_review_failed", detail=visual["evidence"],
                                      scope="question", severity="blocking"))
        text = bool(q.question_content) and q.question_text_complete and all(
            option.text_complete and option.text for option in q.answer_options
        ) and not any(issue.scope == "question" and issue.severity != "info" for issue in q_findings)
        solution = bool(q.worked_solution and q.worked_solution.text and q.worked_solution.text_complete) and (
            not any(issue.scope == "solution" and issue.severity != "info" for issue in q_findings)
        )
        independent_row = independent.get(q.id)
        calculated = IndependentAnswer.model_validate(independent_row) if independent_row and (
            independent_row["source_sha256"] == q.source_pdf_sha256
        ) else None
        assessments[q.id] = (visual, q_findings, image, bool(solution), calculated)
        reliable[q.id] = bool(text)
    groups, membership = detect(questions, reliable)
    print(f"Detected {len(groups)} duplicate or variant clusters.", flush=True)
    advisor = AIAdvisor(root, provider, allow_live) if provider else None
    records = []
    for q in questions:
        visual, findings, image, solution, calculated = assessments[q.id]
        body_reliable = reliable[q.id]
        passed_visual = bool(visual and visual["status"] == "complete")
        classification, ranked = classification_engine.classify(
            q, body_reliable, q.worked_solution.text if solution else None,
        )
        if classification.status != "classified":
            proposal = advisor.suggest(q, [row[1] for row in ranked[:12]], reliable=body_reliable) if advisor else None
            if proposal:
                classification.evidence.append(f"AI suggestion for review [{advisor.provider}] {proposal.taxon_id}: {proposal.rationale}")
            findings.append(Finding(code="classification_needs_review",
                                    detail="Chapter or syllabus mapping has low evidence or confidence.",
                                    scope="classification", severity="review"))
        estimate = difficulty(q, classification, ranked, body_reliable, bool(membership[q.id]))
        result = verify_answer(q, matches.get(q.id), calculated)
        if result.official and result.publisher_key and (
            result.official.dropped != (result.publisher_key.status == "dropped")
            or result.official.accepted_options != result.publisher_key.options
        ):
            findings.append(Finding(code="official_publisher_disagreement",
                                    detail="The mapped final key differs from the publisher answer.",
                                    scope="answer", severity="review"))
        if result.solution_consistency == "conflicts":
            findings.append(Finding(code="answer_solution_conflict", detail="Key and explicit solution claims disagree.",
                                    scope="answer", severity="review"))
        if result.status in {"disputed", "dropped", "unknown", "publisher_only"}:
            findings.append(Finding(code=f"answer_{result.status}", detail="The evidence needs review for scored use.",
                                    scope="answer", severity="review"))
        if membership[q.id]:
            findings.append(Finding(code="duplicate_guard", detail="Mock selection excludes repeat clusters.",
                                    scope="duplicate", severity="info"))
        blocked = any(issue.severity == "blocking" and issue.scope in {"question", "source"} for issue in findings)
        presentation = "incomplete" if blocked or not image else "text" if body_reliable else "image_first"
        state = evaluate_readiness(q, presentation, result, classification, estimate, findings,
                                   crop_valid=image, reliable=body_reliable, safe_solution=solution,
                                   visual_review=passed_visual, require_official=require_official)
        content = "rejected" if state.rejected else "needs_review" if blocked else (
            "visually_reviewed" if passed_visual else "asset_checked"
        )
        solution_state = "unavailable" if not q.worked_solution else (
            "answer_conflict" if result.solution_consistency == "conflicts" else
            "publisher_agrees" if solution and result.solution_consistency == "agrees" else "requires_review"
        )
        records.append(CanonicalQuestion(
            id=q.id, original=q, presentation=presentation, question_text_reliable=body_reliable,
            solution_text_reliable=solution, content_verification=content, solution_verification=solution_state,
            answer=result, classification=classification, difficulty=estimate, readiness=state,
            duplicate_cluster_ids=membership[q.id], findings=findings,
            transformation_history=[
                Transformation(operation="preserve_phase1_record", version="1", input_sha256=archive_sha,
                               evidence=[q.source_pdf_sha256, q.content_hash]),
                Transformation(operation="verify_classify_and_estimate", version=TAXONOMY_VERSION,
                               input_sha256=archive_sha, evidence=[q.id, "phase2-automated-checks/1"]),
            ],
        ))
    prior_review = root / "data/review/manual_review_queue.json"
    phase1_archive = root / "reports/phase1_manual_review_queue.json"
    atomic_bytes(phase1_archive, prior_review.read_bytes())
    return write_outputs(root, records, audit, taxonomy_export(topics), matches, official_inventory, groups,
                         half_life, {"topics": topics, "require_official": require_official}, advisor)


def main():
    parser = argparse.ArgumentParser(description="Verify and classify the local NEET archive")
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--half-life-years", type=float, default=5)
    parser.add_argument("--require-official-for-mock", action="store_true")
    parser.add_argument("--ai-provider", choices=("openai", "anthropic", "google"))
    parser.add_argument("--allow-live-ai", action="store_true")
    args = parser.parse_args()
    if not 0 < args.half_life_years <= 100:
        parser.error("Half-life must be greater than zero and at most 100 years.")
    if args.allow_live_ai and not args.ai_provider:
        parser.error("Live review requires a provider.")
    root = args.root.resolve()
    with run_lock(root):
        result = run(root, args.half_life_years, args.require_official_for_mock, args.ai_provider, args.allow_live_ai)
    print(json.dumps({key: result[key] for key in ("canonical_questions", "classified", "practice_ready",
          "mock_ready", "ai_reference_ready", "officially_verified", "review_required")}, indent=2))


if __name__ == "__main__":
    main()
