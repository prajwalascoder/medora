import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongodb";
import { collection, database, transaction } from "./db";
import { lockStudent, type User } from "./auth";
import { fail, missing } from "./http";
import { publicExplanation, publicQuestion, studentFilter, snapshot, type Question, type Snapshot, browseSchema } from "./questions";
import { defaultScoring, historicalQuestions, score, type Paper } from "./papers";
import type { Choice, Subject } from "./schema";
import { z } from "zod";
import { practiceModes, practiceQuestionLimit, type PracticeMode } from "../shared/practice";

export type Attempt={_id:string;userId:string;paperId:string;status:"active"|"submitted"|"discarded";startedAt:Date;deadline:Date;
  submittedAt?:Date;discardedAt?:Date;result?:ReturnType<typeof score>};
export const practiceAvailabilitySpec=browseSchema.extend({
  limit:z.coerce.number().int().min(1).max(practiceQuestionLimit).default(practiceQuestionLimit),
  mode:z.enum(practiceModes).optional(),
});
export const practiceSpec=practiceAvailabilitySpec.extend({durationMinutes:z.number().int().min(1).max(300).optional()});
export const practiceHistorySpec=z.object({page:z.coerce.number().int().min(1).max(1000).default(1)}).strict();
type Practice={deadline?:Date;_id:string;userId:string;createdAt:Date;closedAt?:Date;mode?:PracticeMode;questions:Snapshot[];
  navigation?:{id:string;subject:Subject}[];chunkSize?:number};
type PracticeChunk={_id:string;questions:Snapshot[]};
type ResponseRow={_id:string;userId:string;attemptId:string;kind:"practice"|"exam";questionId:string;
  choice:Choice|null;updatedAt:Date;correct?:boolean|null;subject?:string;chapterId?:string|null;chapter?:string|null};
const rowId=(attempt:string,question:string)=>`${attempt}:${question}`;
const responses=(db:Awaited<ReturnType<typeof database>>)=>collection<ResponseRow>(db,"questionResponses");
const attempts=(db:Awaited<ReturnType<typeof database>>)=>collection<Attempt>(db,"examinationAttempts");
const practice=(db:Awaited<ReturnType<typeof database>>)=>collection<Practice>(db,"studySessions");
const practiceChunks=(db:Awaited<ReturnType<typeof database>>)=>collection<PracticeChunk>(db,"studySessionChunks");
const papers=(db:Awaited<ReturnType<typeof database>>)=>collection<Paper>(db,"generatedPapers");

