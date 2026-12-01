"""Audit and regenerate local Phase 2.5 artifacts from preserved Phase 2 evidence."""
import argparse
import json
import os
from pathlib import Path

from ingestion.models import SourceInventory
from ingestion.pdf import file_hash
from phase2.models import CanonicalQuestion

from .classify import ImprovedClassifier
from .images import audit_crops
from .official import additional_matches
from .records import revise
from .reports import write_outputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--workers", type=int, default=min(4, os.cpu_count() or 1))
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be positive")
    root = args.root.resolve()
    data, reports = root / "data", root / "reports"
    bank = data / "question_bank_canonical.json"
    inventory_file = reports / "source_inventory.json"
    prior = {path: file_hash(path) for path in [
        *data.glob("question_bank*.json"), *reports.glob("*.json"), *reports.glob("*.csv"),
    ] if path.name not in {
        "phase2_5_summary.json", "extraction_failure_analysis.csv", "classification_failure_analysis.csv",
        "difficulty_audit.csv", "image_first_readiness.csv", "paper_generation_feasibility.json",
        "ai_recovery_queue.json",
    }}
    rows = [CanonicalQuestion.model_validate(item) for item in json.loads(bank.read_text())]
    inventory = {item["path"]: SourceInventory.model_validate(item)
                 for item in json.loads(inventory_file.read_text())}
    ids = {row.id for row in rows}
    if len(ids) != len(rows) or any(row.original.source_pdf not in inventory for row in rows):
        raise ValueError("Phase 2 bank has missing sources or repeated historical IDs")
    if {row.original.source_pdf for row in rows} != {item.path for item in inventory.values() if not item.duplicate_of}:
        raise ValueError("Source inventory and canonical session coverage diverge")
    print(f"Auditing original visual segments for {len(rows):,} historical appearances", flush=True)
    audits = dict(audit_crops(root, rows, inventory, workers=args.workers))
    print(f"Checked {len(audits):,} visual candidates. Applying local taxonomy and answer gates.", flush=True)
    matches, evidence = additional_matches(root, rows)
    classifier = ImprovedClassifier(rows)
    revised = [revise(row, matches.get(row.id), audits.get(row.id), classifier, prior[bank]) for row in rows]
    existing_conflicts = {row.id for row in rows if any(f.code == "official_publisher_disagreement" for f in row.findings)}
    if not existing_conflicts <= {row.id for row in revised if row.answer_quarantined}:
        raise ValueError("An existing official disagreement left quarantine")
    summary = write_outputs(root, rows, revised, inventory, classifier.topics.values(), evidence)
    if any(file_hash(path) != digest for path, digest in prior.items()):
        raise ValueError("An earlier dataset or report changed during Phase 2.5")
    print(json.dumps(summary["after"], indent=2))


if __name__ == "__main__":
    main()
