import { expect,test,type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { historicalInput } from "../../backend/import";
import type { Canonical } from "../../backend/schema";

const password=process.env.NEET_TEST_PASSWORD!;
const pilot="neet-2026-re_examination-f0fb167f17ed52b7";
let bank:Map<string,Canonical>;
test.beforeAll(async()=>{bank=new Map((await historicalInput()).records.map(q=>[q.id,q]));});
async function createStudent(api:APIRequestContext) {
  const email=`student-${randomUUID()}@example.test`;
  const response=await api.post("/api/auth/register",{data:{email,password,name:"Test Student"}});
  expect(response.status()).toBe(201);
  expect(await response.json()).toMatchObject({email,role:"student"});
  expect(response.headers()["set-cookie"]).toMatch(/HttpOnly.*SameSite=strict/i);
  return email;
}
async function signInAdmin(api:APIRequestContext) {
  const response=await api.post("/api/auth/login",{data:{email:"administrator@example.test",password}});
  expect(response.ok()).toBe(true);
  expect((await response.json()).role).toBe("admin");
}
function blocked(value:unknown) {
  expect(JSON.stringify(value)).not.toMatch(/acceptedOptions|worked_solution|effective_options|publisher_key|answer_key_source|solutionAssets|\/Users\//);
}

test("student registration without an invite, login, password rotation, profile, logout and role checks",async({request,playwright,baseURL})=>{
  expect((await request.get("/api/questions")).status()).toBe(401);
  expect((await request.post("/api/auth/register",{data:{email:"fake@example.test",password,name:"Fake",role:"admin"}})).status()).toBe(400);
  const email=await createStudent(request);
  expect((await request.post("/api/auth/register",{data:{email,password,name:"Test Student"}})).status()).toBe(409);
  expect((await request.get("/api/admin/review")).status()).toBe(403);
  expect((await request.patch("/api/profile",{data:{name:"Updated Student",dailyGoalMinutes:40}})).ok()).toBe(true);
  expect(await (await request.get("/api/profile")).json()).toEqual({name:"Updated Student",dailyGoalMinutes:40});
  const old=await playwright.request.newContext({baseURL,ignoreHTTPSErrors:true,storageState:await request.storageState(),extraHTTPHeaders:{Origin:baseURL!}});
  try {
    expect((await request.post("/api/auth/password",{data:{oldPassword:password,newPassword:password+"new"}})).ok()).toBe(true);
    expect((await old.get("/api/auth/session")).status()).toBe(401);
  } finally {await old.dispose();}
  expect((await request.post("/api/auth/logout")).ok()).toBe(true);
  expect((await request.get("/api/auth/session")).status()).toBe(401);
  expect((await request.post("/api/auth/login",{data:{email,password}})).status()).toBe(401);
  expect((await request.post("/api/auth/login",{data:{email,password:password+"new"}})).ok()).toBe(true);
  expect((await request.patch("/api/profile",{headers:{Origin:"https://invalid.example"},data:{name:"Blocked"}})).status()).toBe(403);
});

test("catalog covers all sessions and archive filters include review-only items",async({request})=>{
  await createStudent(request);
  expect(await (await request.get("/api/health")).json()).toEqual({database:"ready"});
  expect(await (await request.get("/api/catalog/years")).json()).toHaveLength(27);
  const sessions=await (await request.get("/api/catalog/sessions")).json();
  expect(sessions).toHaveLength(36);
  const pilotPaper=sessions.find((row:{year:number;session:string})=>row.year===2026&&row.session==="re_examination");
  const detail=await (await request.get("/api/catalog/papers/"+pilotPaper._id)).json();
  expect(detail.observed_question_count).toBe(180);
  expect(detail.path).toBeUndefined();
  const archive=await (await request.get("/api/questions?year=2026&session=re_examination&subject=Physics&difficulty=unknown")).json();
  expect(archive.total).toBeGreaterThan(0);
  expect(archive.items.every((q:{difficulty:string;subject:string})=>q.difficulty==="unknown"&&q.subject==="Physics")).toBe(true);
  const known=await (await request.get("/api/questions?verification=official_verified&limit=1")).json();
  expect(known.total).toBe(195);
  const search = await (await request.get("/api/questions?q=galvanometer&subject=Physics")).json();
  expect(search.total).toBeGreaterThan(0);
  const topic=known.items[0];
  if (topic.chapterId && topic.topicId) {
    const response=await request.get("/api/questions",{params:{chapterId:topic.chapterId,topicId:topic.topicId}});
    expect((await response.json()).total).toBeGreaterThan(0);
  }
  const damaged=await request.get(`/api/questions/${pilot}-039`);
  expect(damaged.ok()).toBe(true);
  blocked(await damaged.json());
});

test("image-first browser interaction, protected answers and bookmark / mistake analytics",async({page})=>{
  const api=page.request;
  await createStudent(api);
  const started=await api.post("/api/practice",{data:{year:2026,session:"re_examination",subject:"Physics",limit:45}});
  expect(started.status()).toBe(201);
  const sid=(await started.json()).id;
  const set=await (await api.get("/api/practice/"+sid)).json();
  blocked(set);
  const qid=pilot+"-004";
  const target=set.questions.findIndex((q:{id:string})=>q.id===qid);
  expect(target).toBeGreaterThanOrEqual(0);
  await page.goto("/practice/"+sid);
  await page.getByRole("combobox",{name:"Question"}).selectOption(String(target));
  await expect(page.getByRole("radio",{name:"Option D"})).toBeVisible();
  await expect(page.getByRole("img",{name:/Question image 1/})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Explanation"})).toHaveCount(0);
  const path=`/api/practice/${sid}/questions/${qid}`;
  expect((await api.get(path+"/explanation")).status()).toBe(404);
  const correct=bank.get(qid)!.answer.effective_options;
  const wrong=["A","B","C","D"].find(option=>!correct.includes(option as "A"))!;
  await page.getByRole("radio",{name:"Option "+wrong}).check();
  await page.getByRole("button",{name:"Check answer"}).click();
  await expect(page.getByRole("heading",{name:"Explanation"})).toBeVisible();
  const explanation=await (await api.get(path+"/explanation")).json();
  expect(explanation.acceptedOptions).toEqual(correct);
  expect(explanation.images.length).toBeGreaterThan(0);
  expect((await api.get(explanation.images[0].url)).headers()["content-type"]).toBe("image/png");
  expect((await api.put("/api/bookmarks/"+qid)).ok()).toBe(true);
  expect(await (await api.get("/api/bookmarks")).json()).toHaveLength(1);
  expect(await (await api.get("/api/mistakes")).json()).toHaveLength(1);
  await page.getByRole("button",{name:"End practice"}).click();
  await expect(page.getByRole("status")).toHaveText("Practice complete.");
  expect(await (await api.get("/api/analytics/dashboard")).json()).toMatchObject({
    attempted:0,accuracy:null,openMistakes:0,examCount:0,studyTimeSeconds:0,bySubject:[],byChapter:[],scoreHistory:[],
  });
  expect(await (await api.get("/api/analytics/insights")).json()).toMatchObject({
    days:[],subjects:[],topics:[],difficulties:[],negativeMarks:0,touchedChapters:0,
  });
});

test("attempt snapshot, ownership, no answer leakage, section limits and concurrent submission",async({request,playwright,baseURL})=>{
  await createStudent(request);
  const other=await playwright.request.newContext({baseURL,ignoreHTTPSErrors:true,extraHTTPHeaders:{Origin:baseURL!}});
  try {
    await createStudent(other);
    const prior=await (await request.post("/api/practice",{data:{qid:pilot+"-004",limit:1}})).json();
    expect(await (await other.get("/api/practice/history")).json()).toMatchObject({total:0,items:[]});
    expect((await other.get("/api/practice/"+prior.id)).status()).toBe(404);
    expect((await other.get("/api/practice/"+prior.id+"/analytics")).status()).toBe(404);
    const practiceSet=await (await request.get("/api/practice/"+prior.id)).json();
    const pq=practiceSet.questions[0];
    const pp=`/api/practice/${prior.id}/questions/${pq.id}`;
    await request.post(pp+"/response",{data:{choice:"A"}});
    const {images}=await (await request.get(pp+"/explanation")).json();
    expect(images.length).toBeGreaterThan(0);
    const priorAnalytics="/api/practice/"+prior.id+"/analytics";
    expect((await request.get(priorAnalytics)).status()).toBe(409);
    expect((await request.post("/api/practice/"+prior.id+"/close")).ok()).toBe(true);
    const spec={seed:"historical-v1",quotas:[{id:"biology",count:3,answerLimit:2,filter:{subject:"Biology"}}]};
    const created=await request.post("/api/examinations/papers",{data:spec});
    expect(created.status()).toBe(201);
    const paper=(await created.json()).id;
    expect((await other.post(`/api/examinations/papers/${paper}/start`)).status()).toBe(404);
    const start=await request.post(`/api/examinations/papers/${paper}/start`);
    const {id}=await start.json();
    expect(start.status()).toBe(201);
    const base="/api/attempts/"+id;
    expect((await other.get(base)).status()).toBe(404);
    expect((await other.post(base+"/submit")).status()).toBe(404);
    expect((await other.post(base+"/discard")).status()).toBe(404);
    expect((await request.get(pp+"/explanation")).status()).toBe(423);
    expect((await request.get(priorAnalytics)).status()).toBe(423);
    expect((await request.get(images[0].url)).status()).toBe(423);
    expect((await request.post(pp+"/response",{data:{choice:"B"}})).status()).toBe(423);
    expect((await request.get(base+"/results")).status()).toBe(423);
    const attempt=await (await request.get(base)).json();
    blocked(attempt);
    const qs=attempt.questions as {id:string}[];
    const responsePath=(qid:string)=>base+"/responses/"+qid;
    const correct=bank.get(qs[0].id)!.answer.effective_options[0];
    const next=bank.get(qs[1].id)!.answer.effective_options;
    const wrong=["A","B","C","D"].find(option=>!next.includes(option as "A"))!;
    expect((await other.put(responsePath(qs[0].id),{data:{choice:correct}})).status()).toBe(404);
    expect((await request.put(responsePath(qs[0].id),{data:{choice:correct}})).ok()).toBe(true);
    expect((await request.put(responsePath(qs[1].id),{data:{choice:wrong}})).ok()).toBe(true);
    expect((await request.put(responsePath(qs[2].id),{data:{choice:"A"}})).status()).toBe(409);
    const resumed=await (await request.get(base)).json();
    expect(resumed.choices).toEqual(expect.arrayContaining([{questionId:qs[0].id,choice:correct}]));
    expect((await request.get(`/api/questions/${pq.id}/assets/${images[0].id}`)).status()).toBe(404);
    const submitted=await Promise.all([request.post(base+"/submit"),request.post(base+"/submit")]);
    expect(submitted.every(r=>r.ok())).toBe(true);
    expect(await submitted[0].json()).toEqual(await submitted[1].json());
    expect((await request.put(responsePath(qs[0].id),{data:{choice:"A"}})).status()).toBe(409);
    const report=await (await request.get(base+"/results")).json();
    expect(report).toMatchObject({points:3,maximum:8,answered:2,correct:1});
    expect((await request.post(base+"/discard")).status()).toBe(409);
    expect(await (await request.get("/api/analytics/dashboard")).json()).toMatchObject({
      attempted:2,correct:1,accuracy:0.5,examCount:1,openMistakes:1,scoreHistory:[{id,points:3,maximum:8}],
    });
    expect(await (await request.get("/api/analytics/insights")).json()).toMatchObject({
      subjects:[{label:"Biology",attempted:2,correct:1,points:3}],negativeMarks:-1,
    });
    const asset=report.explanations.flatMap((r:{images:{url:string}[]})=>r.images)[0];
    expect((await request.get(asset.url)).ok()).toBe(true);
    expect((await other.get(asset.url)).status()).toBe(404);
  } finally {await other.dispose();}
});

test("feasibility reports actual historical shortages and never substitutes",async({request})=>{
  await createStudent(request);
  const presets=await (await request.get("/api/examinations/configurations")).json();
  expect(presets.map((p:{durationMinutes:number})=>p.durationMinutes)).toEqual([180,180,200]);
  const {id:_,years:__,reference:___,...standard}=presets[0];
  const report=await (await request.post("/api/examinations/feasibility",{data:{...standard,seed:"audit"}})).json();
  expect(report).toMatchObject({requested:180,feasible:false,totalAvailable:178});
  expect(report.counts.find((q:{id:string})=>q.id==="chemistry").shortage).toBe(2);
  const response=await request.post("/api/examinations/papers",{data:{...standard,seed:"audit"}});
  expect(response.status()).toBe(409);
  expect((await response.json()).error.code).toBe("INSUFFICIENT_POOL");
  const impossible={seed:"strict",answerPolicy:"official-only",quotas:[{id:"chemistry",count:45,
    filter:{subject:"Chemistry",difficulty:"hard"}}]};
  expect((await (await request.post("/api/examinations/feasibility",{data:impossible})).json()).feasible).toBe(false);
});

test("fresh custom mocks prefer different questions while preserving the selected subject",async({request})=>{
  await createStudent(request);
  const spec={fresh:true,seed:"browser-selection",quotas:[{id:"physics",count:5,filter:{subject:"Physics"}}]};
  const seen=new Set<string>();
  for(let run=0;run<2;run++){
    const generated=await request.post("/api/examinations/papers",{data:spec});
    expect(generated.status()).toBe(201);
    const paper=await generated.json();
    const attempt=await request.post("/api/examinations/papers/"+paper.id+"/start");
    expect(attempt.status()).toBe(201);
    const {id}=await attempt.json();
    const {questions}=await (await request.get("/api/attempts/"+id)).json();
    expect(questions).toHaveLength(5);
    for(const question of questions){
      expect(question.subject).toBe("Physics");
      expect(seen.has(question.id)).toBe(false);
      seen.add(question.id);
    }
    expect((await request.post("/api/attempts/"+id+"/submit")).ok()).toBe(true);
  }
});

test("the full practice-ready pool supplies two fresh 180-question mocks and every scoped appearance",async({request})=>{
  await createStudent(request);
  const {available}=await (await request.get("/api/examinations/availability?pool=practice-ready")).json();
  expect(available).toBe([...bank.values()].filter(q=>q.readiness.practice_ready).length);
  expect(available).toBeGreaterThan(6000);
  const quotas=[{id:"physics",count:45,filter:{subject:"Physics"}},{id:"chemistry",count:45,filter:{subject:"Chemistry"}},{id:"biology",count:90,filter:{subject:"Biology"}}];
  const settings={pool:"practice-ready",fresh:true,seed:"same-settings",durationMinutes:180,quotas};
  const previous=new Set<string>();
  for(let run=0;run<2;run++){
    const generated=await request.post("/api/examinations/papers",{data:settings});
    expect(generated.status()).toBe(201);
    const {id:paperId}=await generated.json();
    const {id}=await (await request.post("/api/examinations/papers/"+paperId+"/start")).json();
    const attempt=await (await request.get("/api/attempts/"+id)).json();
    const tally:Record<string,number>={};
    for(const item of attempt.questions){
      expect(previous.has(item.id)).toBe(false);
      previous.add(item.id);
      tally[item.subject]=(tally[item.subject]||0)+1;
    }
    expect(tally).toEqual({Physics:45,Chemistry:45,Biology:90});
    expect((await request.post("/api/attempts/"+id+"/submit")).ok()).toBe(true);
  }
  const topicId="p19-01";
  const {available:scoped}=await (await request.get("/api/examinations/availability?pool=practice-ready&topicId="+topicId)).json();
  expect(scoped).toBeGreaterThan(0);
  const response=await request.post("/api/examinations/papers",{data:{
    ...settings,includeHistoricalRepeats:true,durationMinutes:scoped,
    quotas:[{id:"topic",count:scoped,filter:{topicId}}],
  }});
  expect(response.status()).toBe(201);
  const {id:scopePaper}=await response.json();
  const {id}=await (await request.post("/api/examinations/papers/"+scopePaper+"/start")).json();
  const scopedAttempt=await (await request.get("/api/attempts/"+id)).json();
  expect(scopedAttempt.questions).toHaveLength(scoped);
  expect(new Set(scopedAttempt.questions.map((question:{id:string})=>question.id)).size).toBe(scoped);
  for(const question of scopedAttempt.questions)expect(bank.get(question.id)?.classification.taxon_id).toBe(topicId);
});

test("practice caps new sessions at 180 and reports their full size in history",async({request})=>{
  await createStudent(request);
  const {available,maxQuestions}=await (await request.get("/api/practice/availability")).json();
  expect(available).toBeGreaterThan(6000);
  expect(maxQuestions).toBe(180);
  expect((await request.post("/api/practice",{data:{limit:181}})).status()).toBe(400);
  expect((await request.post("/api/practice",{data:{limit:0}})).status()).toBe(400);
  const started=await request.post("/api/practice",{data:{mode:"timed"}});
  expect(started.status()).toBe(201);
  const {id,count}=await started.json();
  expect(count).toBe(180);
  const practice=await (await request.get("/api/practice/"+id)).json();
  expect(practice.navigation).toHaveLength(count);
  expect(new Set(practice.navigation.map((q:{id:string})=>q.id)).size).toBe(count);
  expect(Date.parse(practice.deadline)-Date.parse(practice.createdAt)).toBe(180*60_000);
  const finalChunk=Math.floor((count-1)/practice.chunkSize);
  const chunkResponse=await request.get("/api/practice/"+id+"/chunks/"+finalChunk);
  expect(chunkResponse.ok()).toBe(true);
  const chunk=await chunkResponse.json();
  expect(chunk.at(-1).id).toBe(practice.navigation.at(-1).id);
  blocked(practice);
  blocked(chunk);
  expect(await (await request.get("/api/practice/history")).json()).toMatchObject({
    total:1,items:[{id,mode:"timed",status:"in-progress",questionCount:180,answered:0}],
  });
  const hard=await request.post("/api/practice",{data:{mode:"timed",difficulty:"hard",limit:180}});
  expect(hard.status()).toBe(201);
  const scoped=await hard.json();
  expect(scoped.count).toBeGreaterThan(0);
  expect(scoped.count).toBeLessThan(180);
  const timed=await (await request.get("/api/practice/"+scoped.id)).json();
  expect(Date.parse(timed.deadline)-Date.parse(timed.createdAt)).toBe(scoped.count*60_000);
  expect((await request.post("/api/practice/"+id+"/close")).ok()).toBe(true);
  const summary=await (await request.get("/api/practice/"+id+"/analytics?outcome=unanswered&page=2")).json();
  expect(summary).toMatchObject({questionCount:180,totals:{correct:0,incorrect:0,ungraded:0,unanswered:180},
    review:{total:180,pageSize:20,items:expect.arrayContaining([{id:practice.navigation[20].id,position:21,
      subject:practice.navigation[20].subject,choice:null,outcome:"unanswered"}])}});
  blocked(summary);
});

test("admin can compare source and add a version without promoting unresolved items",async({request})=>{
  await signInAdmin(request);
  expect((await request.get("/api/admin/assets/health")).ok()).toBe(true);
  const stats=await (await request.get("/api/admin/reports")).json();
  expect(stats.counts.archive).toBe(6547);
  expect(stats.quality).not.toBeNull();
  const path=`/api/admin/questions/${pilot}-039`;
  const baseline=await (await request.get(path)).json();
  expect(baseline.revision).toBe(1);
  expect((await request.get(baseline.sources[0].url)).ok()).toBe(true);
  const approved=await request.patch(path,{data:{action:"approve",revision:1,evidence:"The published source has unresolved corruption."}});
  expect(approved.status()).toBe(409);
  const updated=await request.patch(path,{data:{action:"classification",revision:1,taxonId:null,confidence:0,
    evidence:"Keep this source-corrupted historical entry unclassified."}});
  expect(updated.ok()).toBe(true);
  expect(await updated.json()).toMatchObject({revision:2,mock:false,review:true});
  expect((await request.patch(path,{data:{action:"reject",revision:1,evidence:"Stale edits must fail optimistic concurrency."}})).status()).toBe(409);
});

test("admin revisions cannot rewrite an active exam snapshot",async({request,playwright,baseURL})=>{
  await createStudent(request);
  const admin=await playwright.request.newContext({baseURL,ignoreHTTPSErrors:true,extraHTTPHeaders:{Origin:baseURL!}});
  try {
    await signInAdmin(admin);
    const generated=await request.post("/api/examinations/papers",{data:{seed:"freeze",
      quotas:[{id:"biology",count:1,filter:{subject:"Biology",verification:"official_verified"}}]}});
    expect(generated.status()).toBe(201);
    const paper=(await generated.json()).id;
    const {id}=await (await request.post(`/api/examinations/papers/${paper}/start`)).json();
    const base="/api/attempts/"+id;
    const initial=await (await request.get(base)).json();
    const qid=initial.questions[0].id;
    const path="/api/admin/questions/"+qid;
    const adminRecord=await (await admin.get(path)).json();
    const edit=await admin.patch(path,{data:{action:"classification",revision:adminRecord.revision,
      confidence:0,taxonId:null,evidence:"Confirm that a new taxonomy review keeps active snapshots frozen."}});
    expect(edit.ok()).toBe(true);
    expect(await edit.json()).toMatchObject({mock:false,revision:2});
    expect((await (await request.get(base)).json()).questions).toEqual(initial.questions);
    const correct=bank.get(qid)!.answer.effective_options[0];
    await request.put(base+"/responses/"+qid,{data:{choice:correct}});
    await request.post(base+"/submit");
    expect(await (await request.get(base+"/results")).json()).toMatchObject({points:4,maximum:4});
  } finally {await admin.dispose();}
});
