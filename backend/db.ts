import { MongoClient, type ClientSession, type Document } from "mongodb";
import { createHash } from "node:crypto";

let connection: Promise<MongoClient> | undefined;
export async function client() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required");
  connection ??= new MongoClient(uri, {serverSelectionTimeoutMS: 5000}).connect().catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}
export async function database() {
  return (await client()).db(process.env.MONGODB_DB || "neet");
}
export async function transaction<T>(work: (session: ClientSession) => Promise<T>) {
  return (await client()).withSession(session =>
    session.withTransaction(() => work(session), {readPreference: "primary", readConcern: {level:"snapshot"},
      writeConcern: {w:"majority"}}));
}
export const hash = (input: string | Buffer) => createHash("sha256").update(input).digest("hex");
export function collection<T extends Document>(db: Awaited<ReturnType<typeof database>>, name: string) {
  return db.collection<T>(name);
}
export const keys: Record<string, import("mongodb").IndexDescription[]> = {
  users: [{key:{email:1},unique:true}], studentProfiles: [{key:{userId:1},unique:true}],
  authSessions: [{key:{expiresAt:1},expireAfterSeconds:0},{key:{userId:1}}], authRateLimits: [{key:{expiresAt:1},expireAfterSeconds:0}],
  questions: [
    {key:{paperId:1,number:1},unique:true}, {key:{archive:1,year:-1,session:1}},
    {key:{mock:1,subject:1,difficulty:1,verification:1}},
    {key:{practice:1,subject:1,chapterId:1,topicId:1}}, {key:{ai:1,subject:1}},
    {key:{review:1,year:-1}}, {key:{search:"text"},default_language:"none"}
  ],
  questionSources: [{key:{questionId:1,revision:1},unique:true},{key:{paperId:1}}],
  questionVersions: [{key:{questionId:1,revision:1},unique:true}], assets: [{key:{key:1},unique:true}],
  examinationPapers: [{key:{examination:1,year:-1,session:1}}],
  subjects: [{key:{name:1},unique:true}], chapters: [{key:{syllabusId:1,subject:1,name:1,grade:1},unique:true}],
  topics: [{key:{syllabusId:1,id:1},unique:true}, {key:{chapterId:1}}], syllabusVersions: [{key:{version:1},unique:true}],
  generatedPapers: [{key:{userId:1,createdAt:-1}}],
  examinationAttempts: [{key:{userId:1,submittedAt:-1}},{key:{userId:1,paperId:1},unique:true},
    {key:{userId:1,status:1},unique:true,partialFilterExpression:{status:"active"}}],
  questionResponses: [{key:{userId:1,attemptId:1,questionId:1},unique:true}],
  bookmarks: [{key:{userId:1,questionId:1},unique:true}], mistakeNotebook: [{key:{userId:1,updatedAt:-1}},
    {key:{userId:1,source:1,questionId:1},unique:true}],
  questionJournal:[{key:{userId:1,questionId:1},unique:true}],questionIssues:[{key:{questionId:1,createdAt:-1}}],
  revisionSchedules: [{key:{userId:1,dueAt:1}}],
  studySessions: [{key:{userId:1,createdAt:-1}}],
  studySessionChunks: [],
  aiGenerationJobs: [{key:{status:1,createdAt:1}}], verificationJobs: [{key:{questionId:1,createdAt:-1}}],
  auditLogs: [{key:{actorId:1,createdAt:-1}}], applicationSettings: [],
};

export async function migrate() {
  const db = await database();
  for (const [name, indexes] of Object.entries(keys)) {
    try { await db.createCollection(name); }
    catch (error) { if ((error as {code?:number}).code !== 48) throw error; }
    if (indexes.length) await db.collection(name).createIndexes(indexes);
  }
}
