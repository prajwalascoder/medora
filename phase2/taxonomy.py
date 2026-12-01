import csv
import hashlib
from pathlib import Path

from .models import Taxon

VERSION = "nmc-neet-2026-ncert-crosswalk/1.0.0"
NMC_URL = "https://neet.nta.nic.in/document/syllabus-for-neet-ug-2026-examination/"
PDF_URL = ("https://cdnbbsr.s3waas.gov.in/s37bc1ec1d9c3426357e69acd5bf320061/"
           "uploads/2026/01/202601081066816297.pdf")
NCERT_URL = "https://ncert.nic.in/textbook.php"
DICTIONARY = Path(__file__).with_name("topics.tsv")


def load_taxonomy(path=DICTIONARY):
    units = {}
    topics = []
    with path.open(encoding="utf-8") as handle:
        for row in csv.reader(handle, delimiter="|"):
            if not row or row[0].startswith("#"):
                continue
            if row[0] == "@":
                _, unit_id, title, page = row
                units[unit_id] = (title, int(page) if page.strip() else None)
                continue
            unit_id, track, grade, chapter, topic, subtopics, terms, baseline, aliases = row
            title, page = units[unit_id]
            source_subject = {"P": "Physics", "C": "Chemistry", "B": "Biology"}[unit_id[0]]
            topics.append(Taxon(
                id=f"{unit_id.lower()}-{sum(item.unit_id == unit_id for item in topics) + 1:02d}",
                source_subject=source_subject, subject=track or source_subject, class_level=int(grade),
                unit_id=unit_id, unit=title, chapter=chapter, topic=topic, source_page=page,
                subtopics=[term.strip() for term in subtopics.split(";") if term.strip()],
                keywords=[term.strip() for term in terms.split(";") if term.strip()],
                chapter_aliases=[term.strip() for term in aliases.split(";") if term.strip()],
                baseline=baseline or "included",
            ))
    official = {topic.unit_id for topic in topics if topic.baseline == "included"}
    expected = {f"{subject}{i:02d}" for subject, count in (("P", 20), ("C", 20), ("B", 10))
                for i in range(1, count + 1)}
    if official != expected:
        raise ValueError(f"Taxonomy units disagree with NMC baseline: {official ^ expected}")
    return topics


def taxonomy_export(topics):
    hierarchy = {}
    for item in topics:
        units = hierarchy.setdefault(item.subject, {}).setdefault(str(item.class_level), {})
        chapters = units.setdefault(item.unit_id, {"title": item.unit, "chapters": {}})["chapters"]
        chapters.setdefault(item.chapter, []).append(item.id)
    return {
        "version": VERSION, "baseline_year": 2026, "target_year": 2027, "provisional": True,
        "verified_as_of": "2026-11-30", "nmc_notice_date": "2025-12-22",
        "official_source": NMC_URL, "official_pdf": PDF_URL, "ncert_reference": NCERT_URL,
        "dictionary_sha256": hashlib.sha256(DICTIONARY.read_bytes()).hexdigest(),
        "mapping_note": ("The 50 official NMC units anchor the index. Class, NCERT chapter and biology track "
                         "are a curated learning crosswalk. Shared biology concepts may remain unassigned."),
        "hierarchy": hierarchy, "topics": [topic.model_dump(mode="json") for topic in topics],
    }
