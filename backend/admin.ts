import { randomUUID } from "node:crypto";
import { z } from "zod";
import { collection, database, transaction } from "./db";
import { fail, missing } from "./http";
import { materialize, allCrops, stableAsset, type Question } from "./questions";
import { sourceDocument, versionDocument } from "./import";
import { canonical, digest, id, official, taxonomyItem } from "./schema";
import type { User } from "./auth";

export const reviewChange=z.discriminatedUnion("action",[
  z.object({action:z.literal("transcription"),revision:z.number().int().positive(),text:z.string().trim().min(1).max(12000),evidence:z.string().trim().min(20).max(2000)}).strict(),
  z.object({action:z.literal("difficulty"),revision:z.number().int().positive(),level:z.enum(["easy","moderate","hard","unknown"]),score:z.number().min(0).max(100).nullable(),confidence:z.number().min(0).max(1),evidence:z.string().trim().min(20).max(2000)}).strict(),
  z.object({action:z.literal("classification"),revision:z.number().int().positive(),taxonId:id.nullable(),
    confidence:z.number().min(0).max(1),evidence:z.string().trim().min(20).max(2000)}).strict(),
  z.object({action:z.literal("verify-answer"),revision:z.number().int().positive(),match:official,
    evidence:z.string().trim().min(20).max(2000)}).strict(),
  z.object({action:z.enum(["approve","reject"]),revision:z.number().int().positive(),
    evidence:z.string().trim().min(20).max(2000)}).strict(),
]);

