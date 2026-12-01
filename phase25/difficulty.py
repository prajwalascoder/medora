"""Subject rubrics based on available evidence, with explicit abstention."""
import re
from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

from phase2.classify import NUMBERS, cognitive_skill, tokens
from .classify import usable_solution

LEVELS = ("easy", "moderate", "hard")
OPERATIONS = re.compile(
    r"\b(?:apply|calculate|evaluate|substitut\w*|rearrang\w*|convert\w*|differentiat\w*|integrat\w*|"
    r"equat\w*|balanc\w*|compar\w*|infer\w*|isolate|eliminate|derive|deduc\w*|compute|determine)\b", re.I
)
RECALL = re.compile(r"\b(?:recall|named|called|identify the (?:fact|term|example)|known as|state the|belongs to)\b", re.I)
MECHANISM = re.compile(r"\b(?:intermediate|mechanism|stereoselect\w*|nucleophil\w*|resonance structure|"
                       r"oxidation number changes?)\b", re.I)


class DifficultyEstimate(BaseModel):
    level: Literal["easy", "moderate", "hard", "unknown"]
    score: Optional[int] = Field(default=None, ge=0, le=100)
    confidence: float = Field(ge=0, le=1)
    rubric: str
    reason: str
    solving_seconds: Optional[int] = None
    features: dict[str, int]

    @model_validator(mode="after")
    def guard_unknown(self):
        if (self.level == "unknown") != (self.score is None):
            raise ValueError("Unknown difficulty has no numeric score")
        return self


WEIGHTS = {
    "Physics": {"calculation": 13, "step": 6, "concept": 13, "visual": 10, "distractor": 5,
                "scientific_recall": -8, "mechanism": 0, "analysis": 8},
    "Chemistry": {"calculation": 10, "step": 6, "concept": 12, "visual": 7, "distractor": 6,
                  "scientific_recall": -9, "mechanism": 10, "analysis": 10},
    "Biology": {"calculation": 6, "step": 5, "concept": 11, "visual": 9, "distractor": 8,
                "scientific_recall": -12, "mechanism": 0, "analysis": 13},
}


def reason_steps(solution):
    sentences = re.split(r"\n+|(?<=[.;])\s+(?=[A-Z])", solution)
    decisions = set()
    for part in sentences:
        text = re.sub(r"^\s*step\s*\d+[\s:.)−-]*", "", part, flags=re.I)
        action = OPERATIONS.search(text)
        words = tuple(tokens(text))
        if action and len(words) >= 3:
            decisions.add((action[0].lower()[:5], words[-3:]))
    return min(5, len(decisions))


def estimate(row, classification, ranks, quarantined=False):
    q = row.original
    stem = q.question_content or ""
    solution = "" if quarantined else usable_solution(row)
    independent = row.answer.independent
    if independent and not quarantined:
        solution += "\n" + independent.reasoning
    baseline_types = set(classification.question_types)
    quantitative = "numerical" in baseline_types
    if not quantitative and len(NUMBERS.findall(stem)) >= 2 and re.search(r"[=×±]", stem):
        quantitative = True
    structured = bool(baseline_types & {"assertion_reason", "statement_based", "match_the_following"})
    visual = int(bool(baseline_types & {"diagram_based", "graph_based"}))
    calculation = 0
    if quantitative:
        quantities = len(set(NUMBERS.findall(stem + "\n" + solution)))
        calculation = 1 + int(quantities >= 3) + int(quantities >= 5 and reason_steps(solution) >= 2)
    recall = bool(baseline_types & {"direct_recall", "ncert_factual"}) or bool(RECALL.search(stem))
    top_score = ranks[0][0]
    distinct_topics = {
        taxon.unit_id for score, taxon, evidence, _ in ranks[:5]
        if score >= max(2.7, top_score * .68)
        and any(item.startswith(("stem: ", "solution: ")) for item in evidence)
    }
    integration = min(2, max(len(distinct_topics) - 1, 0))
    topic_crossovers = structured and len(distinct_topics) >= 2
    if topic_crossovers and "multi_concept" not in classification.question_types:
        classification.question_types.append("multi_concept")
        classification.cognitive_skill = cognitive_skill(classification.question_types)
    choice_tokens = [set(tokens(opt.text)) for opt in q.answer_options if opt.text_complete and opt.text]
    close_distractors = int(any(len(a & b) >= 2 and len(a & b) / len(a | b) >= .58
                                for i, a in enumerate(choice_tokens) for b in choice_tokens[i+1:] if a | b))
    if len(choice_tokens) == 4 and structured:
        close_distractors += 1
    steps = reason_steps(solution)
    signals = {"calculation": calculation, "step": steps, "concept": integration, "visual": visual,
               "distractor": close_distractors, "scientific_recall": int(recall),
               "mechanism": int(q.subject == "Chemistry" and bool(MECHANISM.search(stem + "\n" + solution))),
               "analysis": int(structured)}
    rubric = f"{q.subject.lower()}-evidence-rubric/2.5"
    coupled_math = quantitative or signals["mechanism"] or visual
    if quarantined or (not row.question_text_reliable and not solution) or (
        coupled_math and not solution and (not row.question_text_reliable or not structured)
    ) or (not solution and not any(signals.values()) and classification.status != "classified"):
        reason = ("quarantined_source_or_answer" if quarantined else
                  "incomplete_statement_and_no_reliable_solution" if not row.question_text_reliable and not solution else
                  "reasoning_complexity_unproven")
        return DifficultyEstimate(level="unknown", confidence=0, rubric=rubric, reason=reason, features=signals)
    weights = WEIGHTS[q.subject]
    score = 30 + sum(weights[key] * value for key, value in signals.items())
    if solution and steps == 0 and not quantitative and not structured and not visual and not integration:
        score -= 3
    score = min(100, max(0, score))
    level = "easy" if score < 37 else "moderate" if score < 66 else "hard"
    confidence = min(.9, .57 + .15 * bool(solution) + .10 * row.question_text_reliable
                     + .06 * (classification.status == "classified"))
    seconds = min(220, max(30, 38 + 10 * calculation + 12 * steps + 16 * integration + 12 * visual
                           + 8 * close_distractors + 15 * structured - 8 * recall))
    return DifficultyEstimate(level=level, score=score, confidence=round(confidence, 3), rubric=rubric,
                              reason="solution_and_item_signals" if solution else "complete_item_signals",
                              solving_seconds=seconds, features=signals)