async function activeExam(user:User,session?:ClientSession) {
  return attempts(await database()).findOne({userId:user._id,status:"active"},{session,projection:{_id:1,deadline:1}});
}
export async function answersUnlocked(user:User,session?:ClientSession) {
  const exam=await activeExam(user,session);
  if (exam) fail(423,"EXAM_ACTIVE","Submit or discard the active examination to unlock answers.",{examId:exam._id});
}
export function withUnlockedAnswers<T>(user:User,work:(session:ClientSession)=>Promise<T>) {
  return transaction(async session=>{
    await lockStudent(user,session);
    await answersUnlocked(user,session);
    return work(session);
  });
}
async function practiceFilter(user:User,{mode,...scope}:z.infer<typeof practiceAvailabilitySpec>,session?:ClientSession) {
  const filters=mode==="mistakes"?{...scope,activity:"incorrect" as const}:scope;
  if(filters.qid||filters.activity==="incorrect"||filters.activity==="attempted")
    return studentFilter("practice",filters,user._id,session);
  const available=await studentFilter("practice",{...filters,activity:filters.activity||"unattempted"},user._id,session);
  if(filters.activity!=="bookmarked") return available;
  const unseen=await studentFilter("practice",{...filters,activity:"unattempted"},user._id,session);
  return {$and:[available,unseen]};
}
export async function practiceAvailability(user:User,filters:z.infer<typeof practiceAvailabilitySpec>) {
  const bank=collection<Question>(await database(),"questions");
  const [query,exam]=await Promise.all([practiceFilter(user,filters),activeExam(user)]);
  const available=await bank.countDocuments(query);
  return {available,maxQuestions:Math.min(available,practiceQuestionLimit),activeExamId:exam&&exam.deadline>new Date()?exam._id:null};
}
export async function startPractice(user:User,spec:z.infer<typeof practiceSpec>) {
  const db=await database();
  const currentExam=await activeExam(user);
  if(currentExam&&currentExam.deadline<=new Date()) await submitExam(user,currentExam._id);
  return withUnlockedAnswers(user,async session=>{
    const {durationMinutes,mode=durationMinutes?"timed":spec.activity==="incorrect"?"mistakes":"mixed",...filters}=spec;
    const bank=collection<Question>(db,"questions"), filter=await practiceFilter(user,{...filters,mode},session);
    const available=await bank.countDocuments(filter,{session});
    const size=Math.min(available,filters.limit);
    if (!size) fail(409,"INSUFFICIENT_POOL","No practice questions match the selected filters.");
    const projection={revision:1,family:1,chapterId:1,promptAssets:1,solutionAssets:1,display:1,explanation:1};
    const list=filters.sort||filters.page>1
      ? await bank.find(filter,{session,projection})
        .sort(filters.sort==="number"?{number:1,_id:1}:{year:filters.sort==="oldest"?1:-1,_id:1})
        .skip((filters.page-1)*filters.limit).limit(size).toArray()
      : await bank.aggregate<Question>([{$match:filter},{$project:projection},{$sample:{size}}],{session}).toArray();
    if (!list.length) fail(409,"INSUFFICIENT_POOL","No practice questions match the selected filters.");
    const questions=list.map(snapshot),chunkSize=100;
    const createdAt=new Date();
    const item:Practice={_id:randomUUID(),userId:user._id,createdAt,mode,questions,
      ...(mode==="timed"?{deadline:new Date(createdAt.getTime()+questions.length*60_000)}:{})};
    if(questions.length>chunkSize) {
      item.questions=questions.slice(0,chunkSize);
      item.navigation=questions.map(q=>({id:q._id,subject:q.display.subject}));
      item.chunkSize=chunkSize;
      const chunks=[];
      for(let start=chunkSize;start<questions.length;start+=chunkSize)
        chunks.push({_id:rowId(item._id,String(start/chunkSize)),questions:questions.slice(start,start+chunkSize)});
      await practiceChunks(db).insertMany(chunks,{session});
    }
    await practice(db).insertOne(item,{session});
    return {id:item._id,count:list.length};
  });
}
export async function startHistoricalPractice(user:User,paperId:string) {
  const db=await database();
  return withUnlockedAnswers(user,async session=>{
    const questions=await historicalQuestions(paperId,session);
    const item:Practice={_id:randomUUID(),userId:user._id,createdAt:new Date(),questions};
    await practice(db).insertOne(item,{session});
    return {id:item._id,count:questions.length};
  });
}
function sessionQuestion(q:Snapshot, scope:string) {
  return {...publicQuestion(q,scope),...(q.unscored?{unscored:true as const}:{})};
}
export async function getPractice(user:User,sid:string,session?:ClientSession) {
  const item=await practice(await database()).findOne({_id:sid,userId:user._id},{session});
  if (!item) return missing();
  return item;
}
async function practiceChunk(item:Practice,index:number,session?:ClientSession) {
  if(index===0) return item.questions;
  if(!item.navigation||!item.chunkSize||index*item.chunkSize>=item.navigation.length) return missing();
  const chunk=await practiceChunks(await database()).findOne({_id:rowId(item._id,String(index))},{session});
  if(!chunk) return missing();
  return chunk.questions;
}
export async function findPracticeQuestion(user:User,sid:string,qid:string,session?:ClientSession) {
  const item=await getPractice(user,sid,session);
  const position=item.navigation?.findIndex(q=>q.id===qid)??0;
  if(position<0) return {item};
  const page=await practiceChunk(item,item.chunkSize?Math.floor(position/item.chunkSize):0,session);
  return {item,q:page.find(row=>row._id===qid)};
}
export async function practicePage(user:User,sid:string,chunk:number) {
  const item=await getPractice(user,sid);
  return (await practiceChunk(item,chunk)).map(q=>sessionQuestion(q,`/api/practice/${sid}/questions/${q._id}/assets`));
}
export async function practiceQuestions(user:User,sid:string) {
  const item=await getPractice(user,sid);
  const choices=await responses(await database()).find({attemptId:sid,userId:user._id},{projection:{_id:0,questionId:1,choice:1}}).toArray();
  return {id:sid,choices,mode:item.mode,deadline:item.deadline,createdAt:item.createdAt,closedAt:item.closedAt??null,
    navigation:item.navigation,chunkSize:item.chunkSize,questions:item.questions.map(q=>
    sessionQuestion(q,`/api/practice/${sid}/questions/${q._id}/assets`))};
}
type HistorySession = Pick<Practice,"_id"|"createdAt"|"closedAt"|"deadline"|"mode"> & {questionCount:number};
function practiceStatus(
  item: Pick<Practice, "closedAt" | "deadline">,
  now: number,
): "completed" | "expired" | "in-progress" {
  if (item.closedAt) return "completed";
  return item.deadline && item.deadline.getTime() <= now ? "expired" : "in-progress";
}

