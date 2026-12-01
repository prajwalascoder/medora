import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { missing, privateHeaders } from "./http";
import type { Asset } from "./questions";

const keyPattern = /^(questions|solutions|diagrams)\/[a-zA-Z0-9_./-]+\.png$/;
export function safeKey(key: string) {
  if (!keyPattern.test(key) || key.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid asset key");
}
export async function localAsset(key: string) {
  safeKey(key);
  const root = await realpath(/* turbopackIgnore: true */ process.env.ASSET_LOCAL_ROOT || "data/assets");
  const file = await realpath(/* turbopackIgnore: true */ resolve(root,key));
  if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) throw new Error("Invalid asset file");
  return file;
}
let s3: S3Client;
function storage() {
  if (!process.env.S3_BUCKET) throw new Error("S3_BUCKET is required");
  s3 ??= new S3Client({region:process.env.S3_REGION || "us-east-1", endpoint:process.env.S3_ENDPOINT || undefined,
    forcePathStyle: Boolean(process.env.S3_ENDPOINT)});
  return {client:s3, Bucket:process.env.S3_BUCKET};
}
export async function streamAsset(asset: Asset) {
  safeKey(asset.key);
  try {
    const headers = {...privateHeaders, "Content-Type":"image/png", "Cross-Origin-Resource-Policy":"same-origin"};
    if (process.env.ASSET_DRIVER === "s3") {
      const {client, Bucket} = storage();
      const result = await client.send(new GetObjectCommand({Bucket, Key:asset.key}));
      if (!result.Body) return missing();
      return new Response(result.Body.transformToWebStream(), {headers});
    }
    const file = await localAsset(asset.key);
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {headers});
  } catch (error) {
    const status = (error as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode;
    if ((error as {code?:string}).code === "ENOENT" || status === 404) return missing();
    throw error;
  }
}
export async function checkAsset(asset: Asset, verifyHash = false) {
  safeKey(asset.key);
  if (process.env.ASSET_DRIVER === "s3") {
    const {client, Bucket} = storage();
    const result = await client.send(new HeadObjectCommand({Bucket, Key:asset.key}));
    return result.Metadata?.sha256 === asset.sha256;
  }
  const file = await localAsset(asset.key);
  if (!verifyHash) return true;
  const checksum = createHash("sha256");
  for await (const chunk of createReadStream(file)) checksum.update(chunk);
  return checksum.digest("hex") === asset.sha256;
}
export async function uploadAsset(asset: Asset) {
  const {client, Bucket} = storage();
  try {
    if (await checkAsset(asset)) return false;
    throw new Error("A private object already exists with different content");
  }
  catch (error) { if ((error as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode !== 404) throw error; }
  const file = await localAsset(asset.key);
  const checksum = createHash("sha256");
  for await (const chunk of createReadStream(file)) checksum.update(chunk);
  if (checksum.digest("hex") !== asset.sha256) throw new Error("Asset digest mismatch");
  await client.send(new PutObjectCommand({Bucket, Key:asset.key, Body:createReadStream(file), ContentType:"image/png",
    ContentLength:(await stat(file)).size, Metadata:{sha256:asset.sha256},IfNoneMatch:"*"}));
  return true;
}
