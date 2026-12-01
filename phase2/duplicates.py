import hashlib
import re
from collections import defaultdict
from difflib import SequenceMatcher
from itertools import combinations

from .official import normalized_choice, normalized_stem


def jaccard(left, right):
    both = left | right
    return len(left & right) / len(both) if both else 0


def detect(questions, text_reliability):
    eligible = {}
    exact = defaultdict(list)
    shingles = defaultdict(list)
    template = defaultdict(list)
    numeric_stems = {}
    numeric_shingles = defaultdict(list)
    relations = []
    for q in questions:
        text = normalized_stem(q.question_content or "")
        choices = tuple(sorted(normalized_choice(option.text) for option in q.answer_options))
        if len(text) < 32 or len(choices) != 4 or len(set(choices) - {""}) < 2:
            continue
        subject = q.subject
        words = text.split()
        eligible[q.id] = (q, text, choices, set(words))
        exact[(subject, text, choices)].append(q.id)
        for offset in range(len(words) - 3):
            shingles[(subject, tuple(words[offset:offset + 4]))].append(q.id)
        raw_text = q.question_content or ""
        numeric_choices = sum(bool(re.match(r"[-+−]?\d", value)) for value in choices)
        numbers = tuple(re.findall(r"(?<![\w.])\d+(?:\.\d+)?(?![\w.])", raw_text))
        if subject in {"Physics", "Chemistry"} and len(words) >= 10 and numeric_choices >= 3 and numbers:
            masked = normalized_stem(re.sub(r"(?<![\w.])\d+(?:\.\d+)?(?![\w.])", "numbervalue", raw_text))
            numeric_stems[q.id] = (masked, numbers)
            template[(subject, masked)].append(q.id)
            masked_words = masked.split()
            for offset in range(len(masked_words) - 4):
                gram = tuple(masked_words[offset:offset + 5])
                if "numbervalue" in gram:
                    numeric_shingles[(subject, gram)].append(q.id)
    for group in exact.values():
        for a, b in combinations(sorted(group), 2):
            known = text_reliability[a] and text_reliability[b]
            same_order = [normalized_choice(opt.text) for opt in eligible[a][0].answer_options] == [
                normalized_choice(opt.text) for opt in eligible[b][0].answer_options
            ]
            kind = ("exact" if same_order else "reordered_options") if known else "requires_visual_review"
            relations.append((a, b, kind, 1.0))
    self_pairs = {(a, b) for a, b, _, _ in relations}
    candidates = defaultdict(int)
    for group in shingles.values():
        ids = sorted(set(group))
        if 2 <= len(ids) <= 35:
            for pair in combinations(ids, 2):
                candidates[pair] += 1
    for (id_a, id_b), share in candidates.items():
        if share < 2 or (id_a, id_b) in self_pairs:
            continue
        a, left, opt_a, terms_a = eligible[id_a]
        b, right, opt_b, terms_b = eligible[id_b]
        if a.source_pdf_sha256 == b.source_pdf_sha256 and a.question_number == b.question_number:
            continue
        if jaccard(terms_a, terms_b) < .65 or min(len(left), len(right)) / max(len(left), len(right)) < .77:
            continue
        options = jaccard(set(opt_a), set(opt_b))
        if options < .55:
            continue
        score = SequenceMatcher(None, left, right, autojunk=False).ratio()
        if score >= .86:
            kind = "near_duplicate" if text_reliability[id_a] and text_reliability[id_b] else "requires_visual_review"
            relations.append((id_a, id_b, kind, round(score, 3)))
    self_pairs = {(a, b) for a, b, _, _ in relations}
    for group in template.values():
        if len(group) > 20:
            continue
        for a, b in combinations(sorted(group), 2):
            if (a, b) not in self_pairs and numeric_stems[a][1] != numeric_stems[b][1]:
                relations.append((a, b, "numerical_variant", 1.0))
                self_pairs.add((a, b))
    candidate_numbers = set()
    for group in numeric_shingles.values():
        ids = sorted(set(group))
        if 2 <= len(ids) <= 18:
            candidate_numbers.update(combinations(ids, 2))
    for a, b in sorted(candidate_numbers - self_pairs):
        left, values_a = numeric_stems[a]
        right, values_b = numeric_stems[b]
        if values_a == values_b or min(len(left), len(right)) < 85 or (
            jaccard(set(left.split()), set(right.split())) < .77
        ):
            continue
        score = SequenceMatcher(None, left, right, autojunk=False).ratio()
        if score >= .91:
            relations.append((a, b, "numerical_variant", round(score, 3)))
    return clusters(relations, eligible)


def clusters(relations, eligible):
    parents = {}

    def find(key):
        while parents.get(key, key) != key:
            key = parents[key]
        return key

    for left, right, _, _ in relations:
        a, b = find(left), find(right)
        if a != b:
            parents[max(a, b)] = min(a, b)
    grouped = defaultdict(list)
    for relation in relations:
        grouped[find(relation[0])].append(relation)
    result = []
    membership = defaultdict(list)
    for edges in grouped.values():
        members = sorted({key for edge in edges for key in edge[:2]})
        cluster_id = "dup-" + hashlib.sha256("|".join(members).encode()).hexdigest()[:16]
        reference = min(members, key=lambda key: (eligible[key][0].year or 0, key))
        result.append({
            "id": cluster_id, "canonical_representative_id": reference, "historical_ids": members,
            "types": sorted({edge[2] for edge in edges}),
            "appearances": [
                {"id": key, "year": eligible[key][0].year, "session": eligible[key][0].session,
                 "source_pdf": eligible[key][0].source_pdf, "number": eligible[key][0].question_number}
                for key in members
            ],
            "relationships": [{"a": a, "b": b, "kind": kind, "similarity": score}
                              for a, b, kind, score in sorted(edges)],
        })
        for key in members:
            membership[key].append(cluster_id)
    return sorted(result, key=lambda row: row["id"]), membership


def select_mock(questions, count, predicate=lambda item: True):
    if count < 0:
        raise ValueError("Question count must be nonnegative")
    selected = []
    used_clusters, used_ids = set(), set()
    for item in questions:
        if len(selected) == count:
            break
        clusters = set(item.duplicate_cluster_ids)
        if (item.readiness.mock_ready and item.id not in used_ids and not clusters & used_clusters
                and predicate(item)):
            selected.append(item)
            used_clusters.update(clusters)
            used_ids.add(item.id)
    if len(selected) != count:
        raise ValueError(f"Requested {count} questions but only {len(selected)} distinct eligible items were found")
    return selected
