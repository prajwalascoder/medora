import json
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher

import pymupdf

from ingestion.pdf import file_hash

from .models import AnswerReview, IndependentAnswer, OfficialMatch

RE_KEY = "https://neet.nta.nic.in/final-answer-keys-for-neet-ug-2026-re-examination/"
RE_BOOKLET = "https://static.pw.live/5eb393ee95fab7468a79d189/7313ba05-f544-4f5a-8b30-157bcc8b6673.pdf"
NTA_2026_BOOKLET = "https://nta.ac.in/Download/ExamPaper/Paper_20260623155453.pdf"
NTA_2025_BOOKLET = "https://nta.ac.in/Download/ExamPaper/Paper_20251004204701_b008f0fd.pdf"
NTA_2024_BOOKLET = "https://nta.ac.in/Download/ExamPaper/Paper_20250124132822.pdf"
AAKASH_PREFIX = ("https://dcx0p3on5z8dw.cloudfront.net/Aakash/s3fs-public/"
                 "pdf_management_files/target_solutions/Aakash-NEET-2025-Question_Paper_and_Solution_")
KEY_SOURCES = (
    ("nta-2026-re-final.pdf", 2026, "re_examination", "21.06.2026", RE_KEY),
    ("nta-2025-final.pdf", 2025, "main", "04.05.2025",
     "https://neet.nta.nic.in/document/final-answer-keys-for-neetug-2025/"),
    ("nta-2024-main-revised.pdf", 2024, "main", "05.05.2024",
     "https://nta.ac.in/Download/Notice/Notice_20240726171027.pdf"),
)


@dataclass(frozen=True)
class KeyChoice:
    options: tuple
    dropped: bool
    page: int


@dataclass(frozen=True)
class BookletItem:
    number: int
    page: int
    stem: str
    options: dict


def normalized_stem(text):
    text = unicodedata.normalize("NFC", text).casefold().replace("−", "-")
    text = re.sub(r"(?<=\w)-\s*\n\s*(?=\w)", "", text)
    return " ".join(re.findall(r"[^\W_]+|[+−±×÷=<>‒–—-]", text))


def normalized_choice(text):
    if not text:
        return ""
    text = unicodedata.normalize("NFC", text).replace("−", "-").replace("’", "'")
    text = re.sub(r"(?<=\w)-\s*\n\s*(?=\w)", "", text).strip()
    return re.sub(r"\s+", "", text).rstrip(".")


def read_key(path, expected_year, expected_date):
    codes = defaultdict(dict)
    with pymupdf.open(path) as document:
        for page in document:
            text = page.get_text()
            header = " ".join(text.split())
            if (not re.search(r"FINAL ANSWER KEY", header, re.I) or str(expected_year) not in header
                    or expected_date not in header):
                continue
            code = re.search(r"Test Booklet Code\s*:\s*([A-Z0-9]+)", header, re.I)
            if not code:
                continue
            # NTA tables print cells in row order. The question columns contain
            # ascending runs, independently checked below for each booklet code.
            lines = [line.strip() for line in text.splitlines() if line.strip()]
            first = next((i for i, line in enumerate(lines) if line.isdecimal() and line == "1"), None)
            if first is None:
                continue
            content = lines[first:]
            pairs = {}
            for index in range(0, len(content) - 1, 2):
                number, value = content[index:index + 2]
                if not number.isdecimal():
                    break
                number = int(number)
                if number in pairs or not 1 <= number <= 250:
                    break
                if value.casefold() in {"drop", "dropped", "bonus"}:
                    pairs[number] = KeyChoice((), True, page.number + 1)
                elif re.fullmatch(r"[1-4](?:\s*[,;/]\s*[1-4])*", value):
                    pairs[number] = KeyChoice(tuple(sorted(set(map(int, re.findall(r"[1-4]", value))))),
                                              False, page.number + 1)
                else:
                    break
            if set(pairs) in (set(range(1, 181)), set(range(1, 201))):
                if codes[code[1]] and codes[code[1]] != pairs:
                    raise ValueError(f"Ambiguous official entries for {path.name} code {code[1]}")
                codes[code[1]] = pairs
    return dict(codes)


def words_in_reading_order(items):
    return " ".join(
        " ".join(word[4] for word in sorted(group, key=lambda word: word[0]))
        for group in y_rows(items)
    )


def y_rows(words):
    rows = []
    for word in sorted(words, key=lambda item: (item[1], item[0])):
        if not rows or abs(word[1] - rows[-1][0][1]) > 3.0:
            rows.append([])
        rows[-1].append(word)
    return rows


