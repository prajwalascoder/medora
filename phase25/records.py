"""Versioned records and publication gates for the Phase 2.5 bank."""
from typing import Literal, Optional

from pydantic import BaseModel, model_validator

from ingestion.models import Question
from phase2.models import AnswerReview, Classification, Finding, OfficialMatch, Readiness
from phase2.official import verify_answer

from .difficulty import DifficultyEstimate, estimate
from .images import ImageAudit


class PublishedQuestion(BaseModel):
    schema_version: Literal["neet-question/2.5.0"] = "neet-question/2.5.0"
    id: str
    original: Question
    presentation: Literal["text", "image_first", "incomplete"]
    question_text_reliable: bool
    solution_text_reliable: bool
    manual_visual_review: bool
    answer_quarantined: bool
    answer: AnswerReview
    classification: Classification
    classification_reason: str
    difficulty: DifficultyEstimate
    image_audit: Optional[ImageAudit]
    visual_practice_ready: bool
    readiness: Readiness
    duplicate_cluster_ids: list[str]
    findings: list[Finding]
    phase2_bank_sha256: str

    @model_validator(mode="after")
    def check_publication(self):
        flags = self.readiness
        if self.id != self.original.id:
            raise ValueError("Historical ID was changed")
        if self.answer.official_verified:
            match = self.answer.official
            q = self.original
            if not match or (match.examination, match.year, match.session, match.language) != (
                q.examination, q.year, q.session, q.language
            ) or q.paper_code and match.paper_code != q.paper_code:
                raise ValueError("Official match disagrees with the historical source")
        if flags.practice_ready and (
            not flags.archive_ready or flags.rejected or self.answer_quarantined or
            not self.answer.effective_options or self.answer.solution_consistency == "conflicts" or
            self.answer.status not in {"official_verified", "publisher_verified", "independently_calculated"}
        ):
            raise ValueError("Practice requires an archived question and a usable answer")
        if self.visual_practice_ready and (
            not flags.practice_ready or not self.image_audit or self.image_audit.status != "passed"
            or self.image_audit.unsafe_answer_content or self.image_audit.option_labels != list("ABCD")
            or self.question_text_reliable or self.presentation != "image_first"
        ):
            raise ValueError("Visual practice requires safe, complete visual evidence and four choices")
        if flags.practice_ready and not (self.question_text_reliable or self.visual_practice_ready):
            raise ValueError("Practice requires reliable text or approved visual presentation")
        if flags.mock_ready and (
            not flags.practice_ready or self.difficulty.level == "unknown" or self.difficulty.confidence < .55 or
            self.classification.status != "classified" or self.classification.confidence < .76 or
            self.classification.syllabus_eligibility != "currently_eligible" or
            not (self.question_text_reliable or self.manual_visual_review) or
            any(f.scope == "source" and f.severity == "review" for f in self.findings)
        ):
            raise ValueError("Mock readiness requirements were not met")
        if flags.ai_reference_ready and (
            not flags.practice_ready or not self.question_text_reliable or not self.solution_text_reliable or
            self.classification.status != "classified" or self.answer.solution_consistency != "agrees" or
            any(f.scope in {"source", "question", "solution"} and f.severity != "info" for f in self.findings)
        ):
            raise ValueError("AI retrieval requires reliable question and solution text")
        return self


def revise(row, match: Optional[OfficialMatch], image, classifier, baseline_digest):
    findings = [finding for finding in row.findings if finding.code != "classification_needs_review"]
    answer = verify_answer(row.original, match, row.answer.independent) if match else row.answer
    matched, publisher = answer.official, answer.publisher_key
    conflict = any(f.code == "official_publisher_disagreement" for f in findings) or bool(
        matched and publisher and publisher.status in {"accepted", "dropped"} and (
            matched.dropped != (publisher.status == "dropped") or matched.accepted_options != publisher.options
        )
    )
    if conflict and not any(f.code == "official_publisher_disagreement" for f in findings):
        findings.append(Finding(code="official_publisher_disagreement", scope="answer", severity="review",
                                detail="The mapped final key differs from the publisher key. Use is quarantined."))
    if answer.solution_consistency == "conflicts" and not any(f.code == "answer_solution_conflict" for f in findings):
        findings.append(Finding(code="answer_solution_conflict", scope="answer", severity="review",
                                detail="The mapped key differs from an explicit publisher solution claim."))
    answer_quarantined = conflict or answer.solution_consistency == "conflicts" or answer.status == "disputed"
    blocking = any(f.severity == "blocking" and f.scope in {"question", "source"} for f in findings)
    context = row.model_copy(update={"answer": answer})
    if answer_quarantined:
        context = context.model_copy(update={"solution_text_reliable": False})
    classification, reason, ranks = classifier.classify(context)
    difficulty = estimate(context, classification, ranks, answer_quarantined or blocking)
    for code, detail, scope in (
        ("classification_needs_review", reason if classification.status != "classified" else None, "classification"),
        ("difficulty_unknown", difficulty.reason if difficulty.level == "unknown" else None, "classification"),
        ("visual_crop_failed", ", ".join(image.reasons) if image and image.status == "blocked" else None, "question"),
    ):
        if detail:
            findings.append(Finding(code=code, detail=detail, scope=scope, severity="review"))
    archive = row.readiness.archive_ready
    visual_pass = bool(image and image.status == "passed" and not image.unsafe_answer_content)
    manual_visual = row.content_verification == "visually_reviewed" and visual_pass
    usable_key = bool(answer.effective_options) and answer.status in {
        "official_verified", "publisher_verified", "independently_calculated",
    } and not answer_quarantined
    can_display = not blocking and (row.question_text_reliable or visual_pass)
    practice = archive and usable_key and can_display
    mock = (
        practice and (row.question_text_reliable or manual_visual)
        and classification.status == "classified" and classification.confidence >= .76
        and classification.syllabus_eligibility == "currently_eligible" and difficulty.confidence >= .55
        and not any(f.scope == "source" and f.severity == "review" for f in findings)
    )
    reference = (
        practice and row.question_text_reliable and row.solution_text_reliable
        and classification.status == "classified" and answer.solution_consistency == "agrees"
        and not any(f.scope in {"source", "question", "solution"} and f.severity != "info" for f in findings)
    )
    return PublishedQuestion(
        id=row.id, original=row.original, presentation="text" if row.question_text_reliable else
        "image_first" if visual_pass else "incomplete", question_text_reliable=row.question_text_reliable,
        solution_text_reliable=row.solution_text_reliable, manual_visual_review=manual_visual,
        answer_quarantined=answer_quarantined, answer=answer, classification=classification,
        classification_reason=reason, difficulty=difficulty, image_audit=image,
        visual_practice_ready=practice and not row.question_text_reliable,
        readiness=Readiness(archive_ready=archive, practice_ready=practice, mock_ready=mock,
                            ai_reference_ready=reference, rejected=row.readiness.rejected,
                            review_required=any(f.severity != "info" for f in findings)),
        duplicate_cluster_ids=row.duplicate_cluster_ids, findings=findings, phase2_bank_sha256=baseline_digest,
    )
