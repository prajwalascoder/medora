import shutil
from pathlib import Path

import pymupdf

from ingestion.answers import map_numeric_labels, parse_key
from ingestion.inventory import build_inventory, inspect_document
from ingestion.layout import collect_entries, split_question
from ingestion.pdf import file_hash, ordered_text

ROOT = Path(__file__).resolve().parents[1]
PAPERS = ROOT / "previous year question paper"


def test_discovery_and_duplicate_detection_with_renamed_actual_pdf(tmp_path):
    originals = tmp_path / "workspace inputs"
    originals.mkdir()
    real = PAPERS / "aipmt-2010-mains.pdf"
    wrong_name = originals / "a-neet-1999.PDF"
    missing_extension = originals / "b-acquired"
    shutil.copyfile(real, wrong_name)
    shutil.copyfile(real, missing_extension)
    (originals / "download.py").write_text('assert response.startswith(b"%PDF-")\n')
    sources = build_inventory(tmp_path)
    assert len(sources) == 2 and sources[0].sha256 == sources[1].sha256
    assert sources[1].duplicate_of == sources[0].path
    for source in sources:
        assert source.examination == "AIPMT"
        assert source.year == 2010 and source.session == "mains"
        assert source.expected_questions == 112
        assert source.observed_question_count == 112


def test_shared_page_subject_boundaries_in_actual_legacy_paper():
    path = PAPERS / "aipmt-2000.pdf"
    source = inspect_document(ROOT, path, file_hash(path))
    physics, chemistry, _ = source.subject_boundaries
    assert physics.last_page == chemistry.first_page
    assert (physics.observed_first_question, physics.observed_last_question) == (1, 47)
    assert (chemistry.observed_first_question, chemistry.observed_last_question) == (48, 96)


def test_compact_layout_and_multiple_key_pages():
    recent = PAPERS / "neet-2023.pdf"
    source = inspect_document(ROOT, recent, file_hash(recent))
    with pymupdf.open(recent) as document:
        sections = source.subject_boundaries
        entries, orphans = collect_entries(document, range(2, 48), sections)
        first = next(item for item in entries if item.number == 51)
        _, options, markers = split_question(first)
        assert not orphans and first.subject == "Chemistry"
        assert len(entries) == 200 and set(markers) == set("ABCD")
        assert all(options[label].visuals for label in "ABCD")
    older = PAPERS / "aipmt-2009.pdf"
    source = inspect_document(ROOT, older, file_hash(older))
    assert len(source.answer_key_pages) == 2
    with pymupdf.open(older) as document:
        keys = parse_key(document, source)
    assert set(keys) == set(range(1, 199))
    assert keys[1][0].source.page == source.answer_key_pages[0]
    assert keys[198][0].source.page == source.answer_key_pages[1]
    assert keys[181][0].options == ["D"]
    assert keys[181][0].source.page == source.answer_key_pages[1]
    assert keys[181][0].supporting_sources[0].page == source.answer_key_pages[0]


def test_numbered_choice_labels_in_2010_mains():
    path = PAPERS / "aipmt-2010-mains.pdf"
    source = inspect_document(ROOT, path, file_hash(path))
    with pymupdf.open(path) as document:
        entries, _ = collect_entries(document, range(2, 38), source.subject_boundaries)
        question = next(item for item in entries if item.number == 76)
        _, options, markers = split_question(question)
        key = parse_key(document, source)
    labels = {markers[label][0][2]: label for label in "ABCD"}
    assert list(labels) == ["1", "2", "3", "4"]
    assert [options[label].lines[0][1].text for label in "ABCD"] == ["B", "A", "D", "C"]
    assert map_numeric_labels(key[76][0], labels).options == ["A"]


def test_raised_chemical_fragments_follow_main_reading_order():
    path = PAPERS / "aipmt-2015.pdf"
    source = inspect_document(ROOT, path, file_hash(path))
    with pymupdf.open(path) as document:
        entries, _ = collect_entries(document, range(2, 45), source.subject_boundaries)
    question = next(item for item in entries if item.number == 53)
    stem, options, _ = split_question(question)
    statement = ordered_text(line for _, line in stem.lines)
    assert statement.startswith("Decreasing order of stability")
    assert statement.index("and") < statement.index("is", statement.index("and"))
    assert len(statement.splitlines()) == 1
    assert all(data.visuals for data in options.values())


def test_single_answer_continues_on_next_key_page():
    path = PAPERS / "neet-2017.pdf"
    source = inspect_document(ROOT, path, file_hash(path))
    with pymupdf.open(path) as document:
        keys = parse_key(document, source)
    evidence = keys[181][0]
    assert evidence.options == ["D"]
    assert evidence.source.page == 51
    assert [item.page for item in evidence.supporting_sources] == [50]
