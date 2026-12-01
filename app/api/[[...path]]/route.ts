import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { adminQuestion, applyReview, reviewChange } from "../../../backend/admin";
import { insights, statistics } from "../../../backend/analytics";
import { checkAsset, streamAsset } from "../../../backend/assets";
import { cookie, cookieOptions, credentials, current, identity, issue, login, logout, profileSchema,
  register, registration, replacePassword, type User } from "../../../backend/auth";
import { collection, database } from "../../../backend/db";
import { ApiError, body, fail, missing, parse, privateHeaders, reply } from "../../../backend/http";
import { config, generate, historicalConfigurations, mockAvailability, mockAvailabilitySpec } from "../../../backend/papers";
import { allCrops, browseSchema, publicExplanation, publicQuestion, studentFilter, questionFilter, selectedChoice,
  stableAsset, type Asset, type Mode, type Question } from "../../../backend/questions";
import { digest, id, subject } from "../../../backend/schema";
import { bookmark, closePractice, discardExam, explanation, findPracticeQuestion, practiceAnalytics, practiceAnalyticsSpec, practiceAnswer, practiceAvailability,
  practiceAvailabilitySpec, practiceHistory, practiceHistorySpec, practicePage, practiceSpec, practiceQuestions, readExam,
  practiceReviewQuestion, results, resumeExam, saveAnswer, startExam, startHistoricalExam, startHistoricalPractice, startPractice, submitExam, withUnlockedAnswers } from "../../../backend/study";

export const runtime="nodejs";
export const dynamic="force-dynamic";

type Input={request:NextRequest; params:Record<string,string>; user:User; sid:string};
type Access="public"|"signed-in"|"student"|"admin";
type Handler=(input:Input)=>Promise<Response>;
type Route={method:string;pattern:string[];access:Access;handler:Handler};
const routes:Route[]=[];
function route(method:string,path:string,access:Access,handler:Handler) {
  routes.push({method,pattern:path.split("/"),access,handler});
}
function signInResponse(user:User,token:string,status=200) {
  const response=NextResponse.json(identity(user),{status,headers:privateHeaders});
  response.cookies.set(cookie,token,cookieOptions());
  return response;
}

route("GET","health","public",async()=>{
  try {
    const hello=await (await database()).command({hello:1});
    if (!hello.isWritablePrimary || !(hello.setName || hello.msg==="isdbgrid")) throw new Error("Database topology");
    return reply({database:"ready"});
  } catch {return reply({database:"unavailable"},503);}
});
route("POST","auth/register","public",async({request})=>{
  const user=await register(await body(request,registration));
  return signInResponse(user,await issue(user),201);
});
route("POST","auth/login","public",async({request})=>{
  const user=await login(await body(request,credentials));
  return signInResponse(user,await issue(user));
});
route("POST","auth/logout","signed-in",async({sid})=>{
  await logout(sid);
  const response=NextResponse.json({loggedOut:true},{headers:privateHeaders});
  response.cookies.set(cookie,"",cookieOptions(0));
  return response;
});
route("GET","auth/session","signed-in",async({user})=>reply(identity(user)));
route("POST","auth/password","signed-in",async({request,user})=>{
  const input=await body(request,z.object({oldPassword:z.string().min(1).max(128),newPassword:credentials.shape.password}).strict());
  const updated=await replacePassword(user,input.oldPassword,input.newPassword);
  return signInResponse(updated,await issue(updated));
});
route("GET","profile","signed-in",async({user})=>{
  const result=await collection<{_id:string}>(await database(),"studentProfiles").findOne({_id:user._id},{projection:{_id:0,userId:0}});
  return reply(result);
});
route("PATCH","profile","signed-in",async({request,user})=>{
  const data=await body(request,profileSchema);
  await collection<{_id:string}>(await database(),"studentProfiles").updateOne({_id:user._id},{$set:data});
  return reply(data);
});

