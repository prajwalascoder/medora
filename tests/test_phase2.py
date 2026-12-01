import csv
import json
import re
from collections import Counter
from pathlib import Path

import pytest
from pydantic import ValidationError

from ingestion.pdf import file_hash
from phase2.ai import AIAdvisor
from phase2.classify import Classifier, difficulty
from phase2.duplicates import detect, select_mock
from phase2.models import CanonicalQuestion
from phase2.official import KEY_SOURCES, read_key, read_code70_booklet, read_scan_booklet, match_text
from phase2.quality import scientific_checks
from phase2.taxonomy import load_taxonomy

ROOT = Path(__file__).resolve().parents[1]


def read(path):
    return json.loads((ROOT / path).read_text())


@pytest.fixture(scope="module")
def bank():
    return [CanonicalQuestion.model_validate(item) for item in read("data/question_bank_canonical.json")]


@pytest.fixture(scope="module")
def pilot(bank):
    return {item.original.question_number: item for item in bank if item.original.year == 2026
            and item.original.session == "re_examination"}


def test_schema_and_unchanged_source_traceability(bank, pilot):
    original_path = ROOT / "data/question_bank.json"
    assert len(bank) == len({row.id for row in bank}) == 6547
    row = pilot[7]
    assert CanonicalQuestion.model_validate_json(row.model_dump_json(by_alias=True)) == row
    assert row.id == row.original.id
    assert row.transformation_history[0].input_sha256 == file_hash(original_path)
    assert file_hash(ROOT / row.original.source_pdf) == row.original.source_pdf_sha256
    assert row.original.source_page_numbers == [6, 7]
    for image in row.original.original_question_image_assets:
        assert file_hash(ROOT / image.path) == image.sha256


def test_source_corruption_and_visual_fallback(pilot):
    assert pilot[39].readiness.archive_ready and not pilot[39].readiness.practice_ready
    assert any(issue.code == "corrupted_symbols_or_markup" for issue in pilot[39].findings)
    assert pilot[48].presentation == "incomplete"
    assert any(issue.code == "visual_review_failed" for issue in pilot[48].findings)
    for number in (1, 4, 7):
        assert pilot[number].presentation == "image_first"
        assert pilot[number].content_verification == "visually_reviewed"
        assert pilot[number].readiness.practice_ready
        assert not pilot[number].readiness.ai_reference_ready


def test_independent_missing_asset_and_option_checks(pilot):
    q = pilot[7].original
    issue = q.model_copy(update={"answer_options": q.answer_options[:3]})
    image = q.original_question_image_assets[0].model_copy(update={"path": "data/assets/nonexistent.png"})
    issue = issue.model_copy(update={"original_question_image_assets": [image, *q.original_question_image_assets[1:]]})
    sources = read("reports/source_inventory.json")
    s = next(source for source in sources if source["path"] == q.source_pdf)
    findings, passed = scientific_checks(issue, ROOT, s)
    assert not passed
    assert {"missing_or_unordered_options", "source_or_crop_incomplete", "multi_page_question"} <= {
        item.code for item in findings
    }


def test_official_key_table_and_session_code_guards(pilot):
    filename, year, _, date, _ = KEY_SOURCES[0]
    path = ROOT / "data/phase2_sources" / filename
    keys = read_key(path, year, date)
    assert set(keys) == {"50", "60", "70", "80"}
    assert set(keys["70"]) == set(range(1, 181))
    assert keys["70"][152].options == (4,)
    assert read_key(path, 2025, date) == {}
    booklet_path = ROOT / "data/phase2_sources/pw-neet-2026-re-code-70-english.pdf"
    booklet = read_code70_booklet(booklet_path)
    q = pilot[128].original
    fo = lambda candidate: match_text(candidate, booklet, keys["70"], file_hash(path), file_hash(booklet_path))
    valid = fo(q)
    assert valid.question_number == 152 and valid.accepted_options == ["D"]
    for field, invalid in {"paper_code": "80", "session": "main", "language": "Hindi", "year": 2025}.items():
        assert fo(q.model_copy(update={field: invalid})) is None


