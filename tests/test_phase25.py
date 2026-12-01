import json
import threading
from collections import Counter
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import pytest
from pydantic import ValidationError

from ingestion.models import SourceInventory
from ingestion.pdf import file_hash
from phase2.models import CanonicalQuestion
from phase25.classify import ImprovedClassifier
from phase25.feasibility import PROFILES, component_rows, quotas_for, solve
from phase25.images import audit_crops
from phase25.official import EVIDENCE_DIRECTORY, additional_matches, key_2023
from phase25.practice import PracticeData, handler_for
from phase25.records import PublishedQuestion
from phase25.recovery import MultimodalRecovery

ROOT = Path(__file__).resolve().parents[1]


def read(relative):
    return json.loads((ROOT / relative).read_text())


@pytest.fixture(scope="module")
def baseline():
    return [CanonicalQuestion.model_validate(q) for q in read("data/question_bank_canonical.json")]


@pytest.fixture(scope="module")
def bank():
    return {row["id"]: PublishedQuestion.model_validate(row) for row in read("data/phase25/question_bank_canonical.json")}


@pytest.fixture(scope="module")
def pilot(bank):
    return {row.original.question_number: row for row in bank.values()
            if row.original.year == 2026 and row.original.session == "re_examination"}


def test_real_visual_audit_uses_original_segments(pilot, baseline):
    source_path = pilot[7].original.source_pdf
    source = next(item for item in read("reports/source_inventory.json") if item["path"] == source_path)
    ids = {pilot[n].id for n in (1, 4, 7, 39, 48)}
    audit = dict(audit_crops(ROOT, [row for row in baseline if row.id in ids],
                            {source_path: SourceInventory.model_validate(source)}))
    for number in (1, 4, 7):
        q = pilot[number]
        assert audit[q.id].status == "passed"
        assert q.visual_practice_ready and not q.question_text_reliable
        assert not q.readiness.ai_reference_ready
        assert all(asset.dpi == 300 for asset in q.original.original_question_image_assets)
    assert audit[pilot[7].id].segment_count == 2
    assert [asset.page for asset in pilot[7].original.original_question_image_assets] == [6, 7]
    assert audit[pilot[39].id].status == "blocked"
    assert audit[pilot[48].id].unsafe_answer_content
    assert not pilot[48].readiness.practice_ready


def test_learner_payload_has_graphic_options_and_excludes_answers(pilot):
    items = {row["id"]: row for row in read("data/phase25/image_practice_items.json")}
    item = items[pilot[4].id]
    assert [choice["id"] for choice in item["option_controls"]] == list("ABCD")
    assert all(choice["images"] for choice in item["option_controls"])
    assert all((ROOT / image).is_file() for choice in item["option_controls"] for image in choice["images"])
    assert set(item) == {"id", "exam", "year", "session", "source_pdf", "source_pdf_sha256", "question_number",
                         "display_mode", "segment_paths", "segments", "option_controls", "zoom",
                         "machine_readable_text_complete"}
    assert item["machine_readable_text_complete"] is False


def test_practice_http_solution_gated_until_submission(pilot):
    data = PracticeData(ROOT)
    qid = pilot[7].id
    with ThreadingHTTPServer(("127.0.0.1", 0), handler_for(data)) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        endpoint = f"http://127.0.0.1:{server.server_port}"
        try:
            with urlopen(endpoint + "/api/item?" + urlencode({"id": qid})) as response:
                item = json.load(response)
            assert [image["page"] for image in item["segments"]] == [6, 7]
            with urlopen(endpoint + "/image?" + urlencode({"path": item["segments"][0]["path"]})) as response:
                assert response.read(8) == b"\x89PNG\r\n\x1a\n"
            solution = data.solutions[qid]
            asset = solution["solution_images"][0]
            with pytest.raises(HTTPError) as caught:
                urlopen(endpoint + "/image?" + urlencode({"path": asset["path"]}))
            assert caught.value.code == 404
            request = Request(endpoint + "/api/grade", method="POST", data=json.dumps(
                {"id": qid, "choice": solution["accepted_options"][0]}
            ).encode(), headers={"Content-Type": "application/json"})
            with urlopen(request) as response:
                results = json.load(response)
            assert results["correct"]
            token = results["solution_images"][0]["token"]
            with urlopen(endpoint + "/image?" + urlencode({"path": asset["path"], "token": token})) as response:
                assert response.read(8) == b"\x89PNG\r\n\x1a\n"
        finally:
            server.shutdown()
            thread.join()


def test_2023_official_scan_crosswalk_uses_all_options(baseline, bank):
    entries = key_2023(ROOT / EVIDENCE_DIRECTORY / "nta-2023-final.pdf")
    assert len(entries) == 200 and entries[2].dropped and entries[150].options == (1, 3)
    matches, manifest = additional_matches(ROOT, baseline)
    assert matches and len(matches) == manifest["matches"]
    assert all(match.paper_code == "E1" and match.authority_booklet for match in matches.values())
    assert any(match.question_number != bank[qid].original.question_number for qid, match in matches.items())
    assert all(bank[qid].answer.official == match for qid, match in matches.items())
    wrong = next(row for row in baseline if row.id in matches)
    other_session = wrong.model_copy(update={"original": wrong.original.model_copy(update={"session": "re_examination"})})
    assert additional_matches(ROOT, [other_session])[0] == {}
    wrong_language = wrong.model_copy(update={"original": wrong.original.model_copy(update={"language": "Hindi"})})
    assert additional_matches(ROOT, [wrong_language])[0] == {}