route("GET","catalog/years","signed-in",async()=>{
  const values=await (await database()).collection("examinationPapers").distinct("year");
  return reply(values.sort((a,b)=>b-a));
});
route("GET","catalog/sessions","signed-in",async({request})=>{
  const filters=parse(z.object({year:z.coerce.number().int().min(1950).max(2100).optional(),examination:z.enum(["NEET","AIPMT"]).optional()}),
    Object.fromEntries(request.nextUrl.searchParams));
  const db=await database();
  const papers=await db.collection("examinationPapers").find(filters,
    {projection:{_id:1,examination:1,year:1,session:1,original_title:1,observed_question_count:1,subject_boundaries:1,language:1,answer_key_available:1,worked_solutions_available:1}}).sort({year:-1,session:1}).toArray();
  const grouped=await db.collection("questions").aggregate([{$match:{paperId:{$in:papers.map(p=>p._id)}}},{$group:{_id:"$paperId",officialCount:{$sum:{$cond:[{$eq:["$verification","official_verified"]},1,0]}},mockCount:{$sum:{$cond:["$mock",1,0]}}}}]).toArray();
  const readiness=new Map(grouped.map(g=>[String(g._id),g]));
  return reply(papers.map(p=>({...p,officialCount:readiness.get(String(p._id))?.officialCount||0,mockCount:readiness.get(String(p._id))?.mockCount||0})));
});
route("GET","catalog/papers/:paperId","signed-in",async({params})=>{
  const row=await collection<{_id:string}>(await database(),"examinationPapers").findOne({_id:params.paperId},
    {projection:{path:0,duplicate_of:0}});
  if(!row) return missing();
  return reply(row);
});
route("POST","catalog/papers/:paperId/practice","student",async({user,params})=>
  reply(await startHistoricalPractice(user,params.paperId),201));
route("POST","catalog/papers/:paperId/attempt","student",async({request,user,params})=>{
  const selectedSubject=parse(subject.optional(),request.nextUrl.searchParams.get("subject")??undefined);
  return reply(await startHistoricalExam(user,params.paperId,selectedSubject),201);
});
route("GET","catalog/taxonomy","signed-in",async()=>{
  const db=await database();
  const [subjects,chapters,topics,syllabusVersions]=await Promise.all(
    ["subjects","chapters","topics","syllabusVersions"].map(name=>db.collection(name).find().limit(300).toArray()));
  return reply({subjects,chapters,topics,syllabusVersions});
});
async function browse(request:NextRequest,mode:Mode,userId:string) {
  const filters=parse(browseSchema,Object.fromEntries(request.nextUrl.searchParams));
  const list=collection<Question>(await database(),"questions");
  const filter=await studentFilter(mode,filters,userId);
  const [total,rows]=await Promise.all([list.countDocuments(filter),list.find(filter,{projection:{display:1,verification:1,practice:1,mock:1,
    revision:1,review:1,chapterId:1,topicId:1,"record.classification.status":1,"record.classification.class_level":1,
    "record.classification.subject":1}}).sort(filters.sort==="number"?{number:1,_id:1}:{year:filters.sort==="oldest"?1:-1,_id:1}).skip((filters.page-1)*filters.limit).limit(filters.limit).toArray()]);
  return reply({total,page:filters.page,limit:filters.limit,items:rows.map(row=>({...publicQuestion(row),
    chapterId:row.chapterId,topicId:row.topicId,verification:row.verification,practiceReady:row.practice,mockReady:row.mock,
    classification:{status:row.record.classification.status,grade:row.record.classification.class_level,track:row.record.classification.subject},
    ...(mode==="review"?{revision:row.revision}:{} )}))});
}
route("GET","questions","signed-in",async({request,user})=>browse(request,"archive",user._id));
route("GET","questions/:qid","signed-in",async({params})=>{
  const row=await collection<Question>(await database(),"questions").findOne({_id:params.qid,archive:true});
  if(!row) return missing();
  return reply({...publicQuestion(row),chapterId:row.chapterId,topicId:row.topicId,verification:row.verification});
});

async function assetById(aid:string) {
  const item=await collection<Asset>(await database(),"assets").findOne({_id:parse(digest,aid)});
  if(!item) return missing();
  return streamAsset(item);
}
route("GET","questions/:qid/assets/:assetId","signed-in",async({params})=>{
  const row=await collection<Question>(await database(),"questions").findOne({_id:params.qid,archive:true,
    promptAssets:params.assetId},{projection:{_id:1}});
  if(!row) return missing();
  return assetById(params.assetId);
});

