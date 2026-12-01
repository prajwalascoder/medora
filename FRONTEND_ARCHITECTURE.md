# Phase 4 frontend architecture

The Next.js App Router checks the HTTP-only session in server components before rendering protected screens. The server checks roles again at each API. The student and admin interfaces share typography, navigation, fields and scientific image components. The exam player uses a separate, distraction-free layout. Failed sessions redirect to the sign-in page with the expiry message. Student registration accepts a name, email address and password.

| Route | Data and actions |
| --- | --- |
| `/` | Sign in and student registration. Signed-in accounts go to their role’s home. |
| `/onboarding`, `/settings` | Student profile, prior scores, targets, schedule, language and password changes. |
| `/overview`, `/analytics` | Submitted mock scores, chapter, subject and difficulty performance, and a link to resume an open test from Overview. |
| `/archive`, `/library` | Paper metadata, direct full-paper starts, archive search, activity filters, pagination and safe source images. |
| `/practice`, `/practice/[sessionId]` | Filtered historical sessions, optional deadline, submit-first feedback, bookmarks, notes, issues and explicit offline packs. |
| `/mocks`, `/exam/[attemptId]`, `/results/[id]` | Live quota checks, server-owned frozen papers, deadline, answer saving, submission, score and item review. |
| `/mistakes`, `/bookmarks`, `/revision` | Owner-scoped source questions, journal, mistake categories, due dates and revision status. |
| `/practice-history` | Private practice history with start times, response totals and links to resume or review sessions. |
| `/practice/[sessionId]/analytics` | Private practice summary, subject performance and answer review with frozen prompts and authorized explanations. |
| `/ai-papers`, `/downloads` | Approved generated count, service availability, practice packs and printable blank OMR. |
| `/admin`, `/admin/review/[id]` | Live readiness and evidence counts, source review, classification, difficulty, proposed transcription and revision-checked decisions. |
| `/offline.html` | Locally saved practice prompts and pending responses on a trusted device. |

## Data flow

The browser fetches paginated lists and the current frozen study session using the same-origin API. Ordinary prompts contain permitted text, figures, original page segments, options and provenance. The server restricts answer keys and explanations to the correct study context. Historical images load on demand. Reliable LaTeX uses KaTeX with trust disabled. Source crops remain available through authorized asset URLs. Incomplete items without an approved crop carry a review message.

Scored choices save immediately. The client displays pending writes and restores the previous selection on error. Reloading reads the server snapshot and saved responses. The local palette stores the current position, visits and review markers for the browser tab. The server owns submission, deadlines, negative marking, de-duplication and the frozen question revisions.

Starting a past paper includes every archived question in source order. The archive's subject filter limits both browsing and timed attempts to the selected subject within that paper. Items without a reliable prompt or answer key are excluded from scoring. The student mock builder uses the full scorable practice bank and defaults to 45 Physics, 45 Chemistry and 90 Biology questions. A specific difficulty, chapter or topic defaults to the matching question count, up to the 200-question limit per mock. Chapter and topic selections can include repeated appearances across exams. The builder starts at one minute per question and lets the student adjust the time. Each generation draws from a new seed and prefers questions outside the student's previous mock.

Timed tests save each selection before advancing. The Back dialog can keep saved progress with the original deadline, discard the attempt and its responses, or return to the test. Practice responses stay available for explanations and practice history.

Practice defaults to the matching count up to 180 questions. Timed Practice allows one minute per question. Mixed Practice and Mistake Revision are untimed. Practice History opens unfinished sessions in the player and finished sessions in Practice analytics.

The learning API adds student-scoped practice history, journal entries, issue reports, archive progress, notebook pagination and historical response aggregates. Writes use existing origin validation and session checks. The source PDF and ingestion exports remain authoritative. Administrative transcription edits create an editorial proposal in a new revision. Existing frozen sessions retain their original display and scoring. Approval still applies the previous evidence and readiness policies.

## Integration boundaries

The future tutor, mixed/generated paper, printable artefact and adaptive recommendation contracts live in `app/ui/contracts.ts`. The current question bank is historical. Advanced tutor and generated-paper controls depend on approved question content and an authorised service. A very-hard classification is unavailable in the imported rubric. PDF redistribution requires explicit rights and an authorised download endpoint. Signed-in users can change their password. Automated recovery requires a recovery channel.

Personal metrics use saved actions. Recorded study time measures closed-session elapsed time and can include idle time. Average exam time per presented item is an aggregate. Exact per-question time-on-task requires additional instrumentation. Topic and syllabus coverage count classified attempted content. The archive can include text or scientific content that still needs review.
