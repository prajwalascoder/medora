# NEET 2027 preparation project

Phase 1 inventories the local NEET and AIPMT papers, extracts source-linked records and images, and publishes a question bank and review queue. The pipeline runs on the local filesystem with Python and uses the PDFs already in the project tree.

## Run locally

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m ingestion inspect
.venv/bin/python -m ingestion pilot
.venv/bin/python -m ingestion all --jobs 4
.venv/bin/python -m pytest -q
```

Use Python 3.9 or newer. The archive run always checks the pilot before scheduling other papers. The default crop resolution is 300 DPI. Use `--root` to choose a project directory and `--jobs 1` to run sequentially. A full run reuses current per-PDF checkpoints and existing crops. `--force` rebuilds checkpoints. See `reports/ingestion.log` for source-level progress.

Tests use the original publisher PDFs in `previous year question paper/`. The published-output tests also load the generated reports from a full run.

## Outputs

| Path | Contents |
| --- | --- |
| `reports/source_inventory.csv` and `reports/source_inventory.json` | PDF paths, fingerprints, source metadata, page ranges and layout evidence |
| `reports/coverage_report.csv` | Source processing counts, warnings and documented missing sessions |
| `reports/extraction_errors.csv` and `reports/missing_questions.csv` | Extraction issues and numbered gaps relative to the publisher cover |
| `reports/answer_mismatches.csv` and `reports/duplicate_questions.csv` | Conflicting publisher choices and cross-examination repeat candidates |
| `reports/manual_review_queue.json` and `data/review/manual_review_queue.json` | Unresolved questions, source references and original crop paths |
| `reports/ingestion_summary.json` | Run totals, pilot outcome and session export index |
| `data/processed/index.json` and `data/processed/*.json` | Current index and one JSON export per examination session |
| `data/review/question_bank.json` | Full records for questions that require review |
| `data/question_bank.json` | All extracted records, including review items |
| `data/verified/question_bank.json` | Local scoring-eligible subset with matching publisher evidence |
| `data/assets/` | Ordered source question and solution PNGs, plus graphics, tables and vector notation crops |

Original publisher numbering is the numbering shown in these compilations. A question record embeds one-based pages, bounding boxes in PDF points, source and crop SHA-256 digests, and separately attributed publisher key and solution evidence. The `verification_status` object shows exactly which checks passed.

See [the seven-day roadmap](PLAN.md), [architecture](ARCHITECTURE.md), [task register](TASKS.md) and [quality standard](DATA_QUALITY.md).

## Phase 2 verification and classification

```bash
.venv/bin/python -m phase2
.venv/bin/python -m pytest -q
```

Phase 2 reads the Phase 1 bank and inventory and writes versioned readiness views. The final/revised keys, booklet references, and optional local OCR cache live under `data/phase2_sources/`. The public evidence manifest with source links and SHA-256 hashes is in `phase2/evidence_sources.json`. Use `.venv/bin/python -m phase2.fetch_evidence` to retrieve the pinned PDFs. Run `.venv/bin/python -m phase2.ocr_booklet <booklet.pdf>` on macOS to rebuild an authority scan cache with Apple Vision.

Use `--half-life-years` to configure descriptive recency-weighted frequencies and `--require-official-for-mock` to restrict mock candidates to matched official keys. The default mock policy accepts independently calculated or publisher-consistent answers when the content, syllabus and difficulty checks also pass. Mock assembly must use `phase2.duplicates.select_mock` or honor its unique-ID and cluster constraints.

| Phase 2 output | Contents |
| --- | --- |
| `data/question_bank_canonical.json` | Versioned records with the original record, findings, answer evidence, classification, difficulty, readiness and transformation history |
| `data/question_bank_practice_ready.json` | Questions with usable answers and reliable text or an eligible image-first presentation |
| `data/question_bank_mock_ready.json` | Candidate pool under the configured answer, content, syllabus and difficulty gates |
| `data/question_bank_ai_reference_ready.json` | Machine-readable retrieval subset with reliable content and solution evidence |
| `data/syllabus_taxonomy.json` | Provisional NMC 2026 units and NCERT class, chapter, topic and subtopic crosswalk |
| `data/chapter_weightage.json`, `data/topic_weightage.json` | Observed classified frequencies and recency-weighted shares |
| `reports/phase2_summary.json` | Corpus audit, official evidence inventory, readiness and syllabus coverage |
| `reports/classification_report.csv`, `reports/difficulty_distribution.csv` | Local classification evidence and rubric estimates |
| `reports/syllabus_coverage.csv`, `reports/chapter_coverage.csv`, `reports/historical_trends.csv` | Coverage and trends by year and session |
| `reports/answer_verification.csv`, `reports/duplicate_clusters.json` | Provenance for keys and historical repeat clusters |
| `reports/manual_review_queue.json`, `reports/data_readiness_report.csv` | Current review priorities and eligibility decisions |

The Phase 1 report originally at `reports/manual_review_queue.json` has a byte-for-byte copy at `reports/phase1_manual_review_queue.json`. Its authoritative Phase 1 copy remains at `data/review/manual_review_queue.json`.

AI suggestions are optional reviewer evidence. The default run is local. After approval for a paid run, configure a supported provider, model, credential, maximum request count, USD limit and provider pricing from `.env.example`. Select the provider with `--ai-provider` and explicitly enable live requests with `--allow-live-ai`. Incomplete machine-readable questions stay local. Provider responses are schema-validated and cached, and a suggestion remains a review item.

## Phase 2.5 local bank

Run the audit from the project root after generating the Phase 2 bank.

```sh
.venv/bin/python -m phase25
.venv/bin/python -m phase25.practice
.venv/bin/python -m pytest -q
```

Open [the local image practice preview](http://127.0.0.1:8765) while the preview command is running. The preview binds to loopback, displays the ordered original PNGs and gives learners A–D controls and up to 300% zoom. It serves solution images after submission. Use the practice view for image-based items whose original crops pass the answer-disclosure and option checks.

The new canonical and readiness banks are under `data/phase25/`. Use `image_practice_items.json` for the answer-free learner payload. Keep `image_practice_solutions.json` and the full canonical/readiness banks server-side because they contain accepted options or answer provenance. The preview is for local verification and has no production authentication or attempt persistence.

To reproduce the 2023 main E1 augmentation, run `.venv/bin/python -m phase25.fetch_evidence` and create the OCR sidecar with `.venv/bin/python -m phase2.ocr_booklet data/phase2_sources/phase25/nta-2023-english.pdf` on macOS. The audit can run without the additional authority inputs and records that condition. [NTA 2023 E1 booklet](https://nta.ac.in/Download/ExamPaper/Paper_20231108004734.pdf) · [NTA 2023 final key](https://nta.ac.in/Download/Notice/Notice_20230615172159.pdf)

The [Phase 2.5 summary](reports/phase2_5_summary.json) links the audit figures to the data. See [paper feasibility](reports/paper_generation_feasibility.json) for exact 180-question allocations and [the recovery queue](reports/ai_recovery_queue.json) for estimates. The audit runs offline and dispatches zero AI requests. The separate `MultimodalRecovery` adapter can return a transcription for human review after explicit authorization, with provider credentials, request and price limits. Its output has no publication mechanism.

## Phase 3 private application

Use Node.js 22 or newer and install the locked dependencies with `npm ci`. Start a local MongoDB replica set in one terminal and use a second terminal for setup.

```sh
npm run db:local
test -f .env.local || cp .env.example .env.local
npm run db:migrate
npm run db:import
npm run db:health -- --all --hash
npm run dev -- --hostname 127.0.0.1
```

To create an administrator, set `INITIAL_ADMIN_EMAIL` and a privately chosen `INITIAL_ADMIN_PASSWORD` of at least 12 characters, run `npm run db:seed`, then remove the bootstrap password from the environment. The app is available at [localhost](http://127.0.0.1:3000). Open Practice or Mock Examinations in the student workspace to start a session. The players share the same authenticated API and scientific question renderer.

The local MongoDB process stores its data under `.local/mongo`. With Atlas, set `MONGODB_URI`, `MONGODB_DB` and the HTTPS `APP_ORIGIN`. With private S3-compatible storage, set `ASSET_DRIVER=s3`, bucket settings and credentials through the AWS provider chain. Perform upload only when authorized, with `ALLOW_ASSET_UPLOAD=yes npm run assets:sync`. Run the health check after storage setup.

See the [Vercel and Railway deployment guide](DEPLOYMENT.md) for hosting settings, private cloud storage and the first database import.

Run `npm run typecheck`, `npm test`, and `npm run test:api`. Playwright starts a separate local app and uses a disposable MongoDB database populated from the actual historical export. Install Playwright Chromium with `npx playwright install chromium` or set `NEET_BROWSER_PATH` to an existing compatible Chromium executable.

[API reference](API_REFERENCE.md) · [Database schema](DATABASE_SCHEMA.md) · [Security design](SECURITY_DESIGN.md)

## Medora student application

The Phase 4 website includes private sign-in, onboarding, archive and question search, practice, timed exams, results, personal study tools and administrative evidence review. Open the local app and select **Create an account** to register with a name, email address and password. The administrator uses the seeded credentials described above. This local database currently has no seeded administrator. Set `NEET_CONFIRMED_EXAM_DATE` to an officially confirmed ISO date to enable the dashboard countdown for the matching target year.

On this populated checkout, use two terminals from the project root. Start MongoDB only if its local replica set is stopped.

```sh
npm run db:local
```

```sh
npm ci
npm run db:migrate
npm run db:health
APP_ORIGIN=http://127.0.0.1:3000 npm run dev -- --hostname 127.0.0.1 --port 3000
```

Open [Medora locally](http://127.0.0.1:3000). A fresh database also requires `npm run db:import` using the historical exports described above. For browser tests, install both engines with `npx playwright install chromium webkit` and run `npm run test:api`. The suite builds the production app, uses a disposable local database and starts an HTTPS loopback test server with an ephemeral certificate. It requires the OpenSSL command-line tool.

See [frontend routes and data](FRONTEND_ARCHITECTURE.md), [phone access and installation](PWA_GUIDE.md), [design tokens](DESIGN_SYSTEM.md), [UI components](UI_COMPONENTS.md) and [Phase 4 evidence](reports/phase4_summary.json).
