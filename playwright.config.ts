import { defineConfig } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { config as load } from "dotenv";

load({path:[".env.local",".env"],quiet:true});
const baseURL="https://127.0.0.1:3107";
process.env.NEET_TEST_URI ??= "mongodb://127.0.0.1:27017/neet?replicaSet=neet-local";
process.env.NEET_TEST_DB ??= "neet_phase3_test_"+randomBytes(8).toString("hex");
process.env.NEET_TEST_PASSWORD ??= randomBytes(24).toString("hex");
process.env.NEET_BROWSER_PATH ??= "";

export default defineConfig({
  testDir:"./backend-tests/integration", workers:1, timeout:45_000,
  globalSetup:"./backend-tests/integration-setup.ts",
  use:{baseURL,ignoreHTTPSErrors:true,extraHTTPHeaders:{Origin:baseURL},launchOptions:{args:["--ignore-certificate-errors"],executablePath:process.env.NEET_BROWSER_PATH||undefined}},
  webServer:{command:"npm run build && NODE_ENV=production node backend-tests/https-server.mjs",url:baseURL+"/api/health",
    ignoreHTTPSErrors:true,reuseExistingServer:false,timeout:240_000,env:{
      MONGODB_URI:process.env.NEET_TEST_URI,MONGODB_DB:process.env.NEET_TEST_DB,
      APP_ORIGIN:baseURL,NEXT_DIST_DIR:".next-e2e",ASSET_DRIVER:"local",
    }},
  reporter:[["list"],["json",{outputFile:"test-results/phase3-playwright.json"}]],
});
