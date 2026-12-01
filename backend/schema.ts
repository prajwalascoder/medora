import { z } from "zod";

export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const choice = z.enum(["A", "B", "C", "D"]);
export const subject = z.enum(["Physics", "Chemistry", "Biology"]);
export type Subject = z.infer<typeof subject>;
export const difficulty = z.enum(["easy", "moderate", "hard", "unknown"]);
export const verification = z.enum([
  "official_verified", "publisher_verified", "independently_calculated", "publisher_only", "disputed", "dropped", "unknown",
]);
const confidence = z.number().min(0).max(1);
const nullableText = z.string().nullable();
export const ready = z.object({
  archive_ready: z.boolean(), practice_ready: z.boolean(), mock_ready: z.boolean(),
  ai_reference_ready: z.boolean(), review_required: z.boolean(), rejected: z.boolean(),
});
const box = z.looseObject({ page: z.number().int().positive(), bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]) })
  .refine(({ bbox }) => bbox[0] >= 0 && bbox[1] >= 0 && bbox[0] < bbox[2] && bbox[1] < bbox[3]);
export const asset = box.safeExtend({
  path: z.string().regex(/^data\/assets\/(?:questions|diagrams|solutions)\/[a-zA-Z0-9_./-]+\.png$/).refine(path =>
    path.split("/").every(part => part !== ".." && part !== "." && part !== "")),
  sha256: digest, kind: z.enum(["question", "solution", "equation", "graphic", "table", "graphic_option"]),
  context: z.enum(["question", "solution"]), dpi: z.number().int().positive(), option: choice.nullable(),
});
const sourcePath = z.string().min(1).refine(path =>
  !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes(".."));
const accepted = z.array(choice).max(4).refine(options => new Set(options).size === options.length);
const answerEvidence = z.looseObject({options: accepted, status: z.string(), source_pdf: sourcePath, source: box});
const authorityUrl = z.url().refine(raw=>{
  const url=new URL(raw);
  return url.protocol==="https:" && !url.username && !url.password &&
    ["www.nta.ac.in","nta.ac.in","neet.nta.nic.in","exams.nta.ac.in"].includes(url.hostname);
});
export const official = z.looseObject({
  examination: z.enum(["NEET", "AIPMT"]), year: z.number().int(), session: id, paper_code: id, language: z.string().min(1),
  question_number: z.number().int().positive(), booklet_page: z.number().int().positive(), key_page: z.number().int().positive(),
  booklet_reference: authorityUrl, key_reference: authorityUrl, booklet_sha256: digest, key_sha256: digest,
  authority_booklet: z.literal(true), method: z.literal("unique_text_and_option_match"),
  option_map: z.record(z.string(), choice).refine(map => Object.keys(map).sort().join("") === "1234" && new Set(Object.values(map)).size === 4),
  accepted_options: accepted, dropped: z.boolean(),
}).refine(match => match.dropped ? !match.accepted_options.length : Boolean(match.accepted_options.length));
const existingOfficial = z.looseObject({accepted_options: accepted, dropped: z.boolean()});
export const classification = z.looseObject({
  subject: z.enum(["Physics", "Chemistry", "Biology", "Botany", "Zoology"]), class_level: z.number().int().nullable(),
  taxon_id: id.nullable(), chapter: nullableText, topic: nullableText, subtopic: nullableText,
  confidence, status: z.enum(["classified", "review", "unclassified"]),
  syllabus_eligibility: z.enum(["currently_eligible", "historical_syllabus_only", "partially_eligible", "syllabus_mapping_uncertain", "requires_review"]),
});
export const canonical = z.looseObject({
  id, schema_version: z.literal("neet-question/2.5.0"), phase2_bank_sha256: digest,
  presentation: z.enum(["text", "image_first", "incomplete"]), readiness: ready, answer_quarantined: z.boolean(),
  question_text_reliable: z.boolean(), solution_text_reliable: z.boolean(), visual_practice_ready: z.boolean(), manual_visual_review: z.boolean(),
  duplicate_cluster_ids: z.array(id), findings: z.array(z.looseObject({code: z.string(), detail: z.string(), scope: z.string(), severity: z.string()})),
  image_audit: z.looseObject({status: z.string(), unsafe_answer_content: z.boolean(), option_labels: z.array(choice)}).nullable(),
  classification, difficulty: z.looseObject({level: difficulty, score: z.number().nullable(), confidence, reason: z.string()}),
  answer: z.looseObject({
    status: verification, effective_options: accepted, publisher_key: answerEvidence.nullable(), official: existingOfficial.nullable(),
    independent: z.unknown(), publisher_verified: z.boolean(), official_verified: z.boolean(),
    solution_consistency: z.enum(["conflicts", "agrees", "unconfirmed"]),
  }),
  original: z.looseObject({
    id, examination: z.enum(["NEET", "AIPMT"]), year: z.number().int(), session: id,
    paper_code: nullableText, language: nullableText, question_number: z.number().int().positive(), subject,
    question_content: nullableText, question_text_complete: z.boolean(), source_pdf: sourcePath,
    source_pdf_sha256: digest, content_hash: digest, source_page_numbers: z.array(z.number().int().positive()),
    source_bounding_boxes: z.array(box), original_question_image_assets: z.array(asset),
    diagram_assets: z.array(asset), mathematical_expressions: z.array(asset),
    answer_options: z.array(z.looseObject({ label: choice, source_label: nullableText, text: nullableText,
      text_complete: z.boolean(), assets: z.array(asset) })),
    worked_solution: z.looseObject({text: nullableText, text_complete: z.boolean(), original_assets: z.array(asset)}).nullable(),
    correct_options: accepted, answer_key_source: answerEvidence.nullable(), extraction_warnings: z.array(z.unknown()),
  }),
}).superRefine((q, ctx) => {
  const issue = (message: string) => ctx.addIssue({code: "custom", message});
  if (q.id !== q.original.id) issue("Historical identity mismatch");
  if (q.difficulty.level === "unknown" !== (q.difficulty.score === null)) issue("Difficulty score mismatch");
  if (q.answer.official_verified !== Boolean(q.answer.official)) issue("Official evidence mismatch");
  if (q.readiness.practice_ready && (q.original.answer_options.map(o => o.label).join("") !== "ABCD" ||
    !q.answer.effective_options.length)) issue("Practice choices or key incomplete");
});

export type Canonical = z.infer<typeof canonical>;
export type Crop = z.infer<typeof asset>;
export type Choice = z.infer<typeof choice>;
export const taxonomyItem = z.looseObject({id, source_subject: subject, subject: z.string(),
  class_level: z.number().int(), chapter: z.string(), topic: z.string(), baseline: z.string()});
export const taxonomy = z.looseObject({version: z.string().min(1), topics: z.array(taxonomyItem)});
export const inventory = z.array(z.looseObject({filename: z.string(), path: sourcePath, sha256: digest,
  examination: z.string(), year: z.number().int(), session: id, observed_question_count: z.number().int()}));
