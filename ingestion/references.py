"""Documented metadata references. These notices carry no answer verification."""
from datetime import date

CBSE_2015 = "https://www.cbse.gov.in/newsite_old/attach/08-07-2015.pdf"
NTA_2024 = "https://exams.nta.ac.in/NEET/images/neet-re-exam-admit-card-public-notice.pdf"

SESSION_REFERENCES = [
    {
        "examination": "NEET", "year": 2019, "session": "odisha",
        "examination_date": "2019-05-20",
        "reference": "https://nta.ac.in/Download/Notice/20190529150455.pdf",
    },
    {
        "examination": "NEET", "year": 2020, "session": "phase_2",
        "examination_date": "2020-10-14",
        "reference": "https://nta.ac.in/Download/Notice/Notice_20201020132414.pdf",
    },
    {
        "examination": "NEET", "year": 2023, "session": "manipur",
        "examination_date": "2023-06-06",
        "reference": "https://www.nta.ac.in/Download/Notice/Notice_20230611222225.pdf",
    },
]


def check_historical_metadata(source):
    identity = source.examination, source.year, source.session
    source.publisher_examination_date = source.examination_date
    source.publisher_session = source.session
    references = {
        ("AIPMT", 2015, "cancelled"): (date(2015, 5, 3), "cancelled", CBSE_2015),
        ("NEET", 2024, "re_examination"): (date(2024, 6, 23), "re_examination", NTA_2024),
        ("NEET", 2026, "re_examination"): (
            date(2026, 6, 21), "re_examination", "https://nta.ac.in/Download/Notice/Notice_20260516152513.pdf"
        ),
    }
    if identity == ("AIPMT", 2015, "main") and source.examination_date == date(2015, 7, 25):
        references[identity] = (date(2015, 7, 25), "re_examination", CBSE_2015)
    if identity not in references:
        return
    known_date, session, url = references[identity]
    source.metadata_reference = url
    if source.examination_date != known_date:
        source.warnings.append("publisher_date_conflicts_with_official_session_notice")
        source.examination_date = known_date
    if source.session != session:
        source.warnings.append("session_resolved_from_exam_date_and_official_notice")
        source.session = session