route("POST","practice","student",async({request,user})=>reply(await startPractice(user,await body(request,practiceSpec)),201));
route("GET","practice/availability","student",async({request,user})=>
  reply(await practiceAvailability(user,parse(practiceAvailabilitySpec,Object.fromEntries(request.nextUrl.searchParams)))));
route("GET","practice/history","student",async({request,user})=>
  reply(await practiceHistory(user,parse(practiceHistorySpec,Object.fromEntries(request.nextUrl.searchParams)).page)));
route("GET","practice/:sessionId","student",async({user,params})=>reply(await practiceQuestions(user,params.sessionId)));
route("GET","practice/:sessionId/analytics","student",async({request,user,params})=>
  reply(await practiceAnalytics(user,params.sessionId,parse(practiceAnalyticsSpec,Object.fromEntries(request.nextUrl.searchParams)))));
route("GET","practice/:sessionId/chunks/:chunk","student",async({user,params})=>
  reply(await practicePage(user,params.sessionId,parse(z.coerce.number().int().nonnegative(),params.chunk))));
route("POST","practice/:sessionId/close","student",async({user,params})=>reply(await closePractice(user,params.sessionId)));
route("POST","practice/:sessionId/questions/:qid/response","student",async({user,params,request})=>
  reply(await practiceAnswer(user,params.sessionId,params.qid,(await body(request,selectedChoice)).choice)));
route("GET","practice/:sessionId/questions/:qid","student",async({user,params})=>
  reply(await practiceReviewQuestion(user,params.sessionId,params.qid)));
route("GET","practice/:sessionId/questions/:qid/explanation","student",async({user,params})=>
  reply(await withUnlockedAnswers(user,async session=>{
    const q=await explanation(user,params.sessionId,params.qid,session);
    return publicExplanation(q,`/api/practice/${params.sessionId}/questions/${params.qid}/assets`);
  })));
route("GET","practice/:sessionId/questions/:qid/assets/:assetId","student",async({user,params})=>{
  const {q}=await findPracticeQuestion(user,params.sessionId,params.qid);
  if (q?.promptAssets.includes(params.assetId)) return assetById(params.assetId);
  if (!q?.solutionAssets.includes(params.assetId)) return missing();
  await withUnlockedAnswers(user,session=>explanation(user,params.sessionId,params.qid,session));
  return assetById(params.assetId);
});
route("GET","bookmarks","student",async({user})=>reply(await (await database()).collection("bookmarks").find({userId:user._id},
  {projection:{_id:0,userId:0}}).limit(500).toArray()));
route("PUT","bookmarks/:qid","student",async({user,params})=>reply(await bookmark(user,params.qid,false)));
route("DELETE","bookmarks/:qid","student",async({user,params})=>reply(await bookmark(user,params.qid,true)));
route("GET","mistakes","student",async({user})=>reply(await (await database()).collection("mistakeNotebook").find({userId:user._id},
  {projection:{userId:0,selected:0}}).sort({updatedAt:-1}).limit(100).toArray()));

route("GET","examinations/configurations","student",async()=>reply(historicalConfigurations));
route("GET","examinations/availability","student",async({user,request})=>
  reply(await mockAvailability(user,parse(mockAvailabilitySpec,Object.fromEntries(request.nextUrl.searchParams)))));
route("POST","examinations/feasibility","student",async({user,request})=>reply(await generate(user,await body(request,config),false)));
route("POST","examinations/papers","student",async({user,request})=>reply(await generate(user,await body(request,config),true),201));
route("POST","examinations/papers/:paperId/start","student",async({user,params})=>reply(await startExam(user,params.paperId),201));
route("GET","attempts/:attemptId","student",async({user,params})=>reply(await resumeExam(user,params.attemptId)));
route("PUT","attempts/:attemptId/responses/:qid","student",async({user,params,request})=>
  reply(await saveAnswer(user,params.attemptId,params.qid,(await body(request,selectedChoice)).choice)));
