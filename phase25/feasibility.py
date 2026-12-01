"""Exact allocation under fixed subject/difficulty quotas and one use per repeat family."""
from collections import Counter, defaultdict, deque

from .difficulty import LEVELS

SUBJECT_QUOTAS = {"Physics": 45, "Chemistry": 45, "Biology": 90}
PROFILES = {
    "any_known": None,
    "easy_only": (1, 0, 0),
    "moderate_only": (0, 1, 0),
    "hard_only": (0, 0, 1),
    "easy_focus": (6, 3, 1),
    "balanced_30_50_20": (3, 5, 2),
    "hard_focus": (2, 3, 5),
}


def quotas_for(weights):
    quotas = {}
    if weights is not None and (len(weights) != len(LEVELS) or any(w < 0 for w in weights) or not sum(weights)):
        raise ValueError("Each difficulty profile needs three nonnegative weights")
    for subject, count in SUBJECT_QUOTAS.items():
        if weights is None:
            quotas[(subject, "any_known")] = count
            continue
        total = sum(weights)
        slots = [count * weight // total for weight in weights]
        priority = sorted(range(len(weights)), key=lambda i: (-(count * weights[i] % total), i))
        for index in priority[:count - sum(slots)]:
            slots[index] += 1
        quotas.update({(subject, level): n for level, n in zip(LEVELS, slots) if n})
    return quotas


class Flow:
    def __init__(self, size):
        self.edges = [[] for _ in range(size)]

    def add(self, a, b, capacity):
        forward = [b, capacity, len(self.edges[b])]
        self.edges[a].append(forward)
        self.edges[b].append([a, 0, len(self.edges[a]) - 1])
        return forward

    def maximum(self, start, end):
        total = 0
        while True:
            levels = [-1] * len(self.edges)
            levels[start] = 0
            queue = deque([start])
            while queue:
                node = queue.popleft()
                for target, capacity, _ in self.edges[node]:
                    if capacity and levels[target] < 0:
                        levels[target] = levels[node] + 1
                        queue.append(target)
            if levels[end] < 0:
                return total
            position = [0] * len(self.edges)

            def send(node, demand):
                if node == end:
                    return demand
                while position[node] < len(self.edges[node]):
                    edge = self.edges[node][position[node]]
                    target, capacity, reverse = edge
                    if capacity and levels[target] == levels[node] + 1:
                        sent = send(target, min(demand, capacity))
                        if sent:
                            edge[1] -= sent
                            self.edges[target][reverse][1] += sent
                            return sent
                    position[node] += 1
                return 0

            while True:
                sent = send(start, 10_000)
                if not sent:
                    break
                total += sent


def component_rows(rows):
    parents = {}

    def root(value):
        node = value
        while node in parents:
            node = parents[node]
        while value in parents and parents[value] != node:
            nxt = parents[value]
            parents[value] = node
            value = nxt
        return node

    for row in rows:
        for cluster in row["duplicate_cluster_ids"]:
            group, linked = root(row["id"]), root(cluster)
            if group != linked:
                parents[group] = linked
    groups = defaultdict(list)
    for row in rows:
        groups[root(row["id"])].append(row)
    return groups


def allocate(groups, quotas, papers):
    buckets = list(quotas)
    bucket_index = {bucket: len(groups) + offset + 1 for offset, bucket in enumerate(buckets)}
    sink = len(groups) + len(buckets) + 1
    graph = Flow(sink + 1)
    edges = []
    wants_any = all(level == "any_known" for _, level in buckets)
    for index, candidates in enumerate(groups.values(), 1):
        edges_by_bucket = {}
        for row in sorted(candidates, key=lambda item: item["id"]):
            bucket = (row["subject"], "any_known" if wants_any else row["difficulty"])
            if bucket in quotas:
                edges_by_bucket.setdefault(bucket, row)
        if edges_by_bucket:
            graph.add(0, index, 1)
        for bucket, row in edges_by_bucket.items():
            edge = graph.add(index, bucket_index[bucket], 1)
            edges.append((bucket, row, edge))
    for bucket, target in quotas.items():
        graph.add(bucket_index[bucket], sink, target * papers)
    total = graph.maximum(0, sink)
    allocated = defaultdict(list)
    for bucket, row, edge in edges:
        if edge[1] == 0:
            allocated[bucket].append(row)
    return total, allocated


def solve(groups, quotas):
    size = sum(quotas.values())
    low, high = 0, len(groups) // size
    while low < high:
        attempt = (low + high + 1) // 2
        result, _ = allocate(groups, quotas, attempt)
        if result == attempt * size:
            low = attempt
        else:
            high = attempt - 1
    total, partial = allocate(groups, quotas, 1)
    witnesses = []
    if low:
        _, allocation = allocate(groups, quotas, low)
        for index in range(low):
            ids = [row["id"] for bucket, quota in quotas.items()
                   for row in allocation[bucket][index * quota:(index + 1) * quota]]
            if len(ids) != size or len(set(ids)) != size:
                raise ValueError("Invalid matching witness")
            witnesses.append(ids)
        selected = [qid for paper in witnesses for qid in paper]
        if len(set(selected)) != len(selected):
            raise ValueError("A matching reused an appearance across papers")
        family = {row["id"]: key for key, members in groups.items() for row in members}
        if len({family[qid] for qid in selected}) != len(selected):
            raise ValueError("A matching reused a repeat family")
    return {
        "max_disjoint_papers": low, "max_assignable_for_one": total,
        "bucket_shortages_for_one_maximum_assignment": [
            {"subject": subject, "difficulty": level, "target": quota,
             "assigned": len(partial[(subject, level)]),
             "shortage": quota - len(partial[(subject, level)])}
            for (subject, level), quota in quotas.items()
        ],
        "witness_papers_question_ids": witnesses,
    }


def analyze(rows, taxa, profiles=PROFILES):
    specs = {}
    all_groups = component_rows(rows)
    expected_chapters = {(taxon.source_subject, taxon.class_level, taxon.chapter)
                         for taxon in taxa if taxon.baseline == "included"}
    for policy, predicate in (
        ("verified_publisher_or_official", lambda row: row["mock_ready"]),
        ("official_only", lambda row: row["mock_ready"] and row["official"]),
    ):
        groups = {group: eligible for group, members in all_groups.items()
                  if (eligible := [row for row in members if predicate(row)])}
        chapters = defaultdict(Counter)
        for key, members in groups.items():
            for cell in {(row["subject"], row["class"], row["chapter"], row["difficulty"]) for row in members}:
                subject, grade, chapter, level = cell
                chapters[(subject, grade, chapter)][level] += 1
        chapter_rows = [
            {"subject": subject, "class": grade, "chapter": chapter,
             "distinct_repeat_families_by_difficulty": {level: chapters[(subject, grade, chapter)][level] for level in LEVELS},
             "one_item_shortage_by_difficulty": {level: int(not chapters[(subject, grade, chapter)][level])
                                                 for level in LEVELS},
             "one_item_coverage_shortage": int(not any(chapters[(subject, grade, chapter)].values()))}
            for subject, grade, chapter in sorted(expected_chapters)
        ]
        eligibility = defaultdict(Counter)
        verification = defaultdict(Counter)
        before = defaultdict(Counter)
        for row in rows:
            bucket = row["subject"], row["difficulty"]
            grouped = eligibility[bucket]
            grouped[row["eligibility"]] += 1
            verification[bucket][row["verification_status"]] += 1
            stage = before[bucket]
            stage["all_appearances"] += 1
            stage["current_syllabus"] += row["eligibility"] == "currently_eligible"
            stage["qualifying_answer"] += row["verified"] and (policy != "official_only" or row["official"])
            stage["current_syllabus_and_qualifying_answer"] += (
                row["eligibility"] == "currently_eligible" and row["verified"]
                and (policy != "official_only" or row["official"])
            )
            stage["mock_ready"] += predicate(row)
            stage["quarantined"] += row["quarantined"]
        specs[policy] = {
            "eligible_appearances": sum(len(items) for items in groups.values()),
            "distinct_repeat_families": len(groups),
            "chapter_coverage_diagnostics": chapter_rows,
            "chapter_diagnostic_basis": "One item per included chapter is a coverage diagnostic; fixed exam profiles impose subject and difficulty quotas.",
            "eligibility_and_verification_supply": [
                {"subject": subject, "difficulty": level, **before[(subject, level)],
                 "syllabus_status_counts": dict(count), "answer_status_counts": dict(verification[(subject, level)])}
                for (subject, level), count in sorted(eligibility.items())
            ],
            "profiles": {name: solve(groups, quotas_for(weights)) for name, weights in profiles.items()},
        }
    return {
        "questions_per_paper": 180,
        "subject_quotas": SUBJECT_QUOTAS,
        "scope": "One repeat family may be selected across the whole disjoint set for a profile. Each profile is evaluated independently.",
        "official_pattern_reference": "https://neet.nta.nic.in/document/information-bulletin-english/",
        "difficulty_profiles": {name: dict(zip(LEVELS, weights)) if weights else "any_known"
                                for name, weights in profiles.items()},
        "policies": specs,
    }
