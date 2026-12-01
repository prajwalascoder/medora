import type { ClientSession, Filter } from "mongodb";
import { z } from "zod";
import { database, hash } from "./db";
import { choice, difficulty, id, subject, verification, type Canonical, type Crop } from "./schema";

export type Asset = { _id: string; key: string; sha256: string };
type AssetRef = { id: string; page: number; bbox: number[]; kind: Crop["kind"]; sha256: string; dpi: number };
export type Question = ReturnType<typeof materialize>;
export type Mode = "archive" | "practice" | "mock" | "ai" | "review";

export function eligibility(q: Canonical) {
  const r = q.readiness;
  const archive = r.archive_ready && !r.rejected;
  const key = q.answer.effective_options.length > 0 && !q.answer_quarantined &&
    q.answer.solution_consistency !== "conflicts" &&
    ["official_verified", "publisher_verified", "independently_calculated"].includes(q.answer.status);
  const four = q.original.answer_options.map(o => o.label).join("") === "ABCD";
  const visual = q.visual_practice_ready && q.image_audit?.status === "passed" &&
    !q.image_audit.unsafe_answer_content && q.image_audit.option_labels.join("") === "ABCD";
  const practice = Boolean(archive && r.practice_ready && key && four && (q.question_text_reliable || visual));
  return {archive, practice, mock: Boolean(practice && r.mock_ready &&
      q.difficulty.level !== "unknown" && q.difficulty.confidence >= 0.55 &&
      q.classification.status === "classified" && q.classification.confidence >= 0.76 &&
      q.classification.syllabus_eligibility === "currently_eligible" && (q.question_text_reliable || visual && q.manual_visual_review)),
    ai: Boolean(practice && r.ai_reference_ready && q.question_text_reliable && q.solution_text_reliable &&
      q.classification.status === "classified" && q.answer.solution_consistency === "agrees"),
    review: r.review_required || r.rejected || q.answer_quarantined};
}

export const chapterKey = (version: string, subject: string, name: string, grade: number | null) =>
  hash(JSON.stringify([version, subject, name, grade]));
export const stableAsset = (crop: Crop): Asset => ({_id: hash(crop.path), key: crop.path.slice("data/assets/".length), sha256: crop.sha256});
function ref(crop: Crop): AssetRef {
  return {id: stableAsset(crop)._id, page: crop.page, bbox: crop.bbox, kind: crop.kind, sha256: crop.sha256, dpi: crop.dpi};
}
export function allCrops(q: Canonical) {
  const o = q.original;
  return [...o.original_question_image_assets, ...o.diagram_assets, ...o.mathematical_expressions,
    ...o.answer_options.flatMap(option => option.assets), ...(o.worked_solution?.original_assets || [])];
}

export function materialize(q: Canonical, syllabusId: string, revision: number, family: string, importedHash: string) {
  const o = q.original, c = q.classification;
  const safeCrops = Boolean(q.image_audit?.status === "passed" && !q.image_audit.unsafe_answer_content);
  const usableGraphic = (crop: Crop) => crop.context === "question" && crop.kind !== "solution" &&
    (safeCrops || q.question_text_reliable && crop.kind !== "question" && q.image_audit === null);
  const figures = [...o.diagram_assets, ...o.mathematical_expressions].filter(usableGraphic).map(ref);
  const segments = safeCrops ? o.original_question_image_assets.map(ref) : [];
  const options = o.answer_options.map(option => ({
    label: option.label, accessibleLabel: `Option ${option.label}`,
    text: q.question_text_reliable || (safeCrops && option.text_complete) ? option.text : null,
    images: option.assets.filter(usableGraphic).map(ref),
  }));
  const rendering = q.question_text_reliable ? (figures.length || options.some(option => option.images.length) ?
    "hybrid" as const : "text" as const) : segments.length ? "image-first" as const : "unavailable" as const;
  const display = {id: q.id, paperId: o.source_pdf_sha256, number:o.question_number, year:o.year, session:o.session,
    examination:o.examination, subject:o.subject, chapter:c.chapter, topic:c.topic, difficulty:q.difficulty.level,
    render:{mode:rendering, text:q.question_text_reliable ? o.question_content : null, segments, figures, options,
      latex: (Array.isArray(o.latex) ? o.latex : []).filter((v): v is string => typeof v === "string"),
      zoom: segments.length > 0},
    source: {pages:o.source_page_numbers, boxes:o.source_bounding_boxes.map(box => ({page:box.page,bbox:box.bbox})), filename:o.source_pdf.split("/").at(-1)},
  };
  const promptAssets = [...new Set([...segments, ...figures, ...options.flatMap(option => option.images)].map(item => item.id))];
  const solutionAssets = [...new Map(allCrops(q).filter(item => item.context === "solution" || item.kind === "solution")
    .map(item => [stableAsset(item)._id, ref(item)])).values()];
  const explanation = {acceptedOptions:q.answer.effective_options, verification:q.answer.status,
    text: q.solution_text_reliable ? o.worked_solution?.text || null : null, images:solutionAssets};
  return {_id:q.id, revision, family, importedHash, syllabusId, record:q, display, explanation, promptAssets,
    solutionAssets:solutionAssets.map(item => item.id), ...eligibility(q), paperId:o.source_pdf_sha256, number:o.question_number,
    year:o.year, session:o.session, examination:o.examination, subject:o.subject, difficulty:q.difficulty.level, verification:q.answer.status,
    chapterId:c.chapter ? chapterKey(syllabusId, o.subject, c.chapter, c.class_level) : null, topicId:c.taxon_id,
    search: [o.question_content, c.chapter, c.topic].filter(Boolean).join(" ")};
}