route("POST","attempts/:attemptId/submit","student",async({user,params})=>reply(await submitExam(user,params.attemptId)));
route("POST","attempts/:attemptId/discard","student",async({user,params})=>reply(await discardExam(user,params.attemptId)));
route("GET","attempts/:attemptId/results","student",async({user,params})=>reply(await results(user,params.attemptId)));
route("GET","attempts/:attemptId/assets/:assetId","student",async({user,params})=>{
  const {paper}=await readExam(user,params.attemptId);
  if (paper.slots.some(slot=>slot.question.promptAssets.includes(params.assetId))) return assetById(params.assetId);
  if (!paper.slots.some(slot=>slot.question.solutionAssets.includes(params.assetId))) return missing();
  await withUnlockedAnswers(user,async session=>{
    const {attempt}=await readExam(user,params.attemptId,session);
    if (attempt.status!=="submitted") return missing();
  });
  return assetById(params.assetId);
});

route("GET","analytics/dashboard","student",async({user})=>reply(await statistics(user)));
route("GET","analytics/subjects","student",async({user})=>reply((await statistics(user)).bySubject));
route("GET","analytics/chapters","student",async({user})=>reply((await statistics(user)).byChapter));
route("GET","analytics/scores","student",async({user})=>reply((await statistics(user)).scoreHistory));

route("GET","admin/sources","admin",async()=>reply(await (await database()).collection("examinationPapers").find({},
  {projection:{path:0,duplicate_of:0}}).sort({year:-1,session:1}).toArray()));
route("GET","admin/review","admin",async({request,user})=>browse(request,"review",user._id));
route("GET","admin/questions/:qid","admin",async({params})=>reply(await adminQuestion(params.qid)));
route("PATCH","admin/questions/:qid","admin",async({user,params,request})=>reply(await applyReview(user,params.qid,await body(request,reviewChange))));
route("GET","admin/questions/:qid/assets/:assetId","admin",async({params})=>{
  const row=await collection<Question>(await database(),"questions").findOne({_id:params.qid});
  if (!row || !allCrops(row.record).some(item=>stableAsset(item)._id===params.assetId)) return missing();
  return assetById(params.assetId);
});
route("GET","admin/reports","admin",async()=>{
  const db=await database(), bank=collection<Question>(db,"questions");
  const stats=await Promise.all((["archive","practice","mock","ai","review"] as const).map(async mode=>
    [mode,await bank.countDocuments({[mode]:true})]));
  const official=await bank.countDocuments({"record.answer.official_verified":true});
  const [total,publisher,unclassified,subjects,difficulties,clusters]=await Promise.all([bank.countDocuments(),bank.countDocuments({"record.answer.publisher_verified":true}),bank.countDocuments({chapterId:null}),
    ...["subject","difficulty"].map(key=>bank.aggregate([{$group:{_id:"$"+key,count:{$sum:1}}},{$sort:{_id:1}}]).toArray()),
    bank.distinct("record.duplicate_cluster_ids")]);
  return reply({counts:Object.fromEntries(stats),official,total,publisher,unclassified,subjects,difficulties,duplicateClusters:clusters.length,import:await collection<{_id:string}>(db,"applicationSettings")
    .findOne({_id:"historical-import"}),quality:await collection<{_id:string}>(db,"applicationSettings").findOne({_id:"historical-quality"})});
});
route("GET","admin/assets/health","admin",async()=>{
  const item=await collection<Asset>(await database(),"assets").findOne({});
  try { return item && await checkAsset(item,true) ? reply({assets:"ready",checked:1}) : reply({assets:"unavailable"},503); }
  catch {return reply({assets:"unavailable"},503);}
});
route("GET","admin/ai-references","admin",async({request})=>{
  const filters=parse(browseSchema,Object.fromEntries(request.nextUrl.searchParams));
  const rows=await collection<Question>(await database(),"questions").find(questionFilter("ai",filters)).sort({_id:1})
    .skip((filters.page-1)*filters.limit).limit(filters.limit).toArray();
  return reply(rows.map(q=>({id:q._id,revision:q.revision,text:q.display.render.text,solution:q.explanation.text,
    subject:q.subject,chapter:q.display.chapter,verification:q.verification})));
});

