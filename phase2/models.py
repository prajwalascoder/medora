from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

from ingestion.models import Answer, Question

SCHEMA_VERSION = "neet-question/2.0.0"
DifficultyLevel = Literal["easy", "moderate", "hard"]
Subject = Literal["Physics", "Chemistry", "Botany", "Zoology", "Biology"]
Eligibility = Literal["currently_eligible", "historical_syllabus_only", "partially_eligible",
                      "syllabus_mapping_uncertain", "requires_review"]


class Taxon(BaseModel):
    id: str
    source_subject: Literal["Physics", "Chemistry", "Biology"]
    subject: Subject
    class_level: Literal[11, 12]
    unit_id: str
    unit: str
    chapter: str
    chapter_aliases: list[str] = Field(default_factory=list)
    topic: str
    subtopics: list[str]
    keywords: list[str]
    baseline: Literal["included", "historical", "partial"] = "included"
    source_page: Optional[int] = None


class Classification(BaseModel):
    subject: Subject
    class_level: Optional[Literal[11, 12]] = None
    unit_id: Optional[str] = None
    chapter: Optional[str] = None
    topic: Optional[str] = None
    subtopic: Optional[str] = None
    taxon_id: Optional[str] = None
    question_types: list[str]
    cognitive_skill: str
    estimated_solving_seconds: int = Field(ge=15, le=300)
    confidence: float = Field(ge=0, le=1)
    status: Literal["classified", "review", "unclassified"]
    evidence: list[str]
    method: str
    ai_review_recommended: bool
    syllabus_eligibility: Eligibility


class Difficulty(BaseModel):
    level: DifficultyLevel
    score: int = Field(ge=0, le=100)
    estimated: Literal[True] = True
    confidence: float = Field(ge=0, le=1)
    rubric: str
    features: dict[str, int]


class Finding(BaseModel):
    code: str
    detail: str
    scope: Literal["question", "solution", "source", "answer", "classification", "duplicate"]
    severity: Literal["info", "review", "blocking"]


class OfficialMatch(BaseModel):
    examination: str
    year: int
    session: str
    paper_code: str
    language: str
    question_number: int = Field(ge=1)
    booklet_page: Optional[int] = Field(default=None, ge=1)
    booklet_reference: str
    booklet_sha256: str
    authority_booklet: bool = False
    key_reference: str
    key_sha256: str
    key_page: int = Field(ge=1)
    option_map: dict[str, str]
    method: Literal["explicit_booklet_crosswalk", "unique_text_and_option_match"]
    accepted_options: list[Literal["A", "B", "C", "D"]]
    dropped: bool = False

    @model_validator(mode="after")
    def validate_booklet_mapping(self):
        if set(self.option_map) != set("1234") or set(self.option_map.values()) != set("ABCD"):
            raise ValueError("Official choice mapping requires a four-option bijection")
        if self.dropped == bool(self.accepted_options) or self.accepted_options != sorted(set(self.accepted_options)):
            raise ValueError("Final key result must contain accepted labels or a drop")
        return self


class IndependentAnswer(BaseModel):
    accepted_options: list[Literal["A", "B", "C", "D"]]
    reasoning: str
    reviewer: str
    reference: Optional[str] = None


class AnswerReview(BaseModel):
    status: Literal["official_verified", "publisher_verified", "independently_calculated",
                    "publisher_only", "disputed", "dropped", "unknown"]
    effective_options: list[Literal["A", "B", "C", "D"]]
    publisher_key: Optional[Answer] = None
    official: Optional[OfficialMatch] = None
    independent: Optional[IndependentAnswer] = None
    publisher_verified: bool
    official_verified: bool
    solution_consistency: Literal["agrees", "conflicts", "unconfirmed"]


class Readiness(BaseModel):
    archive_ready: bool
    practice_ready: bool
    mock_ready: bool
    ai_reference_ready: bool
    review_required: bool
    rejected: bool


class Transformation(BaseModel):
    operation: str
    version: str
    input_sha256: str
    evidence: list[str]


class CanonicalQuestion(BaseModel):
    schema_version: Literal["neet-question/2.0.0"] = SCHEMA_VERSION
    id: str
    original: Question
    presentation: Literal["text", "image_first", "incomplete"]
    question_text_reliable: bool
    solution_text_reliable: bool
    content_verification: Literal["asset_checked", "visually_reviewed", "needs_review", "rejected"]
    solution_verification: Literal["publisher_agrees", "answer_conflict", "requires_review", "unavailable"]
    answer: AnswerReview
    classification: Classification
    difficulty: Difficulty
    duplicate_cluster_ids: list[str] = Field(default_factory=list)
    readiness: Readiness
    findings: list[Finding]
    transformation_history: list[Transformation]

    @model_validator(mode="after")
    def enforce_invariants(self):
        if self.id != self.original.id:
            raise ValueError("Canonical ID must preserve the historical record ID")
        flags = self.readiness
        if flags.rejected and any((flags.archive_ready, flags.practice_ready, flags.mock_ready,
                                   flags.ai_reference_ready)):
            raise ValueError("Rejected records cannot be eligible")
        if (flags.practice_ready or flags.mock_ready or flags.ai_reference_ready) and not flags.archive_ready:
            raise ValueError("Eligible records require an archived appearance")
        if self.answer.official_verified:
            official = self.answer.official
            if not official or (official.examination, official.year, official.session, official.language) != (
                self.original.examination, self.original.year, self.original.session, self.original.language
            ) or self.original.paper_code and self.original.paper_code != official.paper_code:
                raise ValueError("Official verification needs matching booklet and key evidence")
        if (flags.practice_ready or flags.mock_ready or flags.ai_reference_ready) and (
            not self.answer.effective_options or self.answer.status in {"disputed", "dropped", "unknown"}
        ):
            raise ValueError("Eligible records require a usable effective key")
        if flags.mock_ready and (not flags.practice_ready or
                                 self.classification.syllabus_eligibility != "currently_eligible"):
            raise ValueError("Mock candidates require an eligible practice question")
        if flags.ai_reference_ready and not self.question_text_reliable:
            raise ValueError("AI reference requires reliable machine-readable content")
        return self
