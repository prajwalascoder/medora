"""Evidence-gated local classification with curriculum aliases and sparse retrieval."""
import math
from collections import Counter, defaultdict
from pathlib import Path
import re

from phase2.classify import Classifier, ngrams, question_types, tokens
from phase2.models import Classification
from phase2.taxonomy import load_taxonomy

TERM_FILE = Path(__file__).with_name("terms.txt")
VERSION = "local-curriculum-retrieval/2.5"
STATUS = {"included": "currently_eligible", "historical": "historical_syllabus_only",
          "partial": "partially_eligible"}
SHARED_BIOLOGY = {"B01", "B03", "B07", "B09", "B10"}
PLANT = re.compile(r"\b(?:plant\w*|flower\w*|angiosperm\w*|pollen|chloroplast\w*|leaf|leaves|stomata|"
                   r"root\s+(?:hair|nodule|pressure)|seed\w*|cambium|xylem|phloem|auxin|gymnosperm\w*|"
                   r"bryophyte\w*|monocot\w*|dicot\w*|phytohormone\w*|legume\w*|Bt cotton)\b", re.I)
ANIMAL = re.compile(r"\b(?:human\w*|animal\w*|mouse|mice|mammal\w*|bird\w*|frog\w*|"
                    r"vertebrate\w*|chordate\w*|insect\w*|Drosophila|fishes?|spermatogenesis|"
                    r"uterus|nephron\w*|blood\s+(?:vessel|flow|plasma)|cardiac|respiratory tract)\b", re.I)
FORMULA_CUES = (
    ("Physics", re.compile(r"\b(?:I|i)\s*=\s*V\s*/\s*R\b|\bV\s*=\s*I\s*R\b"), "Ohm law"),
    ("Physics", re.compile(r"\b(?:V|v)\s*=\s*\d+\s*sin\b.*\b(?:inductor|capacitor|resistor)\b|"
                            r"\b(?:inductor|capacitor|resistor)\b.*\b(?:V|v)\s*=\s*\d+\s*sin\b", re.S),
     "alternating voltage impedance of circuit"),
    ("Physics", re.compile(r"\b(?:[xy]\s*\(\s*[xt]\s*,\s*t\s*\)|wave\s+equation)\b", re.I),
     "transverse wave propagating"),
    ("Chemistry", re.compile(r"\bK\s*[pc]\b.*\bK\s*[pc]\b", re.S), "value of Kp value of Kc"),
    ("Chemistry", re.compile(r"\b(?:Ag\s*\|\s*Ag\+|Zn\s*\|\s*Zn|Cu\s*\|\s*Cu)\b"), "electrochemical cell"),
)


def expanded_taxa():
    aliases = {}
    for line in TERM_FILE.read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        key, words = line.split("|", 1)
        aliases[key] = [word.strip() for word in words.split(";") if word.strip()]
    leaves = load_taxonomy()
    if set(aliases) - {taxon.id for taxon in leaves}:
        raise ValueError("A Phase 2.5 term points to an unknown taxonomy node")
    return [topic.model_copy(update={"keywords": list(dict.fromkeys([*topic.keywords, *aliases.get(topic.id, [])]))})
            for topic in leaves]


def usable_solution(row):
    solution = row.original.worked_solution
    if row.solution_text_reliable and row.answer.solution_consistency == "agrees" and solution and solution.text:
        lines = (line.strip() for line in solution.text.splitlines())
        return "\n".join(line for line in lines if not re.match(
            r"^(?:answer\s*:|option\s+[A-D]\s*[:.)]|hence\s*,?\s+the\s+correct\s+answer)", line, re.I
        ))
    return ""


def features(text):
    terms = list(tokens(text))
    return {word for word in terms if len(word) >= 3 and not word.isdecimal()} | {
        f"{a} {b}" for a, b in zip(terms, terms[1:])
        if not a.isdecimal() and not b.isdecimal()
    }