route("GET","learning/home","student",async({user})=>{
  const db=await database(),owner={userId:user._id};
  const exam=await db.collection("examinationAttempts").findOne({...owner,status:"active"},{projection:{_id:1,deadline:1}});
  const date=z.iso.date().safeParse(process.env.NEET_CONFIRMED_EXAM_DATE);
  return reply({exam,confirmedDate:date.success?date.data:null});
});
route("GET","journal/:qid","student",async({user,params})=>reply(await (await database()).collection("questionJournal").findOne({userId:user._id,questionId:params.qid},{projection:{_id:0,note:1,category:1}})||{}));
route("PATCH","journal/:qid","student",async({request,user,params})=>{
  const value=await body(request,z.object({note:z.string().max(4000).optional(),category:z.enum(["Concept gap","Formula mistake","Calculation mistake","Misread question","Guessing","Time pressure","Memory lapse"]).optional(),understood:z.boolean().optional(),due:z.iso.date().optional(),issue:z.string().trim().min(5).max(2000).optional()}).strict());
  const db=await database(),owner={userId:user._id,questionId:params.qid};
  if(!await collection<{_id:string}>(db,"questions").findOne({_id:params.qid,archive:true},{projection:{_id:1}}))return missing();
  if(value.issue)await db.collection("questionIssues").insertOne({...owner,detail:value.issue,createdAt:new Date()});
  if(value.note!==undefined||value.category)await db.collection("questionJournal").updateOne(owner,{$set:{...owner,...(value.note!==undefined?{note:value.note}:{}),...(value.category?{category:value.category}:{})}},{upsert:true});
  if(value.understood!==undefined||value.due){
    if(value.understood!==undefined)await db.collection("mistakeNotebook").updateMany(owner,{$set:{resolved:value.understood}});
    await collection<{_id:string}>(db,"revisionSchedules").updateOne({_id:user._id+":"+params.qid},{$set:{...owner,...(value.due?{dueAt:new Date(value.due+"T00:00:00+05:30")}:{ }),...(value.understood!==undefined?{understood:value.understood,reviewedAt:new Date()}:{})}},{upsert:true});
  }
  return reply({saved:true});
});
route("GET","catalog/summary","signed-in",async()=>{
  const db=await database(),bank=db.collection("questions");
  const [questions,practice,sessions,years,types,generated]=await Promise.all([bank.countDocuments({archive:true}),bank.countDocuments({practice:true}),db.collection("examinationPapers").countDocuments(),db.collection("examinationPapers").distinct("year"),bank.distinct("record.original.question_type"),db.collection("generatedQuestions").countDocuments({approved:true})]);
  return reply({questions,practice,sessions,years:years.length,types,generated});
});

route("GET","analytics/insights","student",async({user})=>reply(await insights(user)));
route("GET","learning/paper-progress","student",async({user})=>{
 const db=await database(),owner={userId:user._id};
 const [responses,exams]=await Promise.all([db.collection("questionResponses").aggregate([{$match:{...owner,choice:{$ne:null}}},{$group:{_id:"$questionId"}},{$lookup:{from:"questions",localField:"_id",foreignField:"_id",pipeline:[{$project:{paperId:1}}],as:"q"}},{$unwind:"$q"},{$group:{_id:"$q.paperId",answered:{$sum:1}}}]).toArray(),
 db.collection("examinationAttempts").aggregate([{$match:{...owner,status:"submitted"}},{$lookup:{from:"generatedPapers",localField:"paperId",foreignField:"_id",pipeline:[{$project:{_id:0,paperIds:{$setUnion:["$slots.question.display.paperId",[]]}}}],as:"p"}},{$unwind:"$p"},{$project:{paperIds:"$p.paperIds",submittedAt:1}}]).toArray()]);
 return reply({responses,exams});
});