def test_official_disagreement_and_independent_answer(pilot):
    item = pilot[128]
    assert item.original.correct_options == ["B", "D"]
    assert item.answer.official_verified and item.answer.effective_options == ["D"]
    assert item.answer.official.authority_booklet and item.answer.official.booklet_page == 27
    assert item.answer.solution_consistency == "conflicts"
    assert {"official_publisher_disagreement", "answer_solution_conflict"} <= {x.code for x in item.findings}
    assert not item.readiness.mock_ready and not item.readiness.practice_ready
    assert pilot[1].answer.independent.accepted_options == ["B"]
    assert pilot[1].answer.status == "independently_calculated"
    assert not pilot[1].answer.official_verified


def test_syllabus_units_and_local_evidence(pilot):
    taxa = load_taxonomy()
    assert len({taxon.unit_id for taxon in taxa if taxon.baseline == "included"}) == 50
    assert {item.subject for item in taxa} == {"Physics", "Chemistry", "Botany", "Zoology"}
    assert {item.class_level for item in taxa} == {11, 12}
    assert any(item.baseline == "historical" for item in taxa)
    item = pilot[1].classification
    assert item.chapter == "Alternating Current" and item.class_level == 12
    assert item.syllabus_eligibility == "currently_eligible"
    assert item.confidence >= .72 and any("LCR circuit" in proof for proof in item.evidence)


def test_difficulty_inputs_and_provenance(pilot):
    original = pilot[1].original
    classifier = Classifier(load_taxonomy())
    result, scored = classifier.classify(original, False, None)
    first = difficulty(original, result, scored, False)
    changed = original.model_copy(update={"question_content": original.question_content + " " + "Please read. " * 70})
    second = difficulty(changed, result, scored, False)
    assert first.score == second.score
    assert first.estimated and first.features["numerical"] and 0 <= first.score <= 100
    assert result.estimated_solving_seconds <= 240


def test_duplicates_preserve_appearances_and_mock_excludes_clusters(bank):
    clusters = read("reports/duplicate_clusters.json")
    items = {item.id: item for item in bank}
    assert clusters and all(len(cluster["historical_ids"]) > 1 for cluster in clusters)
    for group in clusters:
        assert group["canonical_representative_id"] in group["historical_ids"]
        assert all(group["id"] in items[key].duplicate_cluster_ids for key in group["historical_ids"])
    chosen = select_mock(bank, 20)
    tags = [cluster for item in chosen for cluster in item.duplicate_cluster_ids]
    assert len(tags) == len(set(tags))
    assert len({item.id for item in chosen}) == 20
    candidate = chosen[0]
    other = chosen[1].model_copy(update={"duplicate_cluster_ids": ["test-shared-cluster"]})
    candidate = candidate.model_copy(update={"duplicate_cluster_ids": ["test-shared-cluster"]})
    with pytest.raises(ValueError, match="only 1 distinct eligible"):
        select_mock([candidate, candidate, other], 2)


def test_numerical_variant_regression_derived_from_real_record(bank):
    q = next(item.original for item in bank if item.original.subject == "Physics"
             and item.original.question_content and len(item.original.question_content.split()) >= 12
             and re.search(r"(?<![\w.])10(?![\w.])", item.original.question_content)
             and all(opt.text and opt.text[0].isdigit() for opt in item.original.answer_options))
    changed = q.model_copy(update={
        "id": q.id + "-test-perturbation", "question_number": q.question_number + 1,
        "question_content": re.sub(r"(?<![\w.])10(?![\w.])", "27", q.question_content, count=1),
        "answer_options": [opt.model_copy(update={"text": "27" + opt.text}) for opt in q.answer_options],
    })
    clusters, _ = detect([q, changed], {q.id: True, changed.id: True})
    assert clusters[0]["types"] == ["numerical_variant"]


