# Deploy Medora with Vercel and Railway

Vercel serves the Next.js website. Railway runs the Next.js API and validates sessions. Browser requests stay on the Vercel site's `/api` path, which Vercel forwards to Railway. Atlas stores accounts, answers, history and question records. A private S3-compatible bucket stores question crops, diagrams and worked-solution images.

## MongoDB Atlas

1. Select your existing Atlas project and cluster or create a separate project for Medora. Use a dedicated database name such as `neet_prod`.
2. Create a **database user** with `readWrite` on that database only. Use the Atlas Drivers connection string in Railway. Your Atlas account password belongs in the Atlas sign-in page. [Atlas database users](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/)
3. In the project's IP access list, allow Railway's outbound connection and your workstation's temporary IP for the one-time import. If Railway provides a static outbound IP for your service, use it. A Railway public domain is for inbound requests. [Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/) · [Railway outbound IPs](https://docs.railway.com/networking/static-outbound-ips)

## Railway API service

Open the backend service card from the Railway project canvas. Under **Settings → Source**, connect the GitHub repository and leave the root at the directory containing `package.json`. Use Node.js 24 to match the tested runtime. Railpack can detect the build and start scripts automatically. Configure the health-check path as `/api/health` and generate a public HTTPS domain for Vercel to reach. [Railway service source](https://docs.railway.com/services) · [Railpack detection](https://railpack.com/languages/node/) · [Railway health checks](https://docs.railway.com/deployments/healthchecks) · [Railway public networking](https://docs.railway.com/networking/public-networking)

If you need a build override, set it to `npm run build`. With the Railway CLI linked to the project and environment, you can stage it with `railway environment edit --stage --service-config YOUR_SERVICE build.buildCommand "npm run build"`, then review and apply the staged change in Railway. Replace `YOUR_SERVICE` with the backend service name. [Railway CLI environment settings](https://docs.railway.com/cli/environment)

If you need a start override, use the following command.

```sh
npm run start -- --hostname 0.0.0.0 --port "$PORT"
```

Add these values in the Railway service's **Variables** tab. [Railway variables](https://docs.railway.com/variables)

| Variable | Value |
| --- | --- |
| `RAILPACK_NODE_VERSION` | `24` when using Railway's Railpack builder. [Railpack Node.js configuration](https://railpack.com/languages/node/#nodejs) |
| `MONGODB_URI` | Full Atlas Drivers URI with the Medora database user's credentials |
| `MONGODB_DB` | The dedicated database name, for example `neet_prod` |
| `APP_ORIGIN` | The exact public website origin, for example `https://your-site.vercel.app`. Omit the trailing slash |
| `ASSET_DRIVER` | `s3` |
| `S3_BUCKET` | Private bucket name |
| `S3_REGION` | Bucket region or the region specified by your storage provider |
| `S3_ENDPOINT` | S3-compatible API endpoint for providers that accept path-style requests. Leave empty for AWS S3 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Bucket read credentials if using environment variables. Also set `AWS_SESSION_TOKEN` for temporary AWS credentials |
| `NEET_CONFIRMED_EXAM_DATE` | Optional confirmed exam date in `YYYY-MM-DD` format |

The AWS SDK also supports its standard credential provider chain. Use an authenticated identity scoped to read the private bucket at runtime. [AWS SDK credentials](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html)

## Vercel website

Import the same GitHub repository, select **Next.js**, and use the directory containing `package.json`. Select Node.js 24 and use the default Next.js install and build settings. Add this server environment variable to **Production**, then deploy or redeploy. [Vercel project settings](https://vercel.com/docs/project-configuration/project-settings) · [Vercel environment variables](https://vercel.com/docs/environment-variables)

```dotenv
RAILWAY_BACKEND_URL=https://your-service.up.railway.app
```

Use the Railway HTTPS origin without `/api`. Set this variable on Vercel only. With this split, Railway holds the database and bucket credentials. Use a separate Railway service and database for a writable preview, and set that service's `APP_ORIGIN` to the preview's stable website origin. The app uses `APP_ORIGIN` when it validates writes, including sign-in and registration.

## Load question data and assets

Run the one-time import from the original project checkout that has the ignored source exports and `data/assets`. The GitHub deployment contains application code. Atlas receives the reviewed bank through the importer and the bucket receives the authorized images through the upload command. Review the redistribution rights before serving publisher material to students.

The current local manifest references 58,744 objects and the asset directory occupies about 1.3 GB. The upload skips matching objects when rerun, so an interrupted upload can resume.

Create an ignored `.env.atlas` file locally. Include the Atlas and S3 settings listed above. Use an authorized upload identity for this step, with read and write access to the target objects. For AWS S3, the current upload command also needs `s3:ListBucket` on the bucket so its preflight can recognize a missing object. Use a clean shell and verify the target database name before running these commands. [S3 HeadObject permissions](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html)

```sh
node --env-file=.env.atlas --import tsx scripts/database.ts import
ALLOW_ASSET_UPLOAD=yes node --env-file=.env.atlas --import tsx scripts/database.ts assets
node --env-file=.env.atlas --import tsx scripts/database.ts health --all
```

The import creates indexes and loads the reviewed exports. On a fresh import, run the repository's taxonomy and difficulty review scripts in their default dry-run mode if you also want to carry over those later local reviews. The scripts read the local evidence crops. After checking the output, rerun with `--apply`.

```sh
node --env-file=.env.atlas --import tsx scripts/review-archive-taxonomy.ts
node --env-file=.env.atlas --import tsx scripts/review-archive-difficulty.ts
```

For an administrator, set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` temporarily in the private local configuration, then run `node --env-file=.env.atlas --import tsx scripts/database.ts seed` once. Keep real credentials, the historical PDFs and the generated content out of Git.

## Verify after deployment

1. Check `/api/health` on the Railway domain and the Vercel website. The health endpoint verifies database connectivity. The local `health --all` command also checks bucket objects.
2. Register or sign in through the Vercel website. Reload the Overview page and verify the session survives.
3. Open a known image-based question and submit a short practice session. Verify that the image loads and the completed session appears in Practice History after reload.
