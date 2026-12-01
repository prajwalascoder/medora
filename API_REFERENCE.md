# Phase 3 API reference

All paths are relative to `/api`. Send JSON bodies with `Content-Type: application/json`. State-changing requests must include the configured `Origin`, which same-origin browsers send automatically. Sign-in and registration set the session cookie. Success responses use JSON except for PNG assets. A failure returns an `error` object with `code`, `message`, and optional `details`. Private responses use `Cache-Control: private, no-store`.

## Auth and catalog

| Method | Path | Inputs and response |
| --- | --- | --- |
| GET | `/health` | Writable MongoDB replica-set or Atlas status |
| POST | `/auth/register` | `email`, `password`, `name`. Creates a student |
| POST | `/auth/login` | `email`, `password`. Returns account ID, email and role |
| POST | `/auth/logout` | Revokes the current session |
| GET | `/auth/session` | Current account identity |
| POST | `/auth/password` | `oldPassword`, `newPassword`. Revokes previous sessions |
| GET, PATCH | `/profile` | Reads or updates `name` and optional `dailyGoalMinutes` |
| GET | `/catalog/years` | Distinct historical years |
| GET | `/catalog/sessions` | Historical papers, optionally filtered by `year` and `examination` |
| GET | `/catalog/papers/{paperId}` | Inventory and subject boundaries for a paper |
| GET | `/catalog/taxonomy` | Subject, chapter and topic IDs for filters |
| GET | `/questions`, `/questions/{questionId}` | Archive page or answer-free question |
| GET | `/questions/{questionId}/assets/{assetId}` | One authorized prompt image |

Question filtering accepts `year`, `session`, `examination`, `paperId`, `subject`, `grade`, `chapterId`, `topicId`, `difficulty`, `verification`, `q`, `page` and `limit`. The topic filter uses the topic's logical `id`. Archive lists include classification status, class and track from the current revision. The archive includes unclassified and unknown-difficulty items. Keyword search uses indexed tokens from available text and topic labels. Archive render modes are `text`, `hybrid`, `image-first`, and `unavailable` for held crops. Each option has an independent accessible label. Only approved visual assets get learner URLs. LaTeX appears when a source revision contains a transcription.

## Student practice and analytics

| Method | Path | Inputs and response |
| --- | --- | --- |
| GET | `/practice/availability` | Returns the matching count, `maxQuestions` capped at 180 and the active examination ID if present |
| POST | `/practice` | Creates a filtered, frozen set of up to 180 questions. `mode` is `mixed`, `timed` or `mistakes`. Timed sets allow one minute per selected question. Mistake revision draws from open mistakes |
| GET | `/practice/history` | Private session history, paginated with `page`. Returns mode, start date, status, question count and response totals |
| POST | `/catalog/papers/{paperId}/practice` | Creates a practice session with every archived question from the selected paper in source order |
| GET | `/practice/{sessionId}` | Questions and saved choices. Large sessions include the first group, a navigation list and `chunkSize`. An archived item can carry `unscored: true` |
| GET | `/practice/{sessionId}/analytics` | Counts, elapsed time, subject breakdown and paginated response review for a completed or expired session. Accepts `page` and optional `outcome` |
| GET | `/practice/{sessionId}/chunks/{chunk}` | Questions in a zero-based group of a large practice session |
| GET | `/practice/{sessionId}/questions/{questionId}` | Frozen practice prompt for answer review |
| POST | `/practice/{sessionId}/questions/{questionId}/response` | `choice` A–D. Persists the first response and correctness |
| GET | `/practice/{sessionId}/questions/{questionId}/explanation` | Accepted choices, verification status and source solution after answering |
| GET | `/practice/{sessionId}/questions/{questionId}/assets/{assetId}` | Practice prompt or unlocked solution crop |
| POST | `/practice/{sessionId}/close` | Ends the session and records elapsed time |
| GET | `/bookmarks` | Saved historical question IDs |
| PUT, DELETE | `/bookmarks/{questionId}` | Save or remove a bookmark |
| GET | `/mistakes` | Recent recorded mistakes |
| GET | `/analytics/dashboard` | Accuracy, elapsed time, open mistakes and score history from submitted mock examinations |
| GET | `/analytics/subjects`, `/analytics/chapters`, `/analytics/scores`, `/analytics/insights` | Focused views of submitted mock performance |

## Student examinations

| Method | Path | Inputs and response |
| --- | --- | --- |
| GET | `/examinations/configurations` | Historical template definitions |
| GET | `/examinations/availability` | Scorable records (`available`) and distinct question families (`distinctFamilies`) matching the selected pool and filters |
| POST | `/examinations/feasibility` | Exam configuration. Returns actual allocated, available and missing slots |
| POST | `/examinations/papers` | Same configuration. Creates an immutable paper or returns 409 with shortages |
| POST | `/examinations/papers/{paperId}/start` | Starts or returns the owned attempt and server deadline |
| POST | `/catalog/papers/{paperId}/attempt` | Starts or resumes a past paper in source order. An optional `subject` query parameter selects all archived questions for that subject |
| GET | `/attempts/{attemptId}` | Resume questions, time and saved choices |
| PUT | `/attempts/{attemptId}/responses/{questionId}` | `choice` A–D or null. Enforces section and deadline limits |
| POST | `/attempts/{attemptId}/submit` | Finalizes scoring once and returns submission receipt |
| POST | `/attempts/{attemptId}/discard` | Closes an owned, unsubmitted attempt and removes its responses. Repeating the discard returns the same status |
| GET | `/attempts/{attemptId}/results` | Score, outcomes, answer evidence status and explanations |
| GET | `/attempts/{attemptId}/assets/{assetId}` | Scoped prompt or unlocked solution crop |

A custom configuration has `seed`, `quotas`, optional `durationMinutes`, optional `scoring`, and `answerPolicy` of `eligible` or `official-only`. Pass `fresh: true` to use a new server seed and prefer question families outside the student's previous custom mock. Each quota has `id`, `count`, a `filter` and an optional `answerLimit`. Filters support archive criteria and the Botany or Zoology `track`. The API reports shortages without substituting records.

The student mock builder sends `pool: "practice-ready"` to use the full scorable bank. API requests that omit the pool use `"curated"`. Chapter and topic mocks use `includeHistoricalRepeats: true` to make every matching archived appearance available as a distinct question ID.

The full past-paper session uses Medora scoring of +4 and −1 across scorable items. Unscored items remain in source order and contribute zero to both the score and its maximum. Recorded practice responses to those items return `correct: null`.

## Administration

| Method | Path | Inputs and response |
| --- | --- | --- |
| GET | `/admin/sources` | Publisher source inventory |
| GET | `/admin/review` | Paginated work queue with the archive filters |
| GET | `/admin/questions/{questionId}` | Complete evidence, revision and original comparison crops |
| PATCH | `/admin/questions/{questionId}` | `action`, expected `revision`, `evidence` and action-specific fields |
| GET | `/admin/questions/{questionId}/assets/{assetId}` | Original review crop |
| GET | `/admin/reports` | Import and data quality aggregates, live readiness and answer counts |
| GET | `/admin/assets/health` | Protected sample check |
| GET | `/admin/ai-references` | Eligible reliable reference text and solution |

Review actions include `classification` with `taxonId` and `confidence`, `verify-answer` with an official booklet crosswalk in `match`, and `approve` or `reject`. Every revision records the reviewer and evidence. A stale revision returns 409. Blocking or quarantined evidence prevents approval. Archived verification evidence remains available to administrators.
