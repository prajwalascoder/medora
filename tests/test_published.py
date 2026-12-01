from collections import Counter
from pathlib import Path
import csv
import json

import pytest

from ingestion.cli import checkpoint_token, pipeline_revision, recover_checkpoint, source_assets
from ingestion.models import Question, SourceInventory
from ingestion.pdf import file_hash
from ingestion.pilot import select_pilot
from ingestion.reports import duplicate_questions, question_metrics

ROOT = Path(__file__).resolve().parents[1]


def read(relative):
    return json.loads((ROOT / relative).read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def published():
    summary = read("reports/ingestion_summary.json")
    questions = [Question.model_validate(item) for item in read("data/question_bank.json")]
    inventory = [SourceInventory.model_validate(item) for item in read("reports/source_inventory.json")]
    return summary, questions, inventory


def test_archive_counts_and_original_source_hashes(published):
    summary, questions, inventory = published
    assert summary["pilot"]["status"] == "passed"
    assert summary["total_pdf_files_discovered"] == len(inventory) == 36
    assert summary["unique_pdf_files"] == summary["processed_pdf_files"] == 36
    counts = Counter(question.source_pdf for question in questions)
    spans = {}
    for question in questions:
        if len(question.source_page_numbers) > 1:
            spans.setdefault(question.source_pdf, []).append(question.question_number)
    for source in inventory:
        assert file_hash(ROOT / source.path) == source.sha256
        assert source.cross_page_questions == sorted(spans.get(source.path, []))
        assert counts[source.path] == source.observed_question_count
    assert len({question.id for question in questions}) == len(questions)
    assert summary["expected_questions"] == sum(source.expected_questions for source in inventory)
    for key, value in question_metrics(questions).items():
        assert summary[key] == value


def test_each_session_export_matches_bank(published):
    summary, questions, _ = published
    counts = Counter((question.examination, question.year, question.session) for question in questions)
    exported_ids = set()
    assert summary["session_exports"] == read("data/processed/index.json")
    for path in summary["session_exports"]:
        paper = read(path["path"])
        assert len(paper) == path["questions"] == counts[path["examination"], path["year"], path["session"]]
        exported_ids.update(item["id"] for item in paper)
    assert exported_ids == {question.id for question in questions}


def test_source_and_asset_integrity_for_published_bank(published):
    _, questions, inventory = published
    page_counts = {source.path: source.pages for source in inventory}
    digests = {source.path: source.sha256 for source in inventory}
    checked = {}
    for question in questions:
        assert question.source_pdf_sha256 == digests[question.source_pdf]
        assert [item.page for item in question.original_question_image_assets] == question.source_page_numbers
        assert question.original_question_image_assets
        for asset in source_assets(question):
            assert 1 <= asset.page <= page_counts[question.source_pdf]
            assert asset.dpi == 300
            assert asset.bbox[2] <= 595 and asset.bbox[3] <= 842
            if asset.path not in checked:
                checked[asset.path] = file_hash(ROOT / asset.path)
            assert checked[asset.path] == asset.sha256
        if question.answer_key_source:
            assert question.answer_key_source.source_type == "publisher_key"
            assert question.answer_key_source.source_pdf == question.source_pdf


def test_review_and_scoring_subsets_are_disjoint(published):
    _, questions, _ = published
    flagged = {item.id for item in questions if item.verification_status.content_review_required}
    snapshot = ("reports/phase1_manual_review_queue.json" if (ROOT / "reports/phase2_summary.json").exists()
                else "reports/manual_review_queue.json")
    review = read(snapshot)
    assert read("data/review/manual_review_queue.json") == review
    assert flagged == {item["question_id"] for item in review if item["type"] == "question"}
    assert flagged == {item["id"] for item in read("data/review/question_bank.json")}
    scoring = {item["id"] for item in read("data/verified/question_bank.json")}
    assert scoring == {item.id for item in questions if item.verification_status.eligible_for_scored_exams}
    assert flagged.isdisjoint(scoring)
    assert all(not item.verification_status.official_answer_verified for item in questions)


def test_duplicates_keep_historical_occurrences(published):
    _, questions, _ = published
    repro = list(duplicate_questions(questions))
    bank = {item.id: item for item in questions}
    with (ROOT / "reports/duplicate_questions.csv").open(newline="", encoding="utf-8") as file:
        report = list(csv.DictReader(file))
    assert repro and len(repro) == len(report)
    for group, row in zip(repro, report):
        assert group["question_ids"] == json.loads(row["question_ids"])
        assert len({(bank[qid].year, bank[qid].session) for qid in group["question_ids"]}) >= 2


def test_current_pilot_checkpoint_can_resume(published):
    _, _, inventory = published
    pilot = select_pilot(inventory)
    path = ROOT / "data/extracted" / f"{pilot.sha256}.json"
    token = checkpoint_token(pilot, pipeline_revision(), 300)
    questions, diagnostics = recover_checkpoint(ROOT, path, token)
    assert len(questions) == 180 and not any(diagnostics.values())