route("GET","learning/notebook/:kind","student",async({params,request,user})=>{
 const kind=parse(z.enum(["mistakes","bookmarks","revision"]),params.kind);
 const spec=parse(z.object({subject:z.string().max(30).optional(),difficulty:z.string().max(20).optional(),chapterId:id.optional(),topicId:id.optional(),
   examination:z.enum(["NEET","AIPMT"]).optional(),status:z.enum(["Open","Understood","Due"]).optional(),repeat:z.literal("yes").optional(),category:z.string().max(40).optional(),
   page:z.coerce.number().int().min(1).max(10000).default(1)}).strict(),Object.fromEntries(request.nextUrl.searchParams));
 const collectionName={mistakes:"mistakeNotebook",bookmarks:"bookmarks",revision:"revisionSchedules"}[kind];
 const db=await database(),filter:Record<string,unknown>={};
 for(const k of ["subject","difficulty","chapterId","topicId","examination"] as const)if(spec[k])filter["question."+k]=spec[k];
 if(spec.status==="Open")filter.understood={$ne:true};
 if(spec.status==="Understood")filter.understood=true;
 if(spec.status==="Due"){filter.understood={$ne:true};filter.dueAt={$lte:new Date(),$type:"date"}}
 if(spec.repeat)filter.occurrences={$gt:1};if(spec.category)filter.category=spec.category;
 const [result]=await db.collection(collectionName).aggregate([
  {$match:{userId:user._id}},{$group:{_id:"$questionId",occurrences:{$sum:1},updatedAt:{$max:"$updatedAt"}}},
  {$lookup:{from:"questions",localField:"_id",foreignField:"_id",pipeline:[{$match:{archive:true}},{$project:{_id:0,subject:1,chapterId:1,topicId:1,examination:1,difficulty:1}}],as:"question"}},{$unwind:"$question"},
  ...[["revisionSchedules","revision"],["questionJournal","journal"]].map(([from,as])=>({$lookup:{from,localField:"_id",foreignField:"questionId",pipeline:[{$match:{userId:user._id}},{$project:{_id:0,understood:1,dueAt:1,reviewedAt:1,category:1}}],as}})),
  {$set:{questionId:"$_id",understood:{$arrayElemAt:["$revision.understood",0]},dueAt:{$arrayElemAt:["$revision.dueAt",0]},reviewedAt:{$arrayElemAt:["$revision.reviewedAt",0]},category:{$arrayElemAt:["$journal.category",0]}}},
  {$match:filter},{$sort:kind==="revision"?{dueAt:1,_id:1}:{updatedAt:-1,_id:1}},{$facet:{items:[{$skip:(spec.page-1)*10},{$limit:10},{$project:{questionId:1,understood:1,dueAt:1,reviewedAt:1,category:1,occurrences:1}}],count:[{$count:"total"}]}}
 ]).toArray();
 return reply({items:result.items,total:result.count[0]?.total||0});
});

type Context={params:Promise<{path?:string[]}>};
async function dispatch(request:NextRequest,context:Context) {
  try {
    const path=(await context.params).path || [];
    const matched=routes.filter(route=>route.pattern.length===path.length && route.pattern.every((part,i)=>
      part.startsWith(":") || part===path[i]));
    const route=matched.find(route=>route.method===request.method);
    if(!route) {
      if (matched.length) return new NextResponse(null,{status:405,headers:{Allow:matched.map(route=>route.method).join(", ")}});
      return missing();
    }
    if(!["GET","HEAD"].includes(request.method)) {
      const origin=process.env.APP_ORIGIN || request.nextUrl.origin;
      if(request.headers.get("origin")!==origin) fail(403,"ORIGIN_REJECTED","Use the application's configured origin.");
    }
    const params=Object.fromEntries(route.pattern.flatMap((part,i)=>part.startsWith(":")?[[part.slice(1),parse(id,path[i])]]:[]));
    const auth=route.access==="public" ? null : await current(request.cookies.get(cookie)?.value);
    if ((route.access==="admin"||route.access==="student") && auth?.user.role!==route.access)
      fail(403,"FORBIDDEN","This action requires a different role.");
    // Public handlers never consume an authenticated user.
    return await route.handler({request,params,user:auth?.user as User,sid:auth?.sid||""});
  } catch (error) {
    if(error instanceof ApiError) return reply({error:{code:error.code,message:error.message,details:error.details}},error.status);
    console.error("API request failed",error instanceof Error?error.name:"UnknownError");
    return reply({error:{code:"INTERNAL_ERROR",message:"The request could not be completed."}},500);
  }
}
export { dispatch as GET, dispatch as POST, dispatch as PATCH, dispatch as PUT, dispatch as DELETE };