class Neighbors:
    def __init__(self, rows):
        selected = []
        self.posting = defaultdict(list)
        self.by_id = {}
        df = Counter()
        for row in rows:
            cls = row.classification
            if (row.question_text_reliable and cls.status == "classified" and cls.confidence >= .83
                    and cls.taxon_id and row.original.question_content):
                terms = features(row.original.question_content)
                if len(terms) < 6:
                    continue
                selected.append((row, terms))
                df.update(terms)
        self.weights = {term: math.log1p(len(selected) / count) for term, count in df.items()
                        if 2 <= count <= max(10, len(selected) // 6)}
        for row, terms in selected:
            values = self.vector(terms)
            if not values:
                continue
            self.by_id[row.id] = row
            for term, value in values.items():
                self.posting[(row.original.subject, term)].append((row.id, value))

    def vector(self, terms):
        weighted = {term: self.weights[term] * (1.22 if " " in term else 1)
                    for term in terms if term in self.weights}
        norm = math.sqrt(sum(value * value for value in weighted.values()))
        return {term: value / norm for term, value in weighted.items()} if norm else {}

    def corroborate(self, row, topic, text):
        query = self.vector(features(text))
        if len(query) < 7 or not any(" " in term for term in query):
            return []
        scores = defaultdict(float)
        for term, value in query.items():
            for qid, other in self.posting.get((row.original.subject, term), ()):
                if qid != row.id:
                    scores[qid] += value * other
        support = []
        seen_sessions = set()
        for qid, value in sorted(scores.items(), key=lambda pair: (-pair[1], pair[0]))[:12]:
            other = self.by_id[qid]
            session = (other.original.year, other.original.session)
            if session == (row.original.year, row.original.session) or session in seen_sessions:
                continue
            if value >= .54 and other.classification.chapter != topic.chapter:
                return []
            if value >= .50 and other.classification.chapter == topic.chapter:
                support.append((qid, round(value, 3)))
                seen_sessions.add(session)
        return support if len(support) >= 2 and support[0][1] >= .60 else []


def biology_track(subject, topic, stem, solution):
    if subject != "Biology":
        return subject
    evidence = f"{stem}\n{solution}"
    plant, animal = bool(PLANT.search(evidence)), bool(ANIMAL.search(evidence))
    explicit = "Botany" if plant and not animal else "Zoology" if animal and not plant else "Biology"
    if not topic or plant and animal:
        return explicit
    if topic.unit_id in SHARED_BIOLOGY or topic.id in {"b05-06", "b04-02", "b08-02", "bx1-04", "bx1-05"}:
        return explicit
    if explicit != "Biology" and explicit != topic.subject:
        return "Biology"
    return topic.subject


class ImprovedClassifier:
    def __init__(self, rows):
        topics = expanded_taxa()
        self.topics = {topic.id: topic for topic in topics}
        self.classifier = Classifier(topics)
        self.neighbors = Neighbors(rows)

    def classify(self, row):
        q = row.original
        stem = q.question_content or ""
        if any(f.scope == "question" and f.severity == "blocking" for f in row.findings):
            safe_stem = ""
        else:
            safe_stem = stem
        solution = usable_solution(row)
        cues = [cue for subject, pattern, cue in FORMULA_CUES
                if q.subject == subject and safe_stem and pattern.search(safe_stem)]
        expanded_stem = " ".join([safe_stem, *cues])
        search = q.model_copy(update={"question_content": expanded_stem})
        proposal, ranks = self.classifier.classify(search, row.question_text_reliable, solution)
        top_score, top, terms, _ = ranks[0]
        next_chapter = next((score for score, other, _, _ in ranks if other.chapter != top.chapter), 0)
        margin = top_score - next_chapter
        evidence = list(proposal.evidence)
        support = []
        stem_hits = [term[6:] for term in terms if term.startswith("stem: ")]
        solution_hits = [term[10:] for term in terms if term.startswith("solution: ")]
        choice_hits = [term[8:] for term in terms if term.startswith("option: ")]
        if cues:
            evidence.extend(f"formula-context cue: {cue}" for cue in cues)
        strong_solution = (solution and margin >= 1.12 and top_score >= 2.34
                           and len(set(solution_hits)) >= 2 and any(
                               len(tuple(tokens(hit))) >= 2 for hit in solution_hits
                           ) and (stem_hits or choice_hits or len(set(solution_hits)) >= 3))
        legacy = row.classification
        topic = None
        status = proposal.status
        confidence = proposal.confidence
        reason = "confident_local_assignment"
        if status == "classified" and (stem_hits or strong_solution):
            topic = top
        elif status != "classified" and top_score >= 1.6 and margin >= .72 and (
            stem_hits or strong_solution
        ):
            support = self.neighbors.corroborate(row, top, safe_stem) if safe_stem else []
            if strong_solution or len(support) >= 2:
                topic, status = top, "classified"
                confidence = max(confidence, .76 if margin < 1.6 else .81)
                evidence.extend(f"local historical analog {qid} cosine={score}" for qid, score in support)
                reason = "reliable_solution_corroboration" if strong_solution else "independent_local_analogs"
        if topic and legacy.status == "classified" and legacy.chapter != topic.chapter and margin < 1.02:
            topic, status = None, "review"
            reason = "old_and_new_chapter_disagree"
        if not topic and legacy.status == "classified" and safe_stem and (
            top.chapter == legacy.chapter or top_score < 1.2
        ):
            topic = self.topics.get(legacy.taxon_id)
            status, confidence, evidence = legacy.status, legacy.confidence, legacy.evidence
            reason = "retained_supported_phase2_mapping"
        if not topic:
            status = "review" if (top_score >= .52 and proposal.status != "unclassified") else "unclassified"
            confidence = min(confidence, .71)
            if reason != "old_and_new_chapter_disagree":
                reason = ("no_usable_stem_or_solution" if not safe_stem.strip() and not solution else
                          "no_distinctive_curriculum_terms" if top_score < .52 else
                          "ambiguous_competing_chapters" if margin < .8 else
                          "options_only_or_insufficient_evidence" if not stem_hits and not strong_solution else
                          "insufficient_confidence")
        eligibility = STATUS[topic.baseline] if topic else (
            "requires_review" if not row.question_text_reliable else "syllabus_mapping_uncertain"
        )
        if topic and topic.id == proposal.taxon_id and proposal.syllabus_eligibility == "partially_eligible":
            eligibility = "partially_eligible"
        if topic and reason == "retained_supported_phase2_mapping":
            eligibility = legacy.syllabus_eligibility
        track = biology_track(q.subject, topic, safe_stem, solution)
        if not topic and q.subject == "Biology":
            track = "Biology"
        types = question_types(q)
        return Classification(
            subject=track, class_level=topic.class_level if topic else None,
            unit_id=topic.unit_id if topic else None, chapter=topic.chapter if topic else None,
            topic=topic.topic if topic else None, subtopic=proposal.subtopic if topic and topic.id == proposal.taxon_id else None,
            taxon_id=topic.id if topic else None, question_types=types,
            cognitive_skill=proposal.cognitive_skill, estimated_solving_seconds=proposal.estimated_solving_seconds,
            confidence=round(confidence, 3), status=status, evidence=evidence,
            method=VERSION, ai_review_recommended=status != "classified", syllabus_eligibility=eligibility,
        ), reason, ranks
