# Phase 3 database schema

The native driver uses a writable MongoDB replica set or Atlas. `npm run db:migrate` creates collections and indexes without rewriting records. UUIDs identify accounts and attempts. Stable publisher IDs identify historical appearances, SHA-256 identifies source papers, and asset IDs derive from normalized relative keys. MongoDB stores operational timestamps as BSON dates.

| Collection | Role and indexes |
| --- | --- |
| `users` | Account, role, password hash, session epoch and transaction fence. Unique email |
| `studentProfiles` | Per-account preferences. Unique user |
| `authSessions` | Hashed token, user and epoch. Expiry TTL and user index |
| `authRateLimits` | Hashed email window and login counter. Expiry TTL |
| `questions` | Current canonical revision, indexed display fields, eligibility, repeat family, and search text. Unique paper and number |
| `questionSources` | Immutable revision provenance, boxes, asset IDs and both answer sources. Unique question and revision |
| `questionVersions` | Immutable full question history. Unique question and revision |
| `examinationPapers` | Source inventory by SHA-256. Examination, year and session index |
| `subjects`, `chapters`, `topics`, `syllabusVersions` | Curriculum catalog. Uniqueness is scoped to syllabus version where applicable |
| `assets` | Relative object key and checksum. Unique key |
| `generatedPapers` | Immutable question and answer snapshots, seed, quotas and scoring rules. Owner and creation time index |
| `examinationAttempts` | Owner, paper, deadline, submission and score. Status can be active, submitted or discarded. Unique owner and paper, at most one active attempt per owner |
| `questionResponses` | Latest exam response or first practice response. Unique owner, session and question |
| `bookmarks` | Unique owner and historical question |
| `mistakeNotebook` | Historical mistakes. Unique owner, session and question |
| `revisionSchedules` | Per-owner next study date following a mistake |
| `studySessions` | Private practice snapshots, optional mode, start time, deadline and completion time. Owner and start time index supports Practice History |
| `aiGenerationJobs` | Reserved durable job collection with status/time index |
| `verificationJobs` | Completed review actions and revision references. Question and time index |
| `auditLogs` | Actor, review action, evidence and revisions. Actor and time index |
| `applicationSettings` | Historical import checkpoint and quality totals |

The importer validates the Phase 2.5 bank with Zod, checks each appearance against the inventory, derives repeat families before filtering and persists versions in transactional batches. Reimporting identical content leaves the revisions unchanged. A changed source import stops for a question with a later administrative revision so the reviewed evidence can be reconciled. Older generated papers keep their original snapshots. The reviewed database has no generated AI question data during Phase 3.
