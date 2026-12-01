# Data quality and verification

## Source identity and coverage

The inventory reads document text, cover labels and coordinate-anchored section headings. SHA-256 identifies identical files. Publisher cover counts define expected rows for the local corpus and can differ from the printed counts of official test booklets. PracBee groups records by subject and can reorder questions and options. Any official comparison needs an explicit question and option mapping to an official booklet.

The inventory preserves publisher and corrected date and session fields when a primary reference establishes a correction. Paper code and unavailable classifications remain null. External examination notices establish session metadata and archive gaps only. The PDF corpus is the source for question extraction.

## Acceptance and review

| Flag | Evidence |
| --- | --- |
| Extracted | A numbered record and source geometry were captured |
| Structurally validated | Numbering, content or visual fallback, four option anchors and original image structure passed |
| Publisher answer matched | The publisher key agrees with supported explicit claims in the worked solution |
| Official answer verified | Corresponding official key and explicit booklet mapping are required |
| Content review required | Source corruption, missing transcription or evidence, answer conflicts, or other unresolved checks |
| Rejected | A structural check failed and the record is retained with its source evidence |

Structural validation checks representation and traceability. Scientific correctness, completeness of every scientific symbol, and syllabus eligibility require review. The scoring-eligible export requires a structurally valid question, a usable publisher answer with matching evidence, and no unresolved extraction warning. Dropped and unavailable answers stay in the historical bank. This export records eligibility under the publisher checks for historical practice. NEET 2027 mock selection also requires syllabus confirmation.

The source renderer uses PDF font text, vector outlines, raster graphics and tables. Question and solution PNGs preserve vector notation. Formula crops use observed vector outlines and positioned subscript or superscript spans. Detected regions carry a transcription warning. Some outlined regions include prose. An image-only statement and any suspicious source markup require review. The graphical options retain their labels and crops.

Cross-examination matching uses normalized stem text and option text, independent of option ordering. Flags identify exact matches on available text and candidates that also require visual comparison. The original instances remain in the question bank. Translations, paraphrases and items with inadequate machine-readable text require manual comparison.

## Reviewer workflow

1. Open the review queue record and read the full original question and solution assets in page order.
2. Locate the evidence in the source PDF using page numbers and crop bounds.
3. Transcribe notation or replace damaged wording only from a recorded source.
4. Compare accepted choices to any applicable official booklet and published final key using confirmed option mappings.
5. Record the reviewer, source evidence and reason before moving a question into scored use.

## Phase 2 gates and estimates

Archive readiness requires an original, ordered question crop with verified source identity. Practice additionally needs reliable text or an eligible image-first presentation, all choices and a usable key. Image-first eligibility uses a positive crop review, or a complete textual stem with intentionally graphical choices and intact assets. Conflicting solutions remain in the review queue. Mock readiness adds confident current-baseline syllabus mapping, difficulty evidence and the configured answer-evidence policy. Only machine-readable items with usable answers and reliable solution text enter the AI reference pool. Review flags can coexist with archive or practice readiness where the needed content itself is usable.

The provisional baseline covers the 50 NMC 2026 syllabus units. NCERT classes, chapter aliases, subtopics and the Botany and Zoology tracks are editorial mappings. Shared biology may remain in the Biology group when the track is uncertain. Syllabus eligibility is based on the observed concept match. Confidence values describe the strength of local rules and term matches. A cross-syllabus or low-confidence result stays visible for manual review. [NMC syllabus notice](https://neet.nta.nic.in/document/syllabus-for-neet-ug-2026-examination/) · [NCERT textbooks](https://ncert.nic.in/textbook.php)

Difficulty scores use a 0–100 subject rubric with numeric operations, concept integration, reasoning format, distractor similarity, diagrams and historical repeats. Easy is below 40, moderate is 40–65, and hard is 66–100. Solving times and difficulty scores are estimates pending calibration against student performance. Historical and recency-weighted frequencies describe the confidently classified portion of this archive.

The official crosswalk records provenance per question. The current run uses source scans for 2024 T1, 2025 48 and the 2026 re-examination 70. A separately attributed numbered reproduction can supply a text and four-choice match when the scan OCR is ambiguous. Each match carries both booklet and final-key hashes. Two authority-backed disagreements remain in the review queue with the publisher’s original answers and solutions.

## Phase 2.5 publication rules

The Phase 2.5 canonical record carries the Phase 2 bank digest and the unchanged original question. The crop audit checks the original PNG signature, digest, resolution and source geometry. For visual practice it requires an intact stem, A–D anchors with content inside the PNG bounds, matching source page order, and no overlapping adjacent question or detected answer cue. Answer disclosure detection uses the inspected PracBee layout, including the publisher's answer QR shapes and links. An automated pass is a geometry check. Human review remains necessary for a sample of unfamiliar layouts and potential cues outside these detectors.

Complete original crops may support visual practice while transcription remains incomplete. Scored mocks also require a confidently classified currently eligible topic, known difficulty, a qualifying answer, and reliable text or an existing positive manual visual review. AI retrieval requires machine-readable question and solution text with consistent answer provenance. Publisher and official key claims stay visible in the archive. Records with any confirmed disagreement are excluded from all three eligibility pools.

Local classification expands scientific terminology and historical chapter aliases. Stem and formula cues lead the match. Reliable publisher solutions corroborate it. Sparse TF–IDF similarity and repeated support across distinct historical sessions can corroborate narrowly supported chapter candidates. Shared Biology questions may keep the Biology label even with a known chapter. The NMC 2026 syllabus remains the provisional eligibility baseline.

Difficulty is an evidence-based estimate by subject. The audit records numerical complexity, observed solution operations, chapter or concept integration, recall, diagram interpretation, similarity among distractors and the available evidence. Incomplete or conflicting items with insufficient evidence receive unknown difficulty. Solving times and levels await calibration against learner responses.

The feasibility report uses 45 Physics, 45 Chemistry and 90 Biology slots. Mixed profiles allocate integer slots within each subject using largest remainders in easy, moderate and hard order for ties. An exact allocation counts repeat families once across a non-overlapping set. Chapter diagnostics use one item per chapter to expose gaps. The difficulty profiles use the stated subject and difficulty quotas.

The multimodal queue separates authoritative answer verification from visual transcription. Image-token and price estimates are planning estimates. A dollar estimate requires configured positive rates. Approved requests and retries each count against the configured limits. Proposals require human review and leave canonical records intact.