def split_booklet_question(words):
    markers = [word for group in y_rows(words)
               for word in sorted(group, key=lambda item: item[0]) if re.fullmatch(r"\([1-4]\)", word[4])]
    options_markers = []
    for marker in reversed(markers):
        if marker[4][1] == "4321"[len(options_markers)]:
            options_markers.append(marker)
            if len(options_markers) == 4:
                break
    if len(options_markers) != 4:
        return words_in_reading_order(words), {}
    options_markers.reverse()
    marker_rows = [sorted(group, key=lambda word: word[0]) for group in y_rows(options_markers)]
    options = defaultdict(list)
    stem = []
    for word in words:
        if word in options_markers:
            continue
        previous = [row for row in marker_rows if word[1] >= row[0][1] - 3]
        if not previous:
            stem.append(word)
            continue
        row = previous[-1]
        marker = next((marker for marker in reversed(row) if word[0] >= marker[0] - 2), row[0])
        options[marker[4][1]].append(word)
    return words_in_reading_order(stem), {label: words_in_reading_order(value) for label, value in options.items()}


def read_code70_booklet(path):
    found = []
    active = None
    with pymupdf.open(path) as document:
        for page in list(document)[1:]:
            header = " ".join(page.get_text(clip=pymupdf.Rect(0, 0, 595, 48)).split())
            if not re.search(r"Re-NEET\s*\(UG\)-2026.*Code\s*[-–]\s*70", header, re.I) or "ENGLISH" not in header:
                continue
            for left, right in ((28, 297), (308, 582)):
                words = [word for word in page.get_text("words") if left <= word[0] < right and 46 <= word[1] < 810]
                markers = sorted((word for word in words if word[0] < left + 10
                                  and re.fullmatch(r"[1-9]\d{0,2}\.?", word[4])), key=lambda word: word[1])
                for word in sorted(words, key=lambda item: (item[1], item[0])):
                    if word in markers:
                        number = int(word[4].rstrip("."))
                        active = (number, page.number + 1, [])
                        found.append(active)
                    elif active is not None:
                        active[2].append(word)
                # Answer cells can have raised glyphs above the question anchor
                # but matches with math/figures are excluded from automated linking.
    if [item[0] for item in found] != list(range(1, 181)):
        raise ValueError(f"Booklet anchors did not match 1–180; found {len(found)}")
    return [BookletItem(number, page, *split_booklet_question(words)) for number, page, words in found]


def read_scan_booklet(path, code, profile=None):
    sidecar = path.with_suffix(".ocr.json")
    if not sidecar.is_file():
        raise ValueError("Coordinate OCR cache is unavailable for this scan")
    ocr = json.loads(sidecar.read_text())
    if file_hash(path) != ocr["pdf_sha256"]:
        raise ValueError("OCR cache does not belong to this official booklet")
    if not any(word["text"] == code for word in ocr["pages"][0]["words"]):
        raise ValueError("Could not corroborate the booklet code on the cover")
    left_margin, split, question_limit = profile or {
        "70": ((.060, .092), .496, 180),
        "48": ((.085, .122), .508, 180),
        "T1": ((.050, .090), .502, 200),
    }[code]
    right_margin = (split, .553)
    anchors = []
    for n, page in enumerate(ocr["pages"][1:], 2):
        for start, stop, margin, column in ((.052, split, left_margin, 0), (split, .95, right_margin, 1)):
            word_list = [word for word in page["words"] if
                         start <= word["x0"] < stop and .095 <= word["y0"] < .907 and word["text"] not in {"|", "I"}]
            for word in sorted(word_list, key=lambda w: (w["y0"], w["x0"])):
                marker = re.fullmatch(r"([1-9]\d{0,2})\.?", word["text"])
                if marker and margin[0] <= word["x0"] <= margin[1] and int(marker[1]) <= question_limit:
                    anchors.append((n, column, word["y0"], int(marker[1]), word))
    if len({marker[3] for marker in anchors}) < 140:
        raise ValueError("OCR did not independently identify enough official question numbers")
    frequency = defaultdict(int)
    for anchor in anchors:
        frequency[anchor[3]] += 1
    found = []
    for index, (n, column, top, number, anchor) in enumerate(anchors):
        # An OCR substitution must not displace genuine number boundaries.
        if frequency[number] != 1 or (index and number <= anchors[index - 1][3]):
            continue
        next_top = .907
        if index + 1 < len(anchors):
            nxt = anchors[index + 1]
            if nxt[:2] == (n, column):
                if nxt[3] != number + 1:
                    continue
                next_top = nxt[2] - .002
        page = ocr["pages"][n - 1]
        width, height = page["width"], page["height"]
        start, stop = (.052, split) if column == 0 else (split, .95)
        words = []
        for word in page["words"]:
            if word is anchor or word["text"] == "|" or re.match(r"(?:\[?Contd|(?:48|T1|E1)_English)", word["text"], re.I) or not (
                start <= word["x0"] < stop and top - .002 <= word["y0"] < next_top
            ):
                continue
            text = word["text"]
            label = re.fullmatch(r"\(?([1-4])\)", text)
            if label:
                text = f"({label[1]})"
            words.append((word["x0"] * width, word["y0"] * height, word["x1"] * width,
                          word["y1"] * height, text))
        found.append(BookletItem(number, n, *split_booklet_question(words)))
    return found


