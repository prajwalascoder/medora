import math
import re
import unicodedata
from collections import Counter, defaultdict

from .models import Classification, Difficulty

WORDS = re.compile(r"[a-z0-9]+")
NUMBERS = re.compile(r"(?<![A-Za-z])\d+(?:\.\d+)?\s*(?:cm|mm|km|m|s|kg|g|mol|mL|L|Hz|A|V|N|W|Pa|eV|%)\b")
STOP = set("a an and are as at be by can choose correct determine for from has have in is it of on or out the this to under use was were what which who will with would".split())
ALIASES = {
    "aluminum": "aluminium", "color": "colour", "fertilization": "fertilisation",
    "hemoglobin": "haemoglobin", "center": "centre", "fiber": "fibre",
    "polarization": "polarisation", "hybridization": "hybridisation",
}


def normalize(text):
    value = unicodedata.normalize("NFKC", text or "").casefold().replace("’", "'")
    return " ".join(WORDS.findall(value))


def tokens(text):
    for word in normalize(text).split():
        word = ALIASES.get(word, word)
        if len(word) > 4 and word.endswith("s") and not word.endswith(("is", "us", "ss")):
            word = word[:-1]
        if word not in STOP:
            yield word


def vector(text, weights):
    counts = Counter(tokens(text))
    result = {token: (1 + math.log(count)) * weights.get(token, 0) for token, count in counts.items()
              if token in weights}
    norm = math.sqrt(sum(value * value for value in result.values()))
    return {token: value / norm for token, value in result.items()} if norm else {}


def similarity(a, b):
    return sum(value * b.get(token, 0) for token, value in a.items())