def test_confirmed_disagreements_remain_in_archive_only(bank, baseline):
    examples = [row for row in baseline if any(f.code == "official_publisher_disagreement" for f in row.findings)]
    assert {(r.original.year, r.original.question_number) for r in examples} == {(2025, 177), (2026, 128)}
    for baseline_row in examples:
        row = bank[baseline_row.id]
        assert row.answer == baseline_row.answer
        assert row.answer_quarantined and row.readiness.archive_ready
        assert not any((row.readiness.practice_ready, row.readiness.mock_ready, row.readiness.ai_reference_ready))


def test_taxonomy_aliases_and_explicit_unknown_on_real_records(bank, baseline):
    engine = ImprovedClassifier(baseline)
    assert any("convert galvanometer into voltmeter" in topic.keywords for topic in engine.topics.values())
    newly_classified = [row for row in baseline if row.classification.status != "classified" and
                        bank[row.id].classification.status == "classified"]
    assert newly_classified
    incomplete_former_easy = [row for row in baseline if row.difficulty.level == "easy"
                              and not row.question_text_reliable and not row.solution_text_reliable
                              and not row.answer.independent]
    assert incomplete_former_easy and all(bank[row.id].difficulty.level == "unknown" for row in incomplete_former_easy)
    assert any(row.classification.status == "classified" and row.classification.subject == "Biology"
               for row in bank.values())
    assert all(row.classification.subject == "Biology" for row in bank.values()
               if row.original.subject == "Biology" and row.classification.status != "classified")


def test_exact_paper_witnesses_match_quota_and_repeat_families(bank):
    feasibility = read("reports/paper_generation_feasibility.json")
    family = {row["id"]: group for group, members in component_rows([
        {"id": row.id, "duplicate_cluster_ids": row.duplicate_cluster_ids} for row in bank.values()
    ]).items() for row in members}
    for policy, spec in feasibility["policies"].items():
        for name, profile in spec["profiles"].items():
            papers = profile["witness_papers_question_ids"]
            assert len(papers) == profile["max_disjoint_papers"]
            used = [family[qid] for paper in papers for qid in paper]
            assert len(used) == len(set(used))
            quotas = quotas_for(PROFILES[name])
            for paper in papers:
                items = [bank[qid] for qid in paper]
                assert all(row.readiness.mock_ready for row in items)
                assert policy != "official_only" or all(row.answer.official_verified for row in items)
                assert Counter((row.original.subject, "any_known" if PROFILES[name] is None else row.difficulty.level)
                               for row in items) == quotas
            assert sum(row["shortage"] for row in profile["bucket_shortages_for_one_maximum_assignment"]) == (
                180 - profile["max_assignable_for_one"]
            )


def test_exact_repeat_matching_handles_competition():
    choices = [
        {"id": "p", "duplicate_cluster_ids": ["same"], "subject": "Physics", "difficulty": "easy"},
        {"id": "c", "duplicate_cluster_ids": ["same"], "subject": "Chemistry", "difficulty": "easy"},
        {"id": "p2", "duplicate_cluster_ids": [], "subject": "Physics", "difficulty": "easy"},
    ]
    result = solve(component_rows(choices), {("Physics", "easy"): 1, ("Chemistry", "easy"): 1})
    assert result["max_disjoint_papers"] == 1
    assert set(result["witness_papers_question_ids"][0]) == {"p2", "c"}


def test_banks_validated_and_source_snapshot_unchanged(bank, baseline, pilot):
    assert set(bank) == {row.id for row in baseline}
    digest = file_hash(ROOT / "data/question_bank_canonical.json")
    assert all(bank[old.id].original == old.original and bank[old.id].phase2_bank_sha256 == digest for old in baseline)
    for flag in ("practice_ready", "mock_ready", "ai_reference_ready", "visual_practice_ready"):
        output = read(f"data/phase25/question_bank_{flag}.json")
        assert {row["id"] for row in output} == {
            row.id for row in bank.values() if (
                row.visual_practice_ready if flag == "visual_practice_ready" else getattr(row.readiness, flag)
            )
        }
    invalid = pilot[48].model_dump()
    invalid["visual_practice_ready"] = True
    with pytest.raises(ValidationError):
        PublishedQuestion.model_validate(invalid)


def test_multimodal_offline_planning_and_default_safety(pilot, tmp_path):
    queue = read("reports/ai_recovery_queue.json")
    assert queue["dispatched_requests"] == 0 and not queue["approved"]
    assert queue["estimated_first_100"]["requests"] <= 100
    assert queue["estimated_first_100"]["estimated_input_tokens"] > 0
    calls = []
    env = {"OPENAI_API_KEY": "fixture", "NEET_OPENAI_MODEL": "fixture", "NEET_AI_MAX_REQUESTS": "2",
           "NEET_AI_MAX_USD": "100", "NEET_AI_INPUT_USD_PER_MILLION": "1",
           "NEET_AI_OUTPUT_USD_PER_MILLION": "1", "NEET_AI_REQUESTS_PER_MINUTE": "60"}
    def mock_http(*args):
        calls.append(args)
        result = {"statement": None, "option_a": None, "option_b": None, "option_c": None, "option_d": None,
                  "equations": [], "visible_structure_notes": [], "uncertainties": ["manual inspection"]}
        return {"output": [{"content": [{"type": "output_text", "text": json.dumps(result)}]}]}
    offline = MultimodalRecovery(ROOT, "openai", env=env, transport=mock_http)
    assert offline.propose(pilot[4]) is None and not calls
    adapter = MultimodalRecovery(ROOT, "openai", approved=True, env=env, transport=mock_http)
    adapter.cache = tmp_path
    assert adapter.propose(pilot[48]) is None
    assert adapter.propose(pilot[4]).statement is None
    assert adapter.propose(pilot[4]).uncertainties == ["manual inspection"]
    assert len(calls) == 1 and calls[0][2]["input"][0]["content"][1]["type"] == "input_image"