def read_aakash_booklet(path, first, last):
    items = []
    active = None
    offset = 0
    with pymupdf.open(path) as document:
        for page in document:
            if "NEET (UG)-2025 (Code-48)" not in page.get_text():
                raise ValueError(f"Booklet header disagrees on page {page.number + 1}")
            words = [word for word in page.get_text("words")
                     if 48 <= word[0] < 561 and 55 <= word[1] < 735]
            anchors = [word for word in words if word[0] < 55 and re.fullmatch(r"[1-9]\d{0,2}\.", word[4])]
            finished_y = []
            for word in words:
                if word[4] == "Answer" and word[0] < 90 and any(
                    other[4].startswith("(")
                    and 0 <= other[0] - word[2] <= 12 and abs(other[1] - word[1]) < 2.5
                    for other in words
                ):
                    finished_y.append(word[1])
            events = [(anchor[1], anchor) for anchor in anchors] + [(y, None) for y in finished_y]
            events.sort(key=lambda row: row[0])
            for y, group in ((g[0][1], g) for g in y_rows(words)):
                marks = [entry for entry in events if abs(entry[0] - y) < 3]
                if marks:
                    _, mark = marks[0]
                    if mark is None:
                        active = None
                        continue
                    active = (int(mark[4][:-1]), page.number + 1, [])
                    items.append(active)
                if active is not None:
                    for word in group:
                        if word not in anchors:
                            active[2].append((word[0], word[1] + offset, word[2], word[3] + offset, *word[4:]))
            offset += page.rect.height
    if [item[0] for item in items] != list(range(first, last + 1)):
        raise ValueError(f"Booklet anchors did not match {first}–{last}; found {len(items)}")
    return [BookletItem(number, page, *split_booklet_question(words)) for number, page, words in items]


def match_text(question, booklet, key, key_sha, booklet_sha, *, year=2026, session="re_examination",
               code="70", key_reference=RE_KEY, booklet_reference=RE_BOOKLET, authority=False):
    if (question.examination, question.year, question.session, question.language) != (
        "NEET", year, session, "English"
    ) or question.paper_code not in {None, code}:
        return None
    if not question.question_text_complete or any(asset.context == "question" for asset in question.diagram_assets):
        return None
    options = {option.label: normalized_choice(option.text)
               for option in question.answer_options if option.text_complete}
    signature = set(options.values())
    if not question.question_content or len(signature) != 4 or "" in signature:
        return None
    stem = normalized_stem(question.question_content)
    if len(stem) < 30:
        return None
    candidates = []
    for row in booklet:
        options_by_number = {label: normalized_choice(value) for label, value in row.options.items()}
        if len(options_by_number) != 4 or set(options_by_number.values()) != signature:
            continue
        candidate = normalized_stem(row.stem)
        similarity = SequenceMatcher(None, stem, candidate, autojunk=False).ratio()
        if similarity >= .85:
            candidates.append((similarity, row, options_by_number))
    candidates.sort(key=lambda row: -row[0])
    if not candidates or candidates[0][0] < .94 or (
        len(candidates) > 1 and candidates[0][0] - candidates[1][0] < .06
    ):
        return None
    _, row, options_by_number = candidates[0]
    reverse = {value: label for label, value in options.items()}
    option_map = {number: reverse[value] for number, value in options_by_number.items()}
    choice = key.get(row.number)
    if not choice:
        return None
    return OfficialMatch(
        examination="NEET", year=year, session=session, language="English",
        paper_code=code, question_number=row.number, booklet_page=row.page,
        booklet_reference=booklet_reference, booklet_sha256=booklet_sha, authority_booklet=authority,
        key_reference=key_reference, key_sha256=key_sha, key_page=choice.page,
        option_map=option_map, method="unique_text_and_option_match",
        accepted_options=sorted(option_map[str(number)] for number in choice.options), dropped=choice.dropped,
    )


