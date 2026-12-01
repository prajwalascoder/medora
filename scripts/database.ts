import { config as load } from "dotenv";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { z } from "zod";
import { checkAsset, uploadAsset } from "../backend/assets";
import { createUser, credentials, identity } from "../backend/auth";
import { client, collection, database, migrate } from "../backend/db";
import { importHistorical } from "../backend/import";
import type { Asset } from "../backend/questions";

load({path:[".env.local",".env"],quiet:true});
const operation=process.argv[2];
async function main() {
  if (operation==="migrate") { await migrate(); return {collectionsReady:true}; }
  if (operation==="import") {
    await migrate();
    const result=await importHistorical();
    const reportPath=process.env.IMPORT_REPORT_PATH || "reports/database_import_report.json";
    if (reportPath!=="none") {
      await mkdir("reports",{recursive:true});
      const temporary=reportPath+`.${process.pid}.tmp`;
      await writeFile(temporary,JSON.stringify(result,null,2)+"\n",{mode:0o600,flag:"wx"});
      await rename(temporary,reportPath);
    }
    return result;
  }
  if (operation==="seed") {
    await migrate();
    const input=credentials.parse({email:process.env.INITIAL_ADMIN_EMAIL,password:process.env.INITIAL_ADMIN_PASSWORD});
    return identity(await createUser({...input,name:"Administrator"},"admin"));
  }
  if (operation==="health" || operation==="assets") {
    const db=await database();
    const hello=await db.command({hello:1});
    if (!hello.isWritablePrimary || !(hello.setName || hello.msg==="isdbgrid")) throw new Error("A writable replica set or Atlas deployment is required");
    if (operation==="assets" && (process.env.ASSET_DRIVER!=="s3" || process.env.ALLOW_ASSET_UPLOAD!=="yes"))
      throw new Error("Configure private storage and authorize uploads with ALLOW_ASSET_UPLOAD=yes.");
    const assets=collection<Asset>(db,"assets");
    const count=await assets.countDocuments();
    let checked=0, failed=0, uploaded=0;
    const errors: string[]=[];
    const cursor=assets.find().sort({_id:1}).limit(process.argv.includes("--all") || operation==="assets" ? 0 : 30);
    for await (const asset of cursor) {
      try {
        if (operation==="assets") uploaded+=Number(await uploadAsset(asset));
        else if (!(await checkAsset(asset,process.argv.includes("--hash")))) throw new Error("Asset checksum differs");
      } catch { failed++; if (errors.length<20) errors.push(asset._id); }
      checked++;
    }
    if (!checked || failed) process.exitCode=1;
    return {database:"ready",assets:count,checked,failed,uploaded,failedAssetIds:errors};
  }
  throw new Error("Choose migrate, import, seed, health or assets");
}
try { console.log(JSON.stringify(await main(),null,2)); }
catch (error) {
  if (error instanceof z.ZodError) console.error(error.issues.slice(0,12).map(({path,message})=>({path,message})));
  else {
    const err=error as Error;
    console.error(process.env.NODE_ENV==="production" ? "Database operation failed" : err.message);
  }
  process.exitCode=1;
} finally {
  if (process.env.MONGODB_URI) await (await client()).close().catch(()=>{});
}
