import hashlib
from collections import Counter
from pathlib import Path

import pymupdf
import pytest
from pydantic import ValidationError

from ingestion.extract import extract_document
from ingestion.inventory import inspect_document
from ingestion.models import Question
from ingestion.pdf import file_hash
from ingestion.pilot import failures

ROOT = Path(__file__).resolve().parents[1]
PILOT = ROOT / "previous year question paper/re-neet-2026.pdf"


@pytest.fixture(scope="module")
def pilot(tmp_path_factory):
    root = tmp_path_factory.mktemp("pilot")
    path = root / PILOT.name
    path.symlink_to(PILOT)
    source = inspect_document(root, path, file_hash(path))
    questions, diagnostics = extract_document(root, source, 200)
    return root, source, {question.question_number: question for question in questions}, diagnostics


def test_pilot_structure(pilot):
    _, source, items, diagnostics = pilot
    assert source.layout == "pracbee_single_column_v2"
    assert source.pages == 156 and source.expected_questions == 180
    assert source.observed_question_count == 180
    assert source.answer_key_pages == [87] and source.solution_pages == list(range(88, 157))
    assert Counter(item.subject for item in items.values()) == {"Physics": 45, "Chemistry": 45, "Biology": 90}
    assert [scope.first_page for scope in source.subject_boundaries] == [2, 28, 52]
    assert set(items) == set(range(1, 181))
    assert not failures(source, list(items.values()), diagnostics)


def test_vector_equations_missing_from_plain_text_q1(pilot):
    root, _, items, _ = pilot
    q1 = items[1]
    with pymupdf.open(PILOT) as document:
        assert "An ac voltage" in document[1].get_text()
        assert "220" not in document[1].get_text()
    assert q1.question_content.startswith("An ac voltage")
    assert not q1.question_text_complete
    images = [asset for asset in q1.mathematical_expressions if asset.context == "question"]
    assert images and all((root / asset.path).stat().st_size for asset in images)
    assert [(option.label, option.text) for option in q1.answer_options] == [
        ("A", "22.0 A"), ("B", "2.2 A"), ("C", "5.5 A"), ("D", "11.0 A")
    ]


def test_graphics_attached_to_all_options_q4(pilot):
    root, _, items, _ = pilot
    q4 = items[4]
    assets = [option.assets for option in q4.answer_options]
    assert [option.label for option in q4.answer_options] == list("ABCD")
    assert all(option.text is None and not option.text_complete for option in q4.answer_options)
    assert all(len(group) == 1 and group[0].kind == "graphic_option" for group in assets)
    with pymupdf.open(PILOT) as document:
        bounds = {tuple(round(x, 3) for x in entry["bbox"]) for entry in document[2].get_image_info()}
    for label, (asset,) in zip("ABCD", assets):
        assert asset.option == label and asset.page == 3 and asset.bbox in bounds
        assert hashlib.sha256((root / asset.path).read_bytes()).hexdigest() == asset.sha256


def test_two_source_page_segments_and_option_order_q7(pilot):
    _, source, items, _ = pilot
    q7 = items[7]
    assert 7 in source.cross_page_questions
    assert q7.source_page_numbers == [6, 7]
    assert [asset.page for asset in q7.original_question_image_assets] == [6, 7]
    assert [option.assets[0].page for option in q7.answer_options] == [6, 6, 7, 7]
    assert items[8].source_page_numbers == [7]
    assert q7.source_bounding_boxes[-1].bbox[3] < items[8].source_bounding_boxes[0].bbox[1]


def test_corruption_visible_in_original_q39(pilot):
    _, _, items, _ = pilot
    q39 = items[39]
    assert q39.source_page_numbers == [24]
    assert '=""' in q39.question_content
    assert "corrupted_question_text" in {issue.code for issue in q39.extraction_warnings}
    assert not q39.question_text_complete
    assert q39.verification_status.content_review_required


def test_image_only_chemistry_stem_and_options_q48(pilot):
    _, _, items, _ = pilot
    q48 = items[48]
    assert q48.subject == "Chemistry"
    assert q48.question_content is None and not q48.question_text_complete
    stem, *options = q48.diagram_assets
    assert stem.kind == "graphic" and stem.context == "question" and stem.option is None
    assert all(assets.assets[0].kind == "graphic_option" for assets in q48.answer_options)
    assert [asset.option for asset in options if asset.context == "question"] == list("ABCD")


def test_answer_mapping_dropped_multiple_and_missing(pilot):
    _, _, items, _ = pilot
    assert items[1].answer_key_source.source.page == 87
    assert items[1].worked_solution.answer.source.page == 88
    assert items[43].answer_status == "dropped" and items[43].correct_options == []
    assert items[128].answer_status == "accepted" and items[128].correct_options == ["B", "D"]
    assert items[128].verification_status.publisher_answer_matched
    assert items[132].answer_status == "unavailable" and items[132].correct_options == []
    assert items[131].verification_status.publisher_answer_matched
    assert not items[1].verification_status.official_answer_verified
    assert items[180].question_type == "match_the_following"
    assert any(asset.kind == "table" for asset in items[180].diagram_assets)


def test_schema_and_rendered_source_traceability(pilot):
    root, source, items, _ = pilot
    q7 = items[7]
    assert Question.model_validate_json(q7.model_dump_json(by_alias=True)) == q7
    data = q7.model_dump(mode="json")
    data["verification_status"]["official_answer_verified"] = True
    with pytest.raises(ValidationError, match="official verification needs mapped official evidence"):
        Question.model_validate(data)
    data["verification_status"]["official_answer_verified"] = False
    data["source_page_numbers"] = [6]
    with pytest.raises(ValidationError, match="source boxes disagree"):
        Question.model_validate(data)
    with pymupdf.open(root / source.path) as document:
        for asset in q7.original_question_image_assets:
            stored = pymupdf.Pixmap(root / asset.path)
            original = document[asset.page - 1].get_pixmap(
                clip=pymupdf.Rect(asset.bbox), dpi=asset.dpi, alpha=False, annots=False
            )
            assert (stored.width, stored.height) == (original.width, original.height)
            assert stored.samples == original.samples
            assert stored.width > 1200