export async function practiceHistory(user:User,page:number) {
  const db=await database(),owner={userId:user._id},pageSize=20;
  const [sessions,total]=await Promise.all([
    practice(db).aggregate<HistorySession>([
      {$match:owner},{$sort:{createdAt:-1,_id:-1}},{$skip:(page-1)*pageSize},{$limit:pageSize},
      {$project:{createdAt:1,closedAt:1,deadline:1,mode:1,questionCount:{$size:{$ifNull:["$navigation","$questions"]}}}},
    ]).toArray(),
    practice(db).countDocuments(owner),
  ]);
  const progress=await responses(db).aggregate<{_id:string;answered:number;graded:number;correct:number}>([
    {$match:{...owner,attemptId:{$in:sessions.map(row=>row._id)},kind:"practice",choice:{$ne:null}}},
    {$group:{_id:"$attemptId",answered:{$sum:1},graded:{$sum:{$cond:[{$eq:[{$type:"$correct"},"bool"]},1,0]}},
      correct:{$sum:{$cond:[{$eq:["$correct",true]},1,0]}}}},
  ]).toArray();
  const byId=new Map(progress.map(row=>[row._id,row]));
  const now=Date.now();
  return {page,pageSize,total,items:sessions.map(item=>{
    const row=byId.get(item._id);
    return {id:item._id,mode:item.mode??(item.deadline?"timed":null),startedAt:item.createdAt,
      status:practiceStatus(item,now),
      questionCount:item.questionCount,answered:row?.answered??0,graded:row?.graded??0,correct:row?.correct??0};
  })};
}

const practiceOutcomes = ["correct", "incorrect", "unanswered", "ungraded"] as const;
export const practiceAnalyticsSpec = practiceHistorySpec.extend({
  outcome: z.enum(practiceOutcomes).optional(),
});

function responseCounts() {
  return { correct: 0, incorrect: 0, unanswered: 0, ungraded: 0 };
}

export async function practiceAnalytics(user: User, sid: string, spec: z.infer<typeof practiceAnalyticsSpec>) {
  const db = await database();
  return withUnlockedAnswers(user, async (session) => {
    const item = await getPractice(user, sid, session);
    const status = practiceStatus(item, Date.now());
    if (status === "in-progress") fail(409, "PRACTICE_ACTIVE", "End this session to see its practice analytics.");
    const rows = await responses(db).find({ userId: user._id, attemptId: sid, kind: "practice" }, {
      session, projection: { questionId: 1, choice: 1, correct: 1 },
    }).toArray();
    const byId = new Map(rows.map((row) => [row.questionId, row]));
    const navigation = item.navigation ?? item.questions.map((question) => ({
      id: question._id, subject: question.display.subject,
    }));
    const totals = responseCounts();
    const bySubject = new Map<Subject, ReturnType<typeof responseCounts>>();
    const review = navigation.map((question, index) => {
      const row = byId.get(question.id);
      const choice = row?.choice ?? null;
      let outcome: (typeof practiceOutcomes)[number] = "unanswered";
      if (choice) {
        outcome = row?.correct === true ? "correct" : row?.correct === false ? "incorrect" : "ungraded";
      }
      const subjectTotals = bySubject.get(question.subject) ?? responseCounts();
      subjectTotals[outcome]++;
      bySubject.set(question.subject, subjectTotals);
      totals[outcome]++;
      return { id: question.id, position: index + 1, subject: question.subject, choice, outcome };
    });
    const end = Math.min(item.closedAt?.getTime() ?? Infinity, item.deadline?.getTime() ?? Infinity);
    const elapsedSeconds = Math.max(0, Math.floor((end - item.createdAt.getTime()) / 1000));
    const { page, outcome } = spec;
    const pageSize = 20;
    const matching = outcome ? review.filter((row) => row.outcome === outcome) : review;
    return {
      mode: item.mode ?? (item.deadline ? "timed" : null),
      status,
      elapsedSeconds,
      questionCount: navigation.length,
      totals,
      subjects: Array.from(bySubject, ([subject, counts]) => ({ subject, ...counts })),
      review: { total: matching.length, pageSize, items: matching.slice((page - 1) * pageSize, page * pageSize) },
    };
  });
}

