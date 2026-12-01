# NEET 2027 project conventions

- Phase 1 is offline Python ingestion. Keep the original PDFs byte-for-byte intact and scan the project recursively for inputs.
- Run commands from the project root. Use the checked-in dependency list and `.venv/bin/python -m pytest`.
- Store one-based source pages and PyMuPDF point coordinates for every crop. Preserve question and option ordering.
- Leave unconfirmed metadata and classifications null. Treat publisher and official answer evidence independently. Use the review queue for incomplete or contradictory content.
- Exclude credentials, original PDFs and generated question content from Git. Review redistributability before sharing publisher material externally.

- Preserve Phase 1 exports during Phase 2. Treat official keys, publisher keys, independent calculations, visual reviews and readiness as separate evidence. Live AI requires approval and positive budget limits.

- Phase 3 serves the private Next.js API from the project root. Use MongoDB transactions for attempt state, scoring, and versioned reviews.
- Return allowlisted student projections and authorize every asset request. Keep archived source records and immutable attempt snapshots server-side.
- Run `npm run typecheck`, `npm test`, and `npm run test:api`. Integration tests use a separate, disposable MongoDB database.

- Phase 4 reads student question data through role-checked projections. Render question segments in source order and enforce explanation access on the server.
- Keep offline packs explicit and account-scoped. Cache only the public offline shell. Keep browser screenshots containing historical source material out of Git.
- Validate browser-facing changes with the production HTTPS Playwright fixture, real historical questions and the supported mobile widths. Distinguish browser emulation from physical installation.
