import re
from collections import defaultdict

from .models import Answer
from .pdf import clean_body, line_data, ordered_text, source_box, union_rect

EXPLICIT_ANSWER = re.compile(r"^Answer\s*:\s*(.*)$", re.I)
SOLVED_OPTION = re.compile(
    r"(?<!in)\bcorrect\s+(?:answer|option|choice)\s+is\s+(?:option\s+)?"
    r"(?:\((?-i:[A-D])\)|(?-i:[A-D]))(?=\s*[.!]?\s*$)", re.I,
)
SOLUTION_LABEL = re.compile(r"^(?:(?i:option)\s+)?([A-D])(?:[.)—–:]|\s+[—–-])(?:\s|$)")
LABELS = re.compile(r"(?:\(?[A-D]\)?)(?:\s*(?:[,;/&+]|\band\b|\bor\b)\s*\(?[A-D]\)?)*\.?$", re.I)


def make_answer(raw, origin, source_pdf, box):
    normalized = " ".join(raw.strip().split())
    labels = []
    body_claim = SOLUTION_LABEL.match(normalized) if origin == "publisher_solution" else None
    if origin == "publisher_solution" and re.fullmatch(r"(?i:option) \(?[A-D]\)?", normalized):
        body_claim = re.search(r"([A-D])\)?$", normalized)
    if LABELS.fullmatch(normalized):
        labels = sorted(set(re.findall(r"\b[A-D]\b", normalized.upper())))
        status = "accepted"
    elif body_claim:
        labels = [body_claim[1]]
        status = "accepted"
    elif not normalized or normalized.lower() in {"-", "–", "—", "n/a", "na", "not available", "unknown"}:
        status = "unavailable"
    elif re.fullmatch(
        r"(?:question\s+)?(?:dropped|deleted|cancelled|canceled|withdrawn|bonus(?: question)?|"
        r"no (?:correct option|option is correct|correct answer)(?: is correct)?|all options incorrect)\.?",
        normalized, re.I,
    ):
        status = "dropped"
    else:
        status = "unrecognized"
    return Answer(source_type=origin, source_pdf=source_pdf, source=box, raw=raw, status=status,
                  options=labels)


def map_numeric_labels(answer, option_labels):
    if answer.status != "unrecognized" or not {"1", "2", "3", "4"}.issubset(option_labels):
        return answer
    raw = " ".join(answer.raw.split())
    match = re.fullmatch(
        r"\(?[1-4]\)?(?:\s*(?:[,;/&+]|\band\b|\bor\b)\s*\(?[1-4]\)?)*\.?",
        raw, re.I,
    )
    if not match:
        return answer
    options = sorted({option_labels[digit] for digit in re.findall(r"[1-4]", raw)})
    return answer.model_copy(update={"status": "accepted", "options": options})


def x_center(line):
    return (line.box.x0 + line.box.x1) / 2


def parse_key(document, inventory):
    entries = defaultdict(list)
    prior_blank_row = []
    previous_page = None
    for number in inventory.answer_key_pages:
        lines = [line for line in clean_body(list(line_data(document[number - 1])))
                 if "DejaVuSans" in line.spans[0]["font"]]
        markers = [line for line in lines if line.bold and line.text.strip().isdecimal()]
        answers = [line for line in lines if not line.bold]
        first_top = min((line.box.y0 for line in markers), default=746)
        leading = [line for line in answers if line.box.y0 < first_top - 1]
        # Some historical keys paginate between the question-number row and answer
        # row. Require neighboring pages and match each observed column.
        if previous_page == number - 1 and prior_blank_row:
            leading_by_number = {
                index: [line for line in leading if abs(x_center(line) - column) < 22]
                for index, column in prior_blank_row
            }
            if all(leading_by_number.values()) and sum(map(len, leading_by_number.values())) == len(leading):
                for index, content in leading_by_number.items():
                    previous = entries[index][-1]
                    raw = ordered_text(content) or ""
                    evidence = source_box(number, union_rect(line.box for line in content))
                    item = make_answer(raw, "publisher_key", inventory.path, evidence)
                    entries[index][-1] = item.model_copy(update={"supporting_sources": [previous.source]})
        last_top = max((line.box.y0 for line in markers), default=0)
        prior_blank_row = []
        for marker in markers:
            index = int(marker.text)
            column = x_center(marker)
            below = [
                other.box.y0 for other in markers if other.box.y0 > marker.box.y0 + 5
                and abs(x_center(other) - column) < 5
            ]
            bottom = min(below, default=746)
            content = [line for line in answers if marker.box.y0 + 6 < line.box.y0 < bottom - 1
                       and abs(x_center(line) - column) < 22]
            raw = ordered_text(content) or ""
            evidence = source_box(number, union_rect([marker.box, *(line.box for line in content)]))
            entries[index].append(make_answer(raw, "publisher_key", inventory.path, evidence))
            if not content and last_top >= 640 and last_top - marker.box.y0 < 3:
                prior_blank_row.append((index, column))
        previous_page = number
    return entries


def solution_claims(lines, page, source_pdf):
    claims = []
    for line in lines:
        explicit = EXPLICIT_ANSWER.fullmatch(line.text.strip())
        summary = SOLVED_OPTION.search(line.text)
        if explicit:
            raw = explicit[1]
        elif summary:
            raw = re.search(r"([A-D])\)?$", summary[0])[1]
        else:
            continue
        claims.append(make_answer(raw, "publisher_solution", source_pdf, source_box(page, line.box)))
    return claims


def agrees(first, other):
    return (
        first.status in {"accepted", "dropped"} and other.status == first.status
        and first.options == other.options
    )
