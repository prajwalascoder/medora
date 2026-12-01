# Architecture

Phase 1 runs Python, PyMuPDF and Pydantic locally. Inspection records document-level evidence from PDF contents. A layout adapter interprets coordinates, preserving question and solution crop geometry. Per-source checkpoints hold validated JSON and asset references. Reports and session exports derive from checkpoints. The verified subset uses conservative scoring eligibility. The review queue retains source evidence for unresolved items.

The planned private application uses Next.js App Router, TypeScript and Tailwind CSS. KaTeX displays validated transcriptions alongside original visual assets where needed. MongoDB Atlas stores immutable source versions and question records, answer evidence, attempts and student preferences. Use private asset storage keyed by source ID. Scope requests and attempts to the student account.

The future installable PWA will provide an app manifest, service worker and explicit caching for downloaded practice content. Sync attempt events by stable event ID. Keep historical questions and reviewed AI-generated practice items distinguishable in the data model. Derive analytics from versioned scoring events and retain the assessment configuration used for each attempt.

Phase 2 reads the Phase 1 exports as immutable inputs. A canonical record retains the full Phase 1 object and its ID. The versioned transformation history carries the input archive digest, source PDF digest and content hash. The validators check crop geometry, pages, option order, notation and references independently from publisher extraction flags. A positive visual review can admit an image-first question, and source corruption remains visible with the original appearance.

The answer crosswalk resolves official session, booklet code, language, question and the complete choice permutation before using an NTA final or revised key. A match can use the authority booklet or an independently numbered reproduction. Provenance identifies which evidence was used. Explicit disagreement with the solved publisher choice goes to review. Independently calculated answers retain their derivation and source crop.

The classifier combines source subject, distinctive phrases and TF-IDF profile similarity with a versioned curriculum dictionary. Difficulty uses subject-specific heuristic features. Exact matches, reorders, probable textual repeats and numerical-template candidates form clusters that preserve historical appearances. A mock selector consumes the candidate pool and enforces uniqueness by appearance and cluster.

## Phase 3 implementation

Next.js serves a single private App Router application. The route handlers call shared TypeScript services for authentication, catalog search, eligibility, practice, assessments, analytics, reviews and assets. MongoDB stores current question rows, immutable source revisions and assessment snapshots. The native driver uses transactions for scoring, account changes and review revisions. Authenticated asset routes stream verified manifest keys from local disk or a private S3-compatible bucket.

Phase 3 imports the Phase 2.5 canonical bank alongside the source inventory and syllabus export. The Python pipeline remains the producer of evidence, and the application adds incremental reviewer revisions to MongoDB. Question rendering projects answer-free learner data with verified image membership. The same rendering and response API supports the browser players and future PWA clients.

## Phase 4 application layer

Medora provides an authenticated App Router workspace, a standalone exam player and a mobile PWA. The UI uses the existing immutable historical question snapshots and server scoring. Student preferences, practice sessions, review schedules, notes and issues live in MongoDB. Explicit offline practice uses IndexedDB and an allowlisted public service worker. See [frontend architecture](FRONTEND_ARCHITECTURE.md) for routes, trust boundaries and deferred services.