export async function adminQuestion(qid:string) {
  const row=await collection<Question>(await database(),"questions").findOne({_id:qid});
  if (!row) return missing();
  const db=await database();
  const [history,issues]=await Promise.all([db.collection("questionVersions").find({questionId:qid},{projection:{_id:0,revision:1,createdAt:1,origin:1}}).sort({revision:-1}).limit(100).toArray(),
    db.collection("questionIssues").find({questionId:qid},{projection:{_id:0,detail:1,createdAt:1}}).sort({createdAt:-1}).limit(100).toArray()]);
  return {id:qid,revision:row.revision,review:row.review,record:row.record,history,issues,
    sources:allCrops(row.record).map(crop=>({page:crop.page,bbox:crop.bbox,kind:crop.kind,sha256:crop.sha256,
      url:`/api/admin/questions/${qid}/assets/${stableAsset(crop)._id}`}))};
}
export async function applyReview(user:Pick<User,"_id">,qid:string,change:z.infer<typeof reviewChange>) {
  const db=await database(), questions=collection<Question>(db,"questions");
  return transaction(async session=>{
    const previous=await questions.findOne({_id:qid},{session});
    if (!previous) return missing();
    if(previous.revision!==change.revision) fail(409,"REVISION_CHANGED","Reload the latest question revision.");
    const q=structuredClone(previous.record);
    q.findings.push({code:"manual_"+change.action,scope:change.action==="verify-answer"?"answer":"classification",
      detail:change.evidence,severity:"info"});
    if(change.action==="transcription"){
      q.editorial_transcription={text:change.text,reviewer:user._id,evidence:change.evidence};
      q.readiness.review_required=true;
    } else if(change.action==="difficulty"){
      if((change.level==="unknown")!==(change.score===null))fail(400,"INVALID_DIFFICULTY","Unknown difficulty requires an empty score.");
      q.difficulty={...q.difficulty,level:change.level,score:change.score,confidence:change.confidence,reason:change.evidence};
      if(change.level==="unknown"||change.confidence<0.55)q.readiness.mock_ready=false;
    } else if(change.action==="classification") {
      const topic=change.taxonId ? taxonomyItem.extend({syllabusId:digest}).parse(
        await collection<{_id:string}>(db,"topics").findOne({id:change.taxonId,syllabusId:previous.syllabusId},{session})
        ?? fail(400,"UNKNOWN_TAXON","Taxonomy entry unavailable.")) : null;
      if(topic && topic.source_subject!==q.original.subject) fail(400,"SUBJECT_MISMATCH","Select a topic from the source subject.");
      if (topic && change.confidence<0.72) fail(400,"LOW_CONFIDENCE","Clear the topic or provide sufficient review confidence.");
      const track=topic?.subject;
      Object.assign(q.classification,{taxon_id:topic?.id??null,chapter:topic?.chapter??null,topic:topic?.topic??null,
        class_level:topic?.class_level??null,subtopic:null,confidence:change.confidence,status:topic?"classified":"unclassified",
        subject:track||q.original.subject,
        syllabus_eligibility:topic?.baseline==="included"?"currently_eligible":topic?.baseline==="historical"?
          "historical_syllabus_only":topic?.baseline==="partial"?"partially_eligible":"syllabus_mapping_uncertain"});
      q.classification_reason="manual_review";
      Object.assign(q.classification,{method:"manual_review",evidence:[change.evidence],ai_review_recommended:!topic});
      if (q.classification.syllabus_eligibility!=="currently_eligible" || change.confidence<0.76) q.readiness.mock_ready=false;
      if (!topic) q.readiness.ai_reference_ready=false;
    } else if (change.action==="verify-answer") {
      const match=change.match;
      const o=q.original;
      if ([match.examination,match.year,match.session,match.language].some((v,k)=>v!==[o.examination,o.year,o.session,o.language][k]) ||
        o.paper_code && o.paper_code!==match.paper_code)
        fail(400,"WRONG_BOOKLET","Booklet evidence must match the original examination.")
      const conflictingKey = q.answer.publisher_key && (JSON.stringify([...q.answer.publisher_key.options].sort()) !==
        JSON.stringify([...match.accepted_options].sort()) || (q.answer.publisher_key.status==="dropped")!==match.dropped);
      const explicitClaims=z.array(z.object({status:z.string(),options:z.array(z.string())}))
        .safeParse(q.original.worked_solution?.explicit_answer_claims);
      const conflictingSolution=explicitClaims.success && explicitClaims.data.some(claim=>claim.status==="accepted" &&
        (match.dropped || JSON.stringify([...claim.options].sort())!==JSON.stringify([...match.accepted_options].sort())));
      if (q.answer.official && JSON.stringify(q.answer.official.accepted_options)!==JSON.stringify(match.accepted_options))
        q.answer_quarantined=true;
      if (conflictingSolution) q.answer.solution_consistency="conflicts";
      if (conflictingKey || q.answer.solution_consistency==="conflicts") q.answer_quarantined=true;
      q.answer.official=match;
      q.answer.official_verified=true;
      q.answer.status=match.dropped?"dropped":"official_verified";
      q.answer.effective_options=match.accepted_options;
      if(q.answer_quarantined||match.dropped) {
        q.readiness.practice_ready=false; q.readiness.mock_ready=false; q.readiness.ai_reference_ready=false;
      }
    } else if (change.action==="reject") {
      Object.assign(q.readiness,{rejected:true,review_required:true,archive_ready:false,practice_ready:false,mock_ready:false,ai_reference_ready:false});
    } else if (change.action==="approve") {
      if(q.answer_quarantined||q.readiness.rejected||q.findings.some(item=>item.severity==="blocking"))
        fail(409,"BLOCKING_EVIDENCE","Resolve blocking evidence before approving review.");
      q.readiness.review_required=false;
    }
    const record=canonical.parse(q);
    const current=materialize(record,previous.syllabusId,previous.revision+1,previous.family,previous.importedHash);
    await questions.replaceOne({_id:qid,revision:change.revision},current,{session});
    await collection<ReturnType<typeof versionDocument>>(db,"questionVersions").insertOne(versionDocument(current,"admin"),{session});
    await collection<ReturnType<typeof sourceDocument>>(db,"questionSources").insertOne(sourceDocument(current),{session});
    await collection(db,"auditLogs").insertOne({actorId:user._id,action:change.action,questionId:qid,
      previousRevision:previous.revision,revision:current.revision,createdAt:new Date(),evidence:change.evidence},{session});
    await collection(db,"verificationJobs").insertOne({jobId:randomUUID(),questionId:qid,actorId:user._id,
      action:change.action,status:"completed",createdAt:new Date(),version:current.revision},{session});
    return {id:qid,revision:current.revision,practice:current.practice,mock:current.mock,review:current.review};
  });
}
