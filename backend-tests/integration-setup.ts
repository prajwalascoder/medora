import { createUser } from "../backend/auth";
import { client, database, migrate } from "../backend/db";
import { importHistorical } from "../backend/import";
import { mkdir, writeFile } from "node:fs/promises";
import { expect } from "@playwright/test";

export default async function setup() {
  process.env.MONGODB_URI=process.env.NEET_TEST_URI;
  process.env.MONGODB_DB=process.env.NEET_TEST_DB;
  if (!/^neet_phase3_test_[a-f0-9]{16}$/.test(process.env.MONGODB_DB||"")) throw new Error("A separate test database is required");
  await migrate();
  const first=await importHistorical();
  const repeat=await importHistorical();
  expect(first.stats.inserted).toBe(6547);
  expect(repeat.stats).toEqual({inserted:0,updated:0,unchanged:6547});
  expect(first.versionCount).toBe(6547);
  expect(repeat.versionCount).toBe(first.versionCount);
  await createUser({email:"administrator@example.test",password:process.env.NEET_TEST_PASSWORD!,name:"Test Administrator"},"admin");
  await mkdir("test-results",{recursive:true});
  await writeFile("test-results/phase3-isolated-import.json",JSON.stringify({first,repeat},null,2));
  return async()=>{
    await (await database()).dropDatabase();
    await (await client()).close();
  };
}
