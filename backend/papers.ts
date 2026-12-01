import { randomUUID } from "node:crypto";
import { z } from "zod";
import { collection, database, hash } from "./db";
import { fail, missing } from "./http";
import type { ClientSession } from "mongodb";
import { criteria, snapshot, type Question, type Snapshot } from "./questions";
import { id, type Choice, type Subject } from "./schema";
import type { User } from "./auth";

export const scoring = z.object({correct:z.number().int().min(1).max(10),incorrect:z.number().int().min(-10).max(0),
  unanswered:z.number().int().min(-10).max(0)}).strict();
export const defaultScoring={correct:4,incorrect:-1,unanswered:0};
const paperFilter=criteria.extend({fromYear:z.coerce.number().int().min(1950).max(2100).optional(),toYear:z.coerce.number().int().min(1950).max(2100).optional(),track:z.enum(["Botany","Zoology"]).optional()});
const pool=z.enum(["curated","practice-ready"]).default("curated");
const quota = z.object({id,count:z.number().int().min(1).max(200),
  filter:paperFilter.default({}),
  answerLimit:z.number().int().min(1).max(200).optional()}).strict().refine(q=>!q.answerLimit||q.answerLimit<=q.count);
export const config = z.object({
  instructions:z.string().trim().max(1200).optional(),mistakesOnly:z.boolean().optional(),fresh:z.boolean().optional(),
  pool,includeHistoricalRepeats:z.boolean().optional(),
  quotas:z.array(quota).min(1).max(40), seed:z.string().trim().min(1).max(100),
  durationMinutes:z.number().int().min(1).max(300).default(180), scoring:scoring.default(defaultScoring),
  answerPolicy:z.enum(["eligible","official-only"]).default("eligible"),
}).strict().refine(c=>c.quotas.reduce((sum,q)=>sum+q.count,0)<=200 && new Set(c.quotas.map(q=>q.id)).size===c.quotas.length);
export type Config=z.infer<typeof config>;
export type Paper={_id:string;userId:string;createdAt:Date;historicalPaperId?:string;historicalSubject?:Subject;
  config:Omit<Config,"pool"> & {pool?:Config["pool"]};slots:{bucket:string;question:Snapshot}[]};

export const mockAvailabilitySpec=paperFilter.extend({pool,mistakesOnly:z.stringbool().optional()});
function poolFilter(mode:Config["pool"]) {
  return mode==="practice-ready"?{practice:true}:{mock:true};
}
export async function mockAvailability(user:User,spec:z.infer<typeof mockAvailabilitySpec>) {
  const db=await database();
  const {pool,track,fromYear,toYear,mistakesOnly,...fields}=spec;
  const mistakes=mistakesOnly?await db.collection("mistakeNotebook").distinct("questionId",{userId:user._id,resolved:false}):null;
  const filter={...poolFilter(pool),...fields,...(track?{"record.classification.subject":track}:{}),
    ...(fromYear||toYear?{year:{...(fromYear?{$gte:fromYear}:{}),...(toYear?{$lte:toYear}:{})}}:{}),
    ...(mistakes?{_id:{$in:mistakes}}:{})};
  const [counts]=await collection<Question>(db,"questions").aggregate<{available:number;distinctFamilies:number}>([
    {$match:filter},
    {$group:{_id:"$family",appearances:{$sum:1}}},
    {$group:{_id:null,available:{$sum:"$appearances"},distinctFamilies:{$sum:1}}},
  ]).toArray();
  return {available:counts?.available??0,distinctFamilies:counts?.distinctFamilies??0};
}

export async function historicalQuestions(paperId:string, session:ClientSession, subject?:Subject) {
  const db=await database();
  if (!await collection<{_id:string}>(db,"examinationPapers").findOne({_id:paperId},{session,projection:{_id:1}})) return missing();
  const questions=await collection<Question>(db,"questions").find({paperId,archive:true,...(subject?{subject}:{})},
    {session,projection:{revision:1,family:1,chapterId:1,promptAssets:1,solutionAssets:1,display:1,explanation:1,practice:1}})
    .sort({number:1,_id:1}).toArray();
  if (!questions.length) return missing();
  return questions.map(question=>{
    const item=snapshot(question);
    return question.practice?item:{...item,unscored:true as const,solutionAssets:[],
      explanation:{acceptedOptions:[],verification:item.explanation.verification,text:null,images:[]}};
  });
}

