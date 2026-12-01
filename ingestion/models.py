from datetime import date
from typing import Literal, Optional

from pydantic import AliasChoices, BaseModel, Field, model_validator

OptionLabel = Literal["A", "B", "C", "D"]
Subject = Literal["Physics", "Chemistry", "Biology"]
AnswerState = Literal["accepted", "dropped", "unavailable", "unrecognized"]


class SourceBox(BaseModel):
    page: int = Field(ge=1)
    bbox: tuple[float, float, float, float]

    @model_validator(mode="after")
    def valid_rectangle(self):
        left, top, right, bottom = self.bbox
        if not (0 <= left < right and 0 <= top < bottom):
            raise ValueError("empty or invalid source rectangle")
        return self


class Asset(SourceBox):
    path: str
    kind: Literal["question", "solution", "equation", "graphic", "table", "graphic_option"]
    sha256: str
    dpi: int
    option: Optional[OptionLabel] = None
    context: Literal["question", "solution"] = "question"


class Issue(BaseModel):
    code: str
    detail: str
    severity: Literal["info", "review", "structural"] = "review"


class Answer(BaseModel):
    source_type: Literal["publisher_key", "publisher_solution", "official_key"]
    source_pdf: str
    source: SourceBox
    raw: str
    supporting_sources: list[SourceBox] = Field(default_factory=list)
    status: AnswerState
    options: list[OptionLabel] = Field(default_factory=list)


class Option(BaseModel):
    label: OptionLabel
    source_label: Optional[str] = None
    text: Optional[str] = None
    text_complete: bool
    source: Optional[SourceBox] = None
    assets: list[Asset] = Field(default_factory=list)


class WorkedSolution(BaseModel):
    text: Optional[str] = None
    text_complete: bool
    original_assets: list[Asset]
    answer: Optional[Answer] = None
    explicit_answer_claims: list[Answer] = Field(default_factory=list)


class Verification(BaseModel):
    extracted: bool = True
    structurally_validated: bool
    publisher_answer_matched: bool
    official_answer_verified: bool = False
    content_review_required: bool
    rejected: bool = False
    eligible_for_scored_exams: bool = False


class Question(BaseModel):
    id: str
    examination: Optional[Literal["NEET", "AIPMT"]]
    year: Optional[int]
    session: Optional[str]
    examination_date: Optional[date]
    paper_code: Optional[str]
    language: Optional[str]
    question_number: int = Field(ge=1)
    subject: Optional[Subject]
    class_level: Optional[int] = Field(
        default=None, validation_alias=AliasChoices("class", "class_level"), serialization_alias="class"
    )
    chapter: Optional[str] = None
    topic: Optional[str] = None
    subtopic: Optional[str] = None
    difficulty: Optional[str] = None
    difficulty_confidence: Optional[float] = Field(default=None, ge=0, le=1)
    question_type: Optional[Literal[
        "multiple_choice", "numerical", "assertion_reason", "statement_based", "match_the_following"
    ]]
    question_content: Optional[str]
    question_text_complete: bool
    answer_options: list[Option]
    correct_options: list[OptionLabel]
    answer_status: AnswerState
    worked_solution: Optional[WorkedSolution]
    mathematical_expressions: list[Asset]
    diagram_assets: list[Asset]
    original_question_image_assets: list[Asset]
    source_pdf: str
    source_pdf_sha256: str
    source_page_numbers: list[int]
    source_bounding_boxes: list[SourceBox]
    answer_key_source: Optional[Answer]
    official_answer_source: Optional[Answer] = None
    content_hash: str
    extraction_warnings: list[Issue]
    verification_status: Verification
    syllabus_eligibility: Optional[bool] = None

    @model_validator(mode="after")
    def validate_structure(self):
        labels = [option.label for option in self.answer_options]
        if labels != sorted(set(labels)):
            raise ValueError("options must be unique and ordered")
        if self.correct_options != sorted(set(self.correct_options)):
            raise ValueError("accepted answers must be unique and ordered")
        if self.answer_status == "accepted" and not self.correct_options:
            raise ValueError("accepted answer needs options")
        if self.answer_status != "accepted" and self.correct_options:
            raise ValueError("only accepted answers can select options")
        if self.source_page_numbers != sorted({box.page for box in self.source_bounding_boxes}):
            raise ValueError("page list and source boxes disagree")
        status = self.verification_status
        if status.official_answer_verified and self.official_answer_source is None:
            raise ValueError("official verification needs mapped official evidence")
        if status.eligible_for_scored_exams and (
            status.content_review_required or status.rejected or not status.structurally_validated
            or not status.publisher_answer_matched or self.answer_status != "accepted"
        ):
            raise ValueError("unresolved question cannot be scored")
        return self


class SubjectBoundary(BaseModel):
    subject: Subject
    first_page: int
    last_page: int
    first_heading_y: float
    expected_questions: int
    declared_first_question: int
    declared_last_question: int
    observed_first_question: Optional[int] = None
    observed_last_question: Optional[int] = None
    observed_question_count: Optional[int] = None


class SourceInventory(BaseModel):
    filename: str
    path: str
    sha256: str
    duplicate_of: Optional[str] = None
    examination: Optional[Literal["NEET", "AIPMT"]] = None
    year: Optional[int] = None
    session: Optional[str] = None
    original_title: Optional[str] = None
    paper_code: Optional[str] = None
    language: Optional[str] = None
    examination_date: Optional[date] = None
    pages: Optional[int] = None
    expected_questions: Optional[int] = None
    observed_question_count: Optional[int] = None
    question_numbering: Optional[str] = None
    subject_boundaries: list[SubjectBoundary] = Field(default_factory=list)
    answer_key_available: Optional[bool] = None
    answer_key_pages: list[int] = Field(default_factory=list)
    worked_solutions_available: Optional[bool] = None
    solution_pages: list[int] = Field(default_factory=list)
    layout: str = "unsupported"
    layout_details: dict = Field(default_factory=dict)
    mathematical_equation_format: Optional[str] = None
    embedded_image_placements: Optional[int] = None
    body_image_placements: Optional[int] = None
    content_origin: Optional[str] = None
    image_only_pages: list[int] = Field(default_factory=list)
    cross_page_questions: list[int] = Field(default_factory=list)
    metadata_evidence: Optional[str] = None
    publisher_examination_date: Optional[date] = None
    publisher_session: Optional[str] = None
    metadata_reference: Optional[str] = None
    warnings: list[str] = Field(default_factory=list)