def test_readiness_gate_and_bank_subsets(bank, pilot):
    for flag in ("practice_ready", "mock_ready", "ai_reference_ready"):
        exported_ids = {item["id"] for item in read(f"data/question_bank_{flag}.json")}
        assert exported_ids == {item.id for item in bank if getattr(item.readiness, flag)}
    data = pilot[7].model_dump()
    data["readiness"]["ai_reference_ready"] = True
    with pytest.raises(ValidationError, match="requires reliable machine-readable content"):
        CanonicalQuestion.model_validate(data)


def test_historical_statistics_and_phase1_snapshot(bank):
    report = read("reports/phase2_summary.json")
    with (ROOT / "reports/historical_trends.csv").open() as file:
        rows = list(csv.DictReader(file))
    assert report["canonical_questions"] == sum(int(row["questions"]) for row in rows if row["level"] == "year")
    assert report["canonical_questions"] == sum(int(row["questions"]) for row in rows if row["level"] == "session")
    assert dict(Counter(record.classification.subject for record in bank)) == report["subject_distribution"]
    assert report["phase1_audit"]["input_sha256"] == file_hash(ROOT / "data/question_bank.json")
    assert file_hash(ROOT / "reports/phase1_manual_review_queue.json") == file_hash(
        ROOT / "data/review/manual_review_queue.json"
    )
    shares = Counter()
    for row in read("data/topic_weightage.json")["rows"]:
        shares[row["subject"]] += row["within_subject_weighted_share"]
    assert all(abs(share - 1) < .0001 for share in shares.values())


@pytest.mark.parametrize("provider", ["openai", "anthropic", "google"])
def test_structured_ai_budget_cache_and_text_gate(tmp_path, provider, pilot):
    taxon = load_taxonomy()[0]
    env = {
        "OPENAI_API_KEY": "test-only", "ANTHROPIC_API_KEY": "test-only", "GOOGLE_API_KEY": "test-only",
        f"NEET_{provider.upper()}_MODEL": "test-model", "NEET_AI_MAX_REQUESTS": "1",
        "NEET_AI_MAX_USD": "0.1", "NEET_AI_INPUT_USD_PER_MILLION": "1",
        "NEET_AI_OUTPUT_USD_PER_MILLION": "1",
    }
    payload = {"taxon_id": taxon.id, "rationale": "fixture"}
    formatted = {
        "openai": {"output": [{"content": [{"type": "output_text", "text": json.dumps(payload)}]}]},
        "anthropic": {"content": [{"name": "classify", "input": payload}]},
        "google": {"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]},
    }
    calls = []
    def transport(url, headers, body):
        calls.append((url, bool(headers), body))
        return formatted[provider]

    disabled = AIAdvisor(tmp_path, provider, False, env, transport)
    advisor = AIAdvisor(tmp_path, provider, True, env, transport)
    assert disabled.suggest(pilot[128].original, [taxon], reliable=True) is None
    assert advisor.suggest(pilot[1].original, [taxon], reliable=False) is None
    assert calls == []
    assert advisor.suggest(pilot[128].original, [taxon], reliable=True).taxon_id == taxon.id
    assert advisor.suggest(pilot[128].original, [taxon], reliable=True).taxon_id == taxon.id
    assert advisor.suggest(pilot[91].original, [taxon], reliable=True) is None
    assert len(calls) == 1 and advisor.cache_hits == 1 and 0 < advisor.cost_ceiling <= .1


def test_authority_scan_validation_and_revised_key(bank):
    root = ROOT / "data/phase2_sources"
    rows = read_scan_booklet(root / "nta-neet-2024-code-t1.pdf", "T1")
    assert len(rows) >= 170
    entries = read_key(root / "nta-2024-main-revised.pdf", 2024, "05.05.2024")
    assert len(entries["T1"]) == 200
    verified = [q.answer.official for q in bank if q.original.year == 2024 and q.answer.official]
    assert verified and all(a.authority_booklet and a.paper_code == "T1" for a in verified)