export async function practiceReviewQuestion(user: User, sid: string, qid: string) {
  return withUnlockedAnswers(user, async (session) => {
    const { q } = await findPracticeQuestion(user, sid, qid, session);
    if (!q) return missing();
    const scope = `/api/practice/${sid}/questions/${qid}/assets`;
    return sessionQuestion(q, scope);
  });
}

export async function closePractice(user:User,sid:string) {
  const db=await database();
  return withUnlockedAnswers(user,async session=>{
    const item=await getPractice(user,sid,session);
    const closedAt=item.closedAt??new Date();
    if (!item.closedAt) await practice(db).updateOne({_id:sid,userId:user._id},{$set:{closedAt}},{session});
    return {id:sid,closedAt};
  });
}
async function mistake(userId:string,question:Snapshot,source:string,selected:Choice|null,session:ClientSession) {
  const db=await database(), id=rowId(source,question._id);
  await collection(db,"mistakeNotebook").updateOne({userId,source,questionId:question._id},
    {$setOnInsert:{userId,updatedAt:new Date(),subject:question.display.subject,chapterId:question.chapterId,selected},
      $set:{resolved:false}},{upsert:true,session});
  const revisionId=`${userId}:${question._id}`;
  await collection<{_id:string}>(db,"revisionSchedules").updateOne({_id:revisionId},
    {$set:{userId,questionId:question._id,understood:false,lastMistake:id,dueAt:new Date(Date.now()+86_400_000)}},{upsert:true,session});
}
export async function practiceAnswer(user:User,sid:string,qid:string,answer:Choice|null) {
  if (!answer) fail(400,"ANSWER_REQUIRED","Choose an answer.");
  const db=await database();
  return withUnlockedAnswers(user,async session=>{
    const {item,q}=await findPracticeQuestion(user,sid,qid,session);
    if (!q) return missing();
    const previous=await responses(db).findOne({_id:rowId(sid,qid),userId:user._id},{session});
    if (previous) return {choice:previous.choice,correct:previous.correct};
    if (item.closedAt || item.deadline && item.deadline<=new Date()) fail(409,"PRACTICE_CLOSED","This practice session has ended.");
    if(q.display.render.mode==="unavailable" || !q.display.render.options.some(option=>option.label===answer))
      fail(409,"PROMPT_UNAVAILABLE","This question cannot accept a response.");
    const correct=q.unscored?null:q.explanation.acceptedOptions.includes(answer);
    await responses(db).insertOne({_id:rowId(sid,qid),userId:user._id,attemptId:sid,kind:"practice",questionId:qid,
      choice:answer,updatedAt:new Date(),correct,subject:q.display.subject,chapterId:q.chapterId,chapter:q.display.chapter},{session});
    if (correct===false) await mistake(user._id,q,sid,answer,session);
    return {choice:answer,correct};
  });
}
export async function explanation(user:User,sid:string,qid:string,session:ClientSession) {
  const db=await database(), {q}=await findPracticeQuestion(user,sid,qid,session);
  const answered=await responses(db).findOne({_id:rowId(sid,qid),userId:user._id},{session,projection:{_id:1}});
  if (!q||!answered) return missing();
  return q;
}
export async function startExam(user:User,paperId:string) {
  const db=await database();
  return transaction(async session=>{
    await lockStudent(user,session);
    const paper=await papers(db).findOne({_id:paperId,userId:user._id},{session});
    if (!paper) return missing();
    const existing=await attempts(db).findOne({paperId,userId:user._id},{session});
    if (existing?.status==="discarded") fail(409,"EXAM_DISCARDED","This attempt was discarded. Generate a new examination to start again.");
    if (existing) return {id:existing._id,status:existing.status,deadline:existing.deadline};
    await answersUnlocked(user,session);
    return insertAttempt(paper,session);
  });
}
async function insertAttempt(paper:Paper, session:ClientSession) {
  const now=new Date();
  const item:Attempt={_id:randomUUID(),userId:paper.userId,paperId:paper._id,status:"active",startedAt:now,
    deadline:new Date(now.getTime()+paper.config.durationMinutes*60_000)};
  await attempts(await database()).insertOne(item,{session});
  return {id:item._id,status:item.status,deadline:item.deadline};
}
export async function startHistoricalExam(user:User,paperId:string,subject?:Subject) {
  const db=await database();
  return transaction(async session=>{
    await lockStudent(user,session);
    const existing=await attempts(db).findOne({userId:user._id,status:"active"},{session});
    if(existing) {
      const activePaper=await papers(db).findOne({_id:existing.paperId,userId:user._id},{session,projection:{historicalPaperId:1,historicalSubject:1}});
      if(activePaper?.historicalPaperId===paperId && activePaper.historicalSubject===subject)
        return {id:existing._id,status:existing.status,deadline:existing.deadline};
      fail(423,"EXAM_ACTIVE","Submit or discard the active examination before starting another.",{examId:existing._id});
    }
    const questions=await historicalQuestions(paperId,session,subject);
    const year=questions[0].display.year;
    const paper:Paper={_id:randomUUID(),historicalPaperId:paperId,userId:user._id,createdAt:new Date(),
      ...(subject?{historicalSubject:subject}:{}),
      config:{seed:"source-order",durationMinutes:year>=2022&&year<=2024?200:180,answerPolicy:"eligible",scoring:defaultScoring,
        quotas:[{id:"historical",count:questions.length,filter:subject?{subject}:{}}],
        instructions:"Work through the archived questions in source order. Medora scores questions with reliable prompts and answer keys using +4 for correct and −1 for incorrect. Other questions stay in the paper and do not count toward the score."},
      slots:questions.map(question=>({bucket:"historical",question}))};
    await papers(db).insertOne(paper,{session});
    return insertAttempt(paper,session);
  });
}
export async function readExam(user:User,aid:string,session?:ClientSession) {
  const db=await database();
  const attempt=await attempts(db).findOne({_id:aid,userId:user._id,status:{$ne:"discarded"}},{session});
  if (!attempt) return missing();
  const paper=await papers(db).findOne({_id:attempt.paperId,userId:user._id},{session});
  if (!paper) return missing();
  return {attempt,paper};
}
export async function resumeExam(user:User,aid:string) {
  const db=await database();
  let {attempt,paper}=await readExam(user,aid);
  if (attempt.status==="active" && attempt.deadline <= new Date()) {
    await submitExam(user,aid);
    ({attempt,paper}=await readExam(user,aid));
  }
  const choices=await responses(db).find({userId:user._id,attemptId:aid},{projection:{questionId:1,choice:1,_id:0}}).toArray();
  return {id:aid,status:attempt.status,deadline:attempt.deadline,instructions:paper.config.instructions,historical:!!paper.historicalPaperId,choices,
    quotas:paper.config.quotas.map(({id,count,answerLimit})=>({id,count,answerLimit:answerLimit||count})),
    questions:paper.slots.map(row=>({bucket:row.bucket,...sessionQuestion(row.question,`/api/attempts/${aid}/assets`)}))};
}
export async function saveAnswer(user:User,aid:string,qid:string,choice:Choice|null) {
  const db=await database();
  return transaction(async session=>{
    await lockStudent(user,session);
    const {attempt,paper}=await readExam(user,aid,session);
    if (attempt.status!=="active" || attempt.deadline<=new Date()) fail(409,"EXAM_CLOSED","This examination no longer accepts responses.");
    const slot=paper.slots.find(slot=>slot.question._id===qid);
    if (!slot) return missing();
    if(choice && (slot.question.display.render.mode==="unavailable" || !slot.question.display.render.options.some(option=>option.label===choice)))
      fail(409,"PROMPT_UNAVAILABLE","This question cannot accept a response.");
    const quota=paper.config.quotas.find(quota=>quota.id===slot.bucket)!;
    if (choice && quota.answerLimit) {
      const group=paper.slots.filter(row=>row.bucket===slot.bucket&&row.question._id!==qid).map(row=>row.question._id);
      const marked=await responses(db).countDocuments({userId:user._id,attemptId:aid,questionId:{$in:group},choice:{$ne:null}},{session});
      if (marked>=quota.answerLimit) fail(409,"SECTION_LIMIT","Clear an existing choice before answering another in this section.");
    }
    await responses(db).updateOne({_id:rowId(aid,qid),userId:user._id},
      {$set:{choice,updatedAt:new Date()},$setOnInsert:{userId:user._id,attemptId:aid,questionId:qid,kind:"exam"}},
      {upsert:true,session});
    return {questionId:qid,choice};
  });
}
export async function submitExam(user:User,aid:string) {
  const db=await database();
  return transaction(async session=>{
    await lockStudent(user,session);
    const {attempt,paper}=await readExam(user,aid,session);
    if (attempt.status==="submitted") return {id:aid,status:attempt.status,submittedAt:attempt.submittedAt};
    const choices=await responses(db).find({attemptId:aid,userId:user._id},{session}).toArray();
    const result=score(paper,new Map(choices.map(row=>[row.questionId,row.choice])));
    for (const row of result.outcomes) if (row.correct===false) {
      await mistake(user._id,paper.slots.find(slot=>slot.question._id===row.questionId)!.question,aid,row.choice,session);
    }
    const submittedAt=new Date();
    await attempts(db).updateOne({_id:aid,userId:user._id,status:"active"},
      {$set:{status:"submitted",result,submittedAt}},{session});
    return {id:aid,status:"submitted",submittedAt};
  });
}
export async function discardExam(user:User,aid:string) {
  const db=await database();
  return transaction(async session=>{
    await lockStudent(user,session);
    const owner={_id:aid,userId:user._id};
    const attempt=await attempts(db).findOne(owner,{session,projection:{status:1}});
    if (!attempt) return missing();
    if (attempt.status==="submitted") fail(409,"EXAM_SUBMITTED","This examination has already been submitted.");
    if (attempt.status==="active") {
      await responses(db).deleteMany({attemptId:aid,userId:user._id,kind:"exam"},{session});
      await attempts(db).updateOne(owner,{$set:{status:"discarded",discardedAt:new Date()}},{session});
    }
    return {id:aid,status:"discarded"};
  });
}
export async function results(user:User,aid:string) {
  return withUnlockedAnswers(user,async session=>{
    const {attempt,paper}=await readExam(user,aid,session);
    if (attempt.status!=="submitted") return missing();
    return {id:aid,startedAt:attempt.startedAt,deadline:attempt.deadline,submittedAt:attempt.submittedAt,...attempt.result,
      explanations:paper.slots.map(({question})=>({questionId:question._id,
        ...publicExplanation(question,`/api/attempts/${aid}/assets`)}))};
  });
}
export async function bookmark(user:User,questionId:string,remove:boolean) {
  const db=await database(), q=await collection<Question>(db,"questions").findOne({_id:questionId,archive:true},{projection:{_id:1}});
  if (!q) return missing();
  const bookmarks=collection<{_id:string}>(db,"bookmarks");
  const _id=rowId(user._id,questionId);
  if (remove) await bookmarks.deleteOne({_id,userId:user._id});
  else await bookmarks.updateOne({_id,userId:user._id},{$setOnInsert:{questionId,createdAt:new Date()}},{upsert:true});
  return {questionId,bookmarked:!remove};
}