export const historicalConfigurations = [
  {id:"neet-180", years:"2016–2020 and 2025–2026", quotas:[
    {id:"physics",count:45,filter:{subject:"Physics"}},{id:"chemistry",count:45,filter:{subject:"Chemistry"}},
    {id:"biology",count:90,filter:{subject:"Biology"}}
  ], durationMinutes:180, scoring:defaultScoring, reference:"https://nta.ac.in/Download/Notice/Notice_20250125132355.pdf"},
  ...[180,200].map(minutes=>({id:minutes===180?"neet-2021":"neet-2022-2024",
    years:minutes===180?"2021":"2022–2024",durationMinutes:minutes,scoring:defaultScoring,
    reference:"https://nta.ac.in/Download/Notice/Notice_20220715164614.pdf",
    quotas:["Physics","Chemistry","Botany","Zoology"].flatMap(section => {
      const filter=section==="Physics"||section==="Chemistry"?{subject:section}:{subject:"Biology",track:section};
      return [{id:`${section}-A`,count:35,filter},{id:`${section}-B`,count:15,answerLimit:10,filter}];
    })})),
];

type Candidate = Pick<Question,"_id"|"family">;
export function allocate<C extends Candidate>(quotas:{id:string;count:number;pool:C[]}[], seed:string, previous:ReadonlySet<string>=new Set(), keyFor:(candidate:C)=>string=(candidate)=>candidate.family) {
  const slots=quotas.flatMap(quota=>Array.from({length:quota.count},()=>quota.id));
  const byBucket=new Map(quotas.map(quota=>{
    const order=quota.pool.map(candidate=>({candidate,key:hash(`${seed}:${quota.id}:${candidate._id}`)}))
      .sort((a,b)=>Number(previous.has(keyFor(a.candidate)))-Number(previous.has(keyFor(b.candidate)))||a.key.localeCompare(b.key));
    const families=new Map<string,C>();
    for (const {candidate} of order) {
      const key=keyFor(candidate);
      if (!families.has(key)) families.set(key,candidate);
    }
    return [quota.id,families];
  }));
  const byFamily=new Map<string,number>(), bySlot=new Map<number,C>();
  function match(slot:number,visited:Set<string>):boolean {
    for (const [family,item] of byBucket.get(slots[slot])!) {
      if (visited.has(family)) continue;
      visited.add(family);
      const other=byFamily.get(family);
      if (other === undefined || match(other,visited)) {
        byFamily.set(family,slot);
        bySlot.set(slot,item);
        return true;
      }
    }
    return false;
  }
  for (const [slot] of slots.entries()) match(slot,new Set());
  const assigned=slots.flatMap((bucket,index)=>bySlot.has(index)?[{bucket,item:bySlot.get(index)!}]:[]);
  const counts=quotas.map(quota=>{
    const filled=assigned.filter(row=>row.bucket===quota.id).length;
    return {id:quota.id,requested:quota.count,available:quota.pool.length,
      distinctFamilies:byBucket.get(quota.id)!.size,assigned:filled,shortage:quota.count-filled};
  });
  return {assigned,counts,feasible:assigned.length===slots.length,totalAvailable:byFamily.size,requested:slots.length};
}
export async function generate(user:User, spec:Config, persist:boolean) {
  const db=await database(), qs=collection<Question>(db,"questions");
  // Read candidates once so all overlapping quotas use a consistent set of records.
  const mistakes=spec.mistakesOnly?await db.collection("mistakeNotebook").distinct("questionId",{userId:user._id,resolved:false}):null;
  const projection={family:1,paperId:1,year:1,session:1,subject:1,difficulty:1,chapterId:1,topicId:1,examination:1,verification:1,
    "record.classification.subject":1,...(persist?{revision:1,display:1,explanation:1,promptAssets:1,solutionAssets:1}:{})};
  const rows=await qs.find({...poolFilter(spec.pool),...(mistakes?{_id:{$in:mistakes}}:{}),
    ...(spec.answerPolicy==="official-only"?{verification:"official_verified"}:{})},{projection}).toArray();
  const quotas=spec.quotas.map(({id,count,filter})=>({id,count,pool:rows.filter(row =>
    Object.entries(filter).every(([key,value])=>key==="fromYear"?row.year>=Number(value):key==="toYear"?row.year<=Number(value):key==="track" ? row.record.classification.subject===value :
      row[key as keyof Question]===value))}));
  const papers=collection<Paper>(db,"generatedPapers");
  const recent=persist&&spec.fresh?await papers.findOne({userId:user._id,historicalPaperId:{$exists:false}},
    {sort:{createdAt:-1,_id:-1},projection:{"slots.question.family":1,"slots.question._id":1}}):null;
  const keyFor=(question:Candidate)=>spec.includeHistoricalRepeats?question._id:question.family;
  const previous=new Set(recent?.slots.map(slot=>keyFor(slot.question)));
  const seed=persist&&spec.fresh?randomUUID():spec.seed;
  const {assigned,...feasibility}=allocate(quotas,seed,previous,keyFor);
  if (!persist) return feasibility;
  if (!feasibility.feasible) fail(409,"INSUFFICIENT_POOL","The selected quotas cannot be filled.",feasibility);
  const paper:Paper={_id:randomUUID(),userId:user._id,createdAt:new Date(),config:{...spec,seed},
    slots:assigned.map(row=>({bucket:row.bucket,question:snapshot(row.item)}))};
  await papers.insertOne(paper);
  return {id:paper._id,feasibility};
}
export function score(paper:Pick<Paper,"slots"|"config">, responses:ReadonlyMap<string,Choice|null>) {
  const {scoring:rules}=paper.config;
  const markedByBucket=new Map<string,number>();
  const unscoredByBucket=new Map<string,number>();
  for (const {bucket,question} of paper.slots) if (question.unscored)
    unscoredByBucket.set(bucket,(unscoredByBucket.get(bucket)||0)+1);
  else if (responses.get(question._id))
    markedByBucket.set(bucket,(markedByBucket.get(bucket)||0)+1);
  const countedByBucket=new Map(paper.config.quotas.map(quota=>[quota.id,
    Math.min(quota.answerLimit??quota.count,quota.count-(unscoredByBucket.get(quota.id)||0))]));
  const remainingBlanks=new Map([...countedByBucket].map(([bucket,count])=>[bucket,
    Math.max(0,count-(markedByBucket.get(bucket)||0))]));
  const outcomes=paper.slots.map(({bucket,question})=>{
    const answer=responses.get(question._id)||null;
    const unscored=question.unscored===true;
    const correct=answer===null || unscored ? null : question.explanation.acceptedOptions.includes(answer);
    const blanks=remainingBlanks.get(bucket)||0;
    if (!unscored && correct===null && blanks>0) remainingBlanks.set(bucket,blanks-1);
    return {questionId:question._id,subject:question.display.subject,chapterId:question.chapterId,chapter:question.display.chapter,
      bucket,choice:answer,correct,...(unscored?{unscored}:{}),
      points:unscored?0:correct===null?(blanks>0?rules.unanswered:0):correct?rules.correct:rules.incorrect};
  });
  const maximum=[...countedByBucket.values()].reduce((sum,count)=>sum+count*rules.correct,0);
  const marked=outcomes.filter(outcome=>outcome.correct!==null);
  const count=marked.filter(outcome=>outcome.correct).length;
  return {points:outcomes.reduce((total,row)=>total+row.points,0),maximum,correct:count,answered:marked.length,outcomes};
}
