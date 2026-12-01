import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import type { ClientSession } from "mongodb";
import { collection, database, hash, transaction } from "./db";
import { fail } from "./http";

const derive = promisify(scrypt), sevenDays=7*24*60*60;
export const cookie = "neet_session";
export const credentials = z.object({email:z.email().max(254).transform(s=>s.trim().toLowerCase()),password:z.string().min(12).max(128)}).strict();
export const registration = credentials.extend({
  name:z.string().trim().min(1).max(80),
  // Accept the field from older clients while they migrate to the new form.
  invite:z.string().max(256).optional(),
});
export const profileSchema = z.object({name:z.string().trim().min(1).max(80), targetYear:z.number().int().min(2026).max(2040).optional(),
  targetScore:z.number().int().min(1).max(720).optional(), previousScore:z.number().int().min(0).max(720).nullable().optional(),
  priorMarks:z.object({Physics:z.number().int().min(-45).max(180).nullable(),Chemistry:z.number().int().min(-45).max(180).nullable(),Biology:z.number().int().min(-90).max(360).nullable()}).optional(),
  strong:z.array(z.enum(["Physics","Chemistry","Biology"])).max(3).optional(), weak:z.array(z.enum(["Physics","Chemistry","Biology"])).max(3).optional(),
  schedule:z.enum(["Flexible","Morning","Afternoon","Evening"]).optional(),language:z.string().min(1).max(40).optional(),
  dailyQuestions:z.number().int().min(1).max(200).optional(), dailyGoalMinutes:z.number().int().min(5).max(720).optional()}).strict();
export type User = {_id:string; email:string; password:string; role:"student"|"admin"; authEpoch:number; fence:number; createdAt:Date};
type LoginSession = {_id:string; userId:string; authEpoch:number; expiresAt:Date};

async function passwordHash(password:string,salt=randomBytes(16).toString("hex")) {
  return salt + ":" + (await derive(password,salt,64) as Buffer).toString("hex");
}
const constant = (a:string,b:string) => timingSafeEqual(Buffer.from(hash(a),"hex"),Buffer.from(hash(b),"hex"));
const fakeHash = "00000000000000000000000000000000:" + "0".repeat(128);
export async function createUser(input: z.infer<typeof credentials> & {name:string}, role: User["role"]) {
  const db=await database();
  const record:User = {_id:randomUUID(),email:input.email,password:await passwordHash(input.password),role,
    authEpoch:0,fence:0,createdAt:new Date()};
  try {
    await transaction(async session=>{
      await collection<User>(db,"users").insertOne(record,{session});
      await collection<{_id:string;userId:string;name:string}>(db,"studentProfiles")
        .insertOne({_id:record._id,userId:record._id,name:input.name},{session});
    });
  } catch (error) {
    if ((error as {code?:number}).code===11000) fail(409,"ACCOUNT_EXISTS","Account already exists.");
    throw error;
  }
  return record;
}
export async function register(input:z.infer<typeof registration>) {
  return createUser(input,"student");
}
export async function login(input:z.infer<typeof credentials>) {
  const db=await database();
  const limits=collection<{_id:string; count:number; expiresAt:Date}>(db,"authRateLimits");
  const window=Math.floor(Date.now()/900_000);
  const limitId=hash(`${input.email}:${window}`);
  const rate=await limits.findOneAndUpdate({_id:limitId},{$inc:{count:1},$setOnInsert:{expiresAt:new Date((window+1)*900_000)}},
    {upsert:true,returnDocument:"after"});
  if (rate && rate.count>10) fail(429,"RATE_LIMITED","Try again later.");
  const user=await collection<User>(db,"users").findOne({email:input.email});
  const stored=user?.password||fakeHash;
  if (!constant(await passwordHash(input.password,stored.split(":")[0]),stored) || !user)
    fail(401,"BAD_CREDENTIALS","Invalid email or password.");
  await limits.deleteOne({_id:limitId});
  return user;
}
export async function issue(user:User) {
  const token=randomBytes(32).toString("base64url");
  await collection<LoginSession>(await database(),"authSessions").insertOne({
    _id:hash(token),userId:user._id,authEpoch:user.authEpoch,expiresAt:new Date(Date.now()+sevenDays*1000),
  });
  return token;
}
export const cookieOptions = (maxAge=sevenDays) => ({httpOnly:true,sameSite:"strict" as const,path:"/",
  secure:process.env.NODE_ENV==="production",maxAge});
export async function current(token:string|undefined) {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) fail(401,"SIGN_IN_REQUIRED","Sign in to continue.");
  const db=await database();
  const sid=hash(token);
  const session=await collection<LoginSession>(db,"authSessions").findOne({_id:sid,expiresAt:{$gt:new Date()}});
  if (!session) fail(401,"SIGN_IN_REQUIRED","Sign in to continue.");
  const user=await collection<User>(db,"users").findOne({_id:session.userId,authEpoch:session.authEpoch});
  if (!user) fail(401,"SIGN_IN_REQUIRED","Sign in to continue.");
  return {user,sid};
}
export async function logout(sid:string) {
  await collection<LoginSession>(await database(),"authSessions").deleteOne({_id:sid});
}
export async function replacePassword(user:User, oldPassword:string,newPassword:string) {
  if (!constant(await passwordHash(oldPassword,user.password.split(":")[0]),user.password))
    fail(401,"BAD_CREDENTIALS","Invalid password.");
  const password=await passwordHash(newPassword);
  const db=await database();
  return transaction(async session=>{
    const revised=await collection<User>(db,"users").findOneAndUpdate({_id:user._id,authEpoch:user.authEpoch},
      {$set:{password},$inc:{authEpoch:1}}, {session,returnDocument:"after"});
    if (!revised) fail(409,"SESSION_CHANGED","Sign in again.");
    await collection<LoginSession>(db,"authSessions").deleteMany({userId:user._id},{session});
    return revised;
  });
}
export async function lockStudent(user:User,session:ClientSession) {
  const result=await collection<User>(await database(),"users").updateOne({_id:user._id,authEpoch:user.authEpoch},
    {$inc:{fence:1}},{session});
  if (!result.matchedCount) fail(401,"SIGN_IN_REQUIRED","Sign in to continue.");
}
export const identity = (user:User) => ({id:user._id,email:user.email,role:user.role});