def load_official(root, questions):
    folder = root / "data/phase2_sources"
    inventory = []
    matches = {}
    for filename, year, session, date, reference in KEY_SOURCES:
        path = folder / filename
        item = {"year": year, "session": session, "reference": reference, "file": filename,
                "status": "file_unavailable", "matches": 0}
        inventory.append(item)
        if not path.is_file():
            continue
        digest = file_hash(path)
        keys = read_key(path, year, date)
        item.update(sha256=digest, booklet_codes=sorted(keys),
                    status="key_read_crosswalk_unavailable" if keys else "key_format_requires_review")
        booklets = []
        if (year, session) == (2026, "re_examination") and "70" in keys:
            booklets.extend((
                ("70", "nta-neet-2026-code-70.pdf", NTA_2026_BOOKLET, lambda p: read_scan_booklet(p, "70"), True),
                ("70", "pw-neet-2026-re-code-70-english.pdf", RE_BOOKLET, read_code70_booklet, False),
            ))
        if (year, session) == (2025, "main") and "48" in keys:
            booklets.append(
                ("48", "nta-neet-2025-code-48.pdf", NTA_2025_BOOKLET, lambda p: read_scan_booklet(p, "48"), True)
            )
            for subject, first, last in (("Physics", 1, 45), ("Chemistry", 46, 90), ("Biology", 91, 180)):
                booklets.append((
                    "48", f"aakash-neet-2025-code-48-{subject.lower()}.pdf",
                    f"{AAKASH_PREFIX}{subject}_Code-48.pdf",
                    lambda file, lower=first, upper=last: read_aakash_booklet(file, lower, upper), False,
                ))
        if (year, session) == (2024, "main") and "T1" in keys:
            booklets.append(("T1", "nta-neet-2024-code-t1.pdf", NTA_2024_BOOKLET,
                             lambda p: read_scan_booklet(p, "T1"), True))
        proposed = defaultdict(list)
        item["booklets"] = []
        for code, booklet_filename, booklet_reference, read_booklet, authority in booklets:
            booklet_path = folder / booklet_filename
            detail = {"code": code, "language": "English", "file": booklet_filename,
                      "reference": booklet_reference, "status": "unavailable", "authority_booklet": authority}
            item["booklets"].append(detail)
            if not booklet_path.is_file():
                continue
            try:
                booklet = read_booklet(booklet_path)
            except ValueError as err:
                detail["issue"] = str(err)
                detail["status"] = "parser_review"
                continue
            booklet_sha = file_hash(booklet_path)
            detail.update(status="compared", sha256=booklet_sha, records=len(booklet))
            for question in questions:
                match = match_text(question, booklet, keys[code], digest, booklet_sha, year=year, session=session,
                                   code=code, key_reference=reference, booklet_reference=booklet_reference,
                                   authority=authority)
                if match:
                    proposed[(code, match.question_number)].append((question.id, match))
        accepted = {}
        for candidates in proposed.values():
            if len({qid for qid, _ in candidates}) != 1 or len({
                (tuple(match.accepted_options), match.dropped) for _, match in candidates
            }) != 1:
                continue
            qid, match = max(candidates, key=lambda pair: pair[1].authority_booklet)
            if qid not in accepted or match.authority_booklet:
                accepted[qid] = match
        matches.update(accepted)
        if accepted:
            item.update(matches=len(accepted), status="partially_crosswalked",
                        authority_booklet_matches=sum(value.authority_booklet for value in accepted.values()))
    return matches, inventory


def verify_answer(question, official=None, independent=None):
    publisher = question.answer_key_source
    publisher_ok = question.verification_status.publisher_answer_matched
    conflict = any(warning.code == "answer_key_solution_mismatch" for warning in question.extraction_warnings)
    claims = question.worked_solution.explicit_answer_claims if question.worked_solution else []
    claimed = {tuple(claim.options) for claim in claims if claim.status == "accepted"}
    if official and (not official.dropped and claimed and claimed != {tuple(official.accepted_options)}
                     or official.dropped and claimed):
        conflict = True
    if official:
        options = official.accepted_options
        if official.dropped:
            status, options = "dropped", []
        else:
            status = "official_verified"
    elif conflict:
        status, options = "disputed", []
    elif question.answer_status == "dropped":
        status, options = "dropped", []
    elif independent and publisher and publisher.status == "accepted" and (
        publisher.options != independent.accepted_options
    ):
        status, options = "disputed", []
    elif independent:
        status, options = "independently_calculated", independent.accepted_options
    elif publisher and publisher.status == "accepted":
        status = "publisher_verified" if publisher_ok else "publisher_only"
        options = publisher.options
    else:
        status, options = "unknown", []
    consistency = "conflicts" if conflict else "agrees" if publisher_ok or (
        official and claimed and claimed == {tuple(official.accepted_options)}
    ) else "unconfirmed"
    return AnswerReview(status=status, effective_options=options, publisher_key=publisher, official=official,
                        independent=independent, publisher_verified=publisher_ok, official_verified=bool(official),
                        solution_consistency=consistency)