class Classifier:
    def __init__(self, topics):
        self.by_subject = defaultdict(list)
        self.terms = {}
        self.profiles = {}
        df = Counter()
        for topic in topics:
            self.by_subject[topic.source_subject].append(topic)
            profile = " ".join([topic.chapter, topic.topic, *topic.subtopics, *topic.keywords])
            df.update(set(tokens(profile)))
        self.weights = {word: math.log1p(len(topics) / count) for word, count in df.items()}
        for topic in topics:
            labels = [topic.chapter, *topic.chapter_aliases, *topic.keywords]
            self.terms[topic.id] = {tuple(tokens(term)): term for term in labels if tuple(tokens(term))}
            self.profiles[topic.id] = vector(" ".join([topic.topic, *labels, *topic.subtopics]), self.weights)
        self.term_frequency = {
            subject: Counter(term for topic in topics for term in self.terms[topic.id])
            for subject, topics in self.by_subject.items()
        }

    def rank(self, question, reliable, safe_solution):
        stem = question.question_content or ""
        choices = " ".join(option.text or "" for option in question.answer_options)
        solution = safe_solution or ""
        stem_terms, choice_terms, solution_terms = (ngrams(text) for text in (stem, choices, solution))
        stem_vec = vector(stem, self.weights)
        options_vec = vector(choices, self.weights)
        solution_vec = vector(solution, self.weights)
        rankings = []
        topics = self.by_subject.get(question.subject, [])
        local_frequency = self.term_frequency.get(question.subject, {})
        for topic in topics:
            evidence = []
            keyword_score = 0.0
            for term, label in self.terms[topic.id].items():
                if term in stem_terms:
                    origin, multiplier = "stem", 1.0
                elif term in choice_terms:
                    origin, multiplier = "option", .42
                elif term in solution_terms:
                    origin, multiplier = "solution", .50 if reliable else .65
                else:
                    continue
                specificity = 1 / math.sqrt(local_frequency[term])
                strength = (min(len(term), 4) * .52 + .62) * multiplier * specificity
                evidence.append((strength, f"{origin}: {label}"))
                keyword_score += strength
            profile = self.profiles[topic.id]
            semantic = .9 * similarity(stem_vec, profile) + .27 * similarity(options_vec, profile)
            semantic += (.30 if reliable else .48) * similarity(solution_vec, profile)
            score = min(5.2, keyword_score) + semantic * 2.2
            rankings.append((score, topic, [term for _, term in sorted(evidence, reverse=True)[:6]], semantic))
        return sorted(rankings, key=lambda row: (-row[0], row[1].id))

    def classify(self, question, reliable, safe_solution):
        structure = question_types(question)
        ranked = self.rank(question, reliable, safe_solution)
        fallback = question.subject or "Biology"
        if not ranked or ranked[0][0] < .52:
            return Classification(
                subject=fallback, question_types=structure, cognitive_skill=cognitive_skill(structure),
                estimated_solving_seconds=75, confidence=0, status="unclassified", evidence=[],
                method="local_dictionary_tfidf", ai_review_recommended=True,
                syllabus_eligibility="requires_review" if not reliable else "syllabus_mapping_uncertain",
            ), ranked
        value, topic, terms, semantic = ranked[0]
        second = next((row for row in ranked[1:] if row[1].chapter != topic.chapter), (0,))
        margin = value - second[0]
        confidence = min(.97, .27 + .10 * min(value, 4.8) + .095 * min(max(0, margin), 2.6))
        local_frequency = self.term_frequency.get(question.subject, {})
        anchors = [tuple(tokens(term[6:])) for term in terms if term.startswith("stem: ")]
        distinctive = [term for term in anchors if local_frequency.get(term) == 1]
        if margin >= 1.05 and (len(distinctive) >= 2 or any(len(term) >= 2 for term in distinctive)):
            confidence = max(confidence, .78 if margin >= 1.85 else .74)
        if not terms:
            confidence = min(.59, confidence)
        if not reliable:
            confidence = min(.80, confidence)
        confidence = round(confidence, 3)
        chapter = topic.chapter if confidence >= .58 else None
        status = "classified" if confidence >= .72 else "review"
        if not chapter:
            status = "unclassified"
        eligibility = {
            "included": "currently_eligible", "historical": "historical_syllabus_only",
            "partial": "partially_eligible",
        }[topic.baseline] if status == "classified" else "syllabus_mapping_uncertain"
        if status == "unclassified" and not reliable:
            eligibility = "requires_review"
        if status == "classified":
            rival = next((row for row in ranked[1:] if row[1].baseline != topic.baseline), None)
            if rival and rival[0] >= 2.5 and rival[0] >= value * .73 and rival[2]:
                eligibility = "partially_eligible"
        keyed = ngrams(question.question_content or "")
        subs = [sub for sub in topic.subtopics if tuple(tokens(sub)) in keyed]
        evidence = [f"publisher subject: {fallback}", *terms, f"taxonomy profile cosine: {semantic:.3f}",
                    f"runner-up margin: {margin:.3f}"]
        if eligibility == "partially_eligible" and topic.baseline != "partial":
            evidence.append(f"cross-syllabus candidate: {rival[1].topic}")
        return Classification(
            subject=topic.subject if chapter else fallback, class_level=topic.class_level if chapter else None,
            unit_id=topic.unit_id if chapter else None, chapter=chapter, topic=topic.topic if chapter else None,
            subtopic=subs[0] if len(subs) == 1 and chapter else None,
            taxon_id=topic.id if chapter else None, question_types=structure,
            cognitive_skill=cognitive_skill(structure), estimated_solving_seconds=75, confidence=confidence,
            status=status, evidence=evidence, method="local_dictionary_tfidf",
            ai_review_recommended=status != "classified", syllabus_eligibility=eligibility,
        ), ranked


def ngrams(text):
    items = list(tokens(text))
    return {tuple(items[index:index + n]) for n in range(1, 8) for index in range(len(items) - n + 1)}