export function repeatFamilies(rows: Pick<Canonical, "id" | "duplicate_cluster_ids">[]) {
  const parents = new Map<string, string>();
  function root(key: string): string {
    const parent = parents.get(key);
    if (!parent) return key;
    const canonical = root(parent);
    parents.set(key, canonical);
    return canonical;
  }
  for (const item of rows) for (const cluster of item.duplicate_cluster_ids) {
    const a = root(item.id), b = root(`cluster:${cluster}`);
    if (a !== b) parents.set(a < b ? b : a, a < b ? a : b);
  }
  return new Map(rows.map(item => [item.id, root(item.id)]));
}

export const criteria = z.object({
  subject: subject.optional(), chapterId: id.optional(), topicId: id.optional(), difficulty: difficulty.optional(),
  verification: verification.optional(), year: z.coerce.number().int().min(1950).max(2100).optional(),
  session: id.optional(), examination: z.enum(["NEET","AIPMT"]).optional(), paperId: id.optional(),
}).strict();
export const browseSchema = criteria.extend({
  qid:id.optional(),track:z.enum(["Botany","Zoology"]).optional(),grade:z.coerce.number().int().min(11).max(12).optional(),
  questionType:id.optional(),unclassified:z.literal("yes").optional(),sort:z.enum(["recent","oldest","number"]).optional(),
  fromYear:z.coerce.number().int().min(1950).max(2100).optional(),toYear:z.coerce.number().int().min(1950).max(2100).optional(),
  activity:z.enum(["bookmarked","incorrect","unattempted","attempted"]).optional(),
  q: z.string().trim().min(1).max(100).optional(), page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export function questionFilter(mode: Mode, spec: z.infer<typeof browseSchema>): Filter<Question> {
  const {q,qid,track,grade,questionType,unclassified,fromYear,toYear,sort:_sort,activity:_activity,page:_page,limit:_limit,...fields}=spec;
  // Search literal words so request input cannot alter Mongo text search semantics.
  const search = q?.match(/[\p{L}\p{N}]+/gu)?.join(" ");
  return { [mode]: true, ...fields,...(qid?{_id:qid}:{}),...(track?{"record.classification.subject":track}:{}),
    ...(grade?{"record.classification.class_level":grade}:{}),...(questionType?{"record.original.question_type":questionType}:{}),
    ...(unclassified?{chapterId:null}:{}),...(fromYear||toYear?{year:{...(fromYear?{$gte:fromYear}:{}),...(toYear?{$lte:toYear}:{})}}:{}), ...(search ? {$text:{$search:search}} : q ? {_id: "no-search-terms"} : {}) };
}

export async function studentFilter(mode: Mode,spec:z.infer<typeof browseSchema>,userId:string,session?:ClientSession) {
  const filter=questionFilter(mode,spec);
  if (!spec.activity) return filter;
  const db=await database();
  const source=spec.activity==="bookmarked"?"bookmarks":spec.activity==="incorrect"?"mistakeNotebook":"questionResponses";
  const ids=await db.collection(source).distinct("questionId",{userId,...(source==="mistakeNotebook"?{resolved:false}:source==="questionResponses"?{choice:{$ne:null}}:{})},{session});
  return {$and:[filter,{_id:spec.activity==="unattempted"?{$nin:ids}:{$in:ids}}]};
}

export type Snapshot = Pick<Question, "_id" | "revision" | "family" | "chapterId" | "promptAssets" | "solutionAssets" | "display" | "explanation"> & {
  unscored?: true;
};
export function snapshot(q: Question): Snapshot {
  const {_id, revision, family, chapterId, promptAssets, solutionAssets, display, explanation} = q;
  return {_id, revision, family, chapterId, promptAssets, solutionAssets, display, explanation};
}
export function publicQuestion(q: Pick<Question, "display" | "_id">, scope?: string) {
  const d = q.display;
  const prefix = scope || `/api/questions/${q._id}/assets`;
  const attach = (item: AssetRef) => ({...item, url:`${prefix}/${item.id}`});
  return {...d, render:{...d.render, segments:d.render.segments.map(attach), figures:d.render.figures.map(attach),
    options:d.render.options.map(o => ({...o, images:o.images.map(attach)}))}};
}
export function publicExplanation(q: Snapshot, prefix: string) {
  return {...q.explanation, images:q.explanation.images.map(item => ({...item,url:`${prefix}/${item.id}`}))};
}
export const selectedChoice = z.object({choice:choice.nullable()}).strict();
