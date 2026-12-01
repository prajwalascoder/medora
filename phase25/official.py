"""Additional NTA evidence. Historical publisher numbering is never joined to key rows."""
import re
from collections import defaultdict

import pymupdf

from ingestion.pdf import file_hash
from phase2.official import KeyChoice, match_text, read_scan_booklet

KEY_URL = "https://nta.ac.in/Download/Notice/Notice_20230615172159.pdf"
BOOKLET_URL = "https://nta.ac.in/Download/ExamPaper/Paper_20231108004734.pdf"
KEY_SHA256 = "04ed02fd571f5596878f98c1b11ae33c3072f9748bab2aededa2f12e694994ca"
BOOKLET_SHA256 = "8633a3811ea0744796e1593f0567e619468d239bea9c24daf7f768a775ccd4d0"
EVIDENCE_DIRECTORY = "data/phase2_sources/phase25"
CODE = "E1"
PROFILE = ((.078, .103), .512, 200)


def key_2023(path, code=CODE):
    with pymupdf.open(path) as document:
        for page in document:
            text = page.get_text()
            if not re.search(r"NEET UG 2023 FINAL ANSWER KEY\s*-\s*DATE OF EXAM\s*-\s*07\.05\.2023", text):
                continue
            marker = re.search(r"BOOK CODE\s*:\s*([A-Z0-9]+)", text)
            if not marker or marker[1] != code:
                continue
            choices = {}
            has_drop_legend = bool(re.search(r"5\s+DENOTES\s+QUESTION\s+IS\s+DROPPED", text))
            multi = {label: (int(first), int(second)) for label, first, second in re.findall(
                r"\b([A-Z])\s+DENOTES BOTH\s+([1-4])\s*&\s*([1-4])\s+ARE CORRECT", text,
            )}
            for line in text.splitlines():
                if not re.match(r"\s*\|\s*\d+", line):
                    continue
                cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
                if len(cells) != 16:
                    raise ValueError("Unexpected NTA key table width")
                for number, value in zip(cells[::2], cells[1::2]):
                    if not number.isdecimal() or int(number) in choices:
                        raise ValueError("Duplicate or unreadable key row")
                    number = int(number)
                    if value == "5" and has_drop_legend:
                        choices[number] = KeyChoice((), True, page.number + 1)
                    elif value in multi:
                        choices[number] = KeyChoice(tuple(sorted(set(multi[value]))), False, page.number + 1)
                    elif re.fullmatch(r"[1-4](?:\s*[,;/&]\s*[1-4])*", value):
                        choices[number] = KeyChoice(tuple(sorted({int(n) for n in re.findall("[1-4]", value)})),
                                                    False, page.number + 1)
                    else:
                        raise ValueError(f"Unrecognised official key entry {number}: {value}")
            if set(choices) != set(range(1, 201)):
                raise ValueError("NTA 2023 booklet key did not contain 200 distinct entries")
            return choices
    return {}


def additional_matches(root, rows):
    folder = root / EVIDENCE_DIRECTORY
    key_pdf = folder / "nta-2023-final.pdf"
    booklet_pdf = folder / "nta-2023-english.pdf"
    evidence = {"examination": "NEET", "year": 2023, "session": "main", "paper_code": CODE,
                "key_reference": KEY_URL, "booklet_reference": BOOKLET_URL, "matches": 0}
    try:
        key_sha, booklet_sha = file_hash(key_pdf), file_hash(booklet_pdf)
        if (key_sha, booklet_sha) != (KEY_SHA256, BOOKLET_SHA256):
            raise ValueError("Local 2023 authority PDF digests differ from the pinned NTA evidence")
        key = key_2023(key_pdf)
        if not key:
            raise ValueError("Final key for the documented examination and booklet code is missing")
        booklet = read_scan_booklet(booklet_pdf, CODE, profile=PROFILE)
    except (OSError, RuntimeError, ValueError) as error:
        evidence.update(status="evidence_unavailable_or_unresolved", detail=str(error))
        return {}, evidence
    matches = defaultdict(list)
    for row in rows:
        q = row.original
        if q.year != 2023 or q.session != "main" or not row.question_text_reliable:
            continue
        candidate = match_text(q, booklet, key, key_sha, booklet_sha, year=2023, session="main",
                               code=CODE, key_reference=KEY_URL, booklet_reference=BOOKLET_URL, authority=True)
        if candidate:
            matches[candidate.question_number].append((row.id, candidate))
    verified = dict(candidates[0] for candidates in matches.values() if len(candidates) == 1)
    evidence.update(status="content_crosswalk_checked", matches=len(verified),
                    ambiguous_booklet_numbers=sum(len(items) > 1 for items in matches.values()),
                    scanned_question_slices=len(booklet), key_sha256=key_sha, booklet_sha256=booklet_sha)
    return verified, evidence