def question_types(question):
    text = normalize(question.question_content)
    types = []
    subtype = {
        "assertion_reason": "assertion_reason", "statement_based": "statement_based",
        "match_the_following": "match_the_following",
    }.get(question.question_type)
    if subtype:
        types.append(subtype)
    if re.search(r"\b(graph|plot|plotted|curve)\b", text) and (
        any(asset.kind in {"graphic", "graphic_option"} and asset.context == "question"
            for asset in question.diagram_assets) or "graph" in text
    ):
        types.append("graph_based")
    elif any(asset.kind in {"graphic", "graphic_option"} and asset.context == "question"
             for asset in question.diagram_assets):
        types.append("diagram_based")
    if re.search(r"\b(experiment|experimental|laboratory|titration|least count|index correction)\b", text):
        types.append("experimental")
    numeric_choices = sum(bool(re.match(r"\s*[-+−]?\d+(?:[.,]\d+)?(?:\s|$)", option.text or ""))
                          for option in question.answer_options)
    if numeric_choices >= 3 or re.search(r"\b(calculate|magnitude of|numerical value|what is the value)\b", text):
        types.append("numerical")
    if not types:
        if re.search(r"\b(name|known as|discovered|according to ncert|belongs to|called)\b", text):
            types.append("direct_recall")
            if question.subject == "Biology":
                types.append("ncert_factual")
        else:
            types.append("conceptual")
    return types


def cognitive_skill(types):
    if "numerical" in types:
        return "apply"
    if any(kind in types for kind in ("multi_concept", "statement_based", "assertion_reason",
                                     "graph_based", "experimental", "match_the_following")):
        return "analyse"
    if "direct_recall" in types:
        return "recall"
    return "understand"


def difficulty(question, classification, ranked, reliable, repeated=False):
    types = classification.question_types
    stem = question.question_content or ""
    numeric = int("numerical" in types)
    integration = int(bool(ranked and ranked[0][0] >= 2.2 and any(
        score >= max(2.4, ranked[0][0] * .68) and topic.unit_id != ranked[0][1].unit_id
        and any(term.startswith("stem") for term in terms)
        for score, topic, terms, _ in ranked[1:4]
    )))
    if integration and "multi_concept" not in types:
        types.append("multi_concept")
        classification.cognitive_skill = cognitive_skill(types)
    analysis = int(any(kind in types for kind in ("statement_based", "assertion_reason", "match_the_following")))
    visual = int("diagram_based" in types) + 2 * int("graph_based" in types)
    magnitudes = min(3, len(set(NUMBERS.findall(stem)))) if numeric else 0
    recall = int("direct_recall" in types)
    quantitative_steps = min(2, len(set(re.findall(
        r"\b(ratio|difference|equivalent|net|resultant|maximum|minimum)\b", normalize(stem)
    )))) if numeric else 0
    choices = [set(tokens(opt.text)) for opt in question.answer_options if opt.text]
    distractors = int(any(len(a & b) >= 2 and len(a & b) / len(a | b) >= .65
                          for index, a in enumerate(choices) for b in choices[index + 1:] if a | b))
    features = {"numerical": numeric, "physical_quantities": magnitudes, "concept_integration": integration,
                "structured_reasoning": analysis, "visual_interpretation": visual,
                "similar_distractors": distractors, "direct_recall": recall, "historical_repeat": int(repeated),
                "quantitative_reasoning_signals": quantitative_steps,
                "experimental": int("experimental" in types)}
    subject = question.subject
    numeric_weight, analysis_weight, recall_discount = {
        "Physics": (19, 13, 10), "Chemistry": (16, 15, 11), "Biology": (9, 22, 14),
    }.get(subject, (14, 16, 10))
    score = max(0, min(100, 31 + numeric_weight * numeric + 7 * magnitudes + 19 * integration
                        + analysis_weight * analysis + 7 * visual + 7 * distractors + 4 * quantitative_steps
                        + 7 * features["experimental"] - recall_discount * recall - 2 * int(repeated)))
    seconds = max(25, min(240, 35 + 15 * numeric + 10 * magnitudes + 25 * integration + 20 * analysis
                          + 10 * visual + 10 * distractors + 10 * features["experimental"] + 5 * quantitative_steps - 10 * recall))
    classification.estimated_solving_seconds = seconds
    confidence = round(min(.85, (.54 if reliable else .33) + classification.confidence * .26), 3)
    return Difficulty(level="easy" if score < 40 else "moderate" if score < 66 else "hard",
                      score=score, confidence=confidence, rubric=f"{subject or 'generic'}-heuristic/1", features=features)
