"use client";
import { useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import {
  useData,
  api,
  Load,
  Heading,
  Field,
  Select,
  Notice,
  Empty,
  query,
  subjects,
  readable,
  type Q,
  type Taxonomy,
} from "./api";
import { Picture, MathText } from "./science";
import type { Canonical } from "../../backend/schema";
type Report = {
  counts: Record<string, number>;
  official: number;
  total: number;
  publisher: number;
  unclassified: number;
  duplicateClusters: number;
  subjects: { _id: string; count: number }[];
  difficulties: { _id: string; count: number }[];
};
type Review = {
  history: { revision: number; createdAt: string; origin: string }[];
  issues: { detail: string; createdAt: string }[];
  id: string;
  revision: number;
  record: Canonical;
  sources: { page: number; kind: string; url: string }[];
};
export function Admin() {
  const r = useData<Report>("admin/reports"),
    [page, setPage] = useState(1),
    [q, setQ] = useState(""),
    [subject, setSubject] = useState(""),
    [scope, setScope] = useState(false);
  const list = useData<{ items: Q[]; total: number }>(
    (scope ? "questions" : "admin/review") +
      "?" +
      query({ q, subject, page, limit: 12 }),
  );
  const s = r.data;
  return (
    <>
      <Heading
        title="Administrator dashboard"
        description="Historical bank readiness, source evidence and editorial review."
      />
      <section className="panel">
        <div className="section-head">
          <ShieldCheck />
          <h2>Collection readiness</h2>
        </div>
        {!s ? (
          <Load error={r.error} />
        ) : (
          <>
            <div className="metrics wrap">
              {Object.entries({
                Canonical: s.total,
                Archive: s.counts.archive,
                Practice: s.counts.practice,
                Mock: s.counts.mock,
                "AI reference": s.counts.ai,
                Official: s.official,
                "Publisher verified": s.publisher,
                Unclassified: s.unclassified,
                Review: s.counts.review,
                "Duplicate clusters": s.duplicateClusters,
              }).map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <b>{v.toLocaleString()}</b>
                </div>
              ))}
            </div>
            <div className="row">
              {[...s.subjects, ...s.difficulties].map((g) => (
                <span className="pill" key={g._id}>
                  {g._id} · {g.count}
                </span>
              ))}
            </div>
          </>
        )}
      </section>
      <section className="panel">
        <h2>Question management</h2>
        <div className="form-grid">
          <Field name="Search questions">
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </Field>
          <Select
            label="Subject"
            items={subjects}
            value={subject}
            onChange={(s) => {
              setSubject(s);
              setPage(1);
            }}
          />
          <Field name="Collection">
            <select
              value={scope ? "all" : "review"}
              onChange={(e) => {
                setScope(e.target.value === "all");
                setPage(1);
              }}
            >
              <option value="review">Review queue</option>
              <option value="all">Full archive</option>
            </select>
          </Field>
        </div>
        {!list.data ? (
          <Load error={list.error} />
        ) : (
          <>
            <p>{list.data.total} matches</p>
            {list.data.items.map((q) => (
              <Link className="line" key={q.id} href={"/admin/review/" + q.id}>
                <span>
                  <b>
                    {q.examination} {q.year} · {q.subject} · Q{q.number}
                  </b>
                  <small>
                    {q.chapter || "Unclassified"} · {readable(q.verification)}
                  </small>
                </span>
                Review →
              </Link>
            ))}
            <div className="pager">
              <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              {page}
              <button
                disabled={page * 12 >= list.data.total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          </>
        )}
      </section>
    </>
  );
}
export function ReviewQuestion({ id }: { id: string }) {
  const r = useData<Review>("admin/questions/" + id),
    tax = useData<Taxonomy>("catalog/taxonomy"),
    [action, setAction] = useState("classification"),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false);
  if (!r.data) return <Load error={r.error} />;
  const { record: q, revision, sources } = r.data;
  return (
    <>
      <Heading
        title="Question review"
        description={
          q.original.examination +
          " " +
          q.original.year +
          " · " +
          q.original.subject +
          " · Question " +
          q.original.question_number
        }
      />
      <div className="two review">
        <section className="panel">
          <h2>Original source</h2>
          <p>
            Pages {q.original.source_page_numbers.join(", ")} ·{" "}
            {q.original.source_pdf.split("/").at(-1)}
          </p>
          {sources
            .filter((x) => ["question", "solution"].includes(x.kind))
            .map((a, i) => (
              <Picture
                asset={a}
                key={i}
                label={"Original " + a.kind + " " + (i + 1)}
              />
            ))}
          {q.original.worked_solution?.text && (
            <details>
              <summary>Extracted worked solution</summary>
              <MathText text={q.original.worked_solution.text} />
            </details>
          )}
          <details>
            <summary>Official and publisher evidence</summary>
            <pre>
              {JSON.stringify(
                {
                  official: q.answer.official,
                  publisher: q.answer.publisher_key,
                },
                null,
                2,
              )}
            </pre>
          </details>
        </section>
        <section className="panel">
          <h2>Structured record</h2>
          <p className="pill">Revision {revision}</p>
          <MathText
            text={q.original.question_content || "No text transcription"}
          />
          {q.original.answer_options.map((o) => (
            <p key={o.label}>
              <b>{o.label}</b> {o.text || "See source image"}
            </p>
          ))}
          <p>
            Recorded answer ·{" "}
            {q.answer.effective_options.join(", ") || "Unknown"} ·{" "}
            {readable(q.answer.status)}
          </p>
          <p>
            {q.classification.chapter || "Unclassified"} ·{" "}
            {q.classification.topic || "No topic"} · {q.difficulty.level}
          </p>
          {Object.entries(q.readiness).map(([k, v]) => (
            <div className="line" key={k}>
              <span>{readable(k)}</span>
              <b>{v ? "Yes" : "No"}</b>
            </div>
          ))}
          <details>
            <summary>Revision history and student reports</summary>
            {r.data.history.map((v) => (
              <p key={v.revision}>
                Revision {v.revision} · {v.origin} ·{" "}
                {new Date(v.createdAt).toLocaleString()}
              </p>
            ))}
            {r.data.issues.map((issue, i) => (
              <p key={i}>
                {issue.detail} ·{" "}
                {new Date(issue.createdAt).toLocaleDateString()}
              </p>
            ))}
          </details>
          <details>
            <summary>Warnings, changes and findings</summary>
            <pre>
              {JSON.stringify(
                {
                  warnings: q.original.extraction_warnings,
                  findings: q.findings,
                  transcription: q.editorial_transcription,
                },
                null,
                2,
              )}
            </pre>
          </details>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              setBusy(true);
              setMsg("");
              try {
                let extra = {};
                if (action === "classification")
                  extra = {
                    taxonId: f.get("taxonId") || null,
                    confidence: Number(f.get("confidence")),
                  };
                if (action === "difficulty")
                  extra = {
                    level: f.get("level"),
                    score:
                      f.get("level") === "unknown"
                        ? null
                        : Number(f.get("score")),
                    confidence: Number(f.get("confidence")),
                  };
                if (action === "transcription") extra = { text: f.get("text") };
                if (action === "verify-answer")
                  extra = { match: JSON.parse(String(f.get("match"))) };
                await api("admin/questions/" + id, "PATCH", {
                  action,
                  revision,
                  evidence: f.get("evidence"),
                  ...extra,
                });
                setMsg("Revision saved.");
                r.refresh();
              } catch (e) {
                setMsg((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <h3>Record a review</h3>
            <Field name="Action">
              <select
                value={action}
                onChange={(e) => setAction(e.target.value)}
              >
                {[
                  "classification",
                  "difficulty",
                  "transcription",
                  "verify-answer",
                  "approve",
                  "reject",
                ].map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </Field>
            {action === "classification" && (
              <Field name="Classification">
                <select
                  name="taxonId"
                  defaultValue={q.classification.taxon_id || ""}
                >
                  <option value="">Unclassified</option>
                  {tax.data?.topics
                    .filter((t) => t.source_subject === q.original.subject)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.topic}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            {action === "difficulty" && (
              <>
                <Field name="Difficulty level">
                  <select name="level" defaultValue={q.difficulty.level}>
                    {["easy", "moderate", "hard", "unknown"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
                <Field name="Difficulty score (0–100)">
                  <input
                    name="score"
                    type="number"
                    min="0"
                    max="100"
                    step=".01"
                    defaultValue={q.difficulty.score ?? ""}
                  />
                </Field>
              </>
            )}
            {["difficulty", "classification"].includes(action) && (
              <Field name="Review confidence">
                <input
                  type="number"
                  name="confidence"
                  required
                  min="0"
                  max="1"
                  step=".01"
                  defaultValue={
                    action === "difficulty"
                      ? q.difficulty.confidence
                      : q.classification.confidence
                  }
                />
              </Field>
            )}
            {action === "transcription" && (
              <Field name="Proposed source transcription">
                <textarea
                  name="text"
                  required
                  defaultValue={q.original.question_content || ""}
                />
              </Field>
            )}
            {action === "verify-answer" && (
              <Field name="Official booklet crosswalk (JSON)">
                <textarea required name="match" />
              </Field>
            )}
            <Field name="Supporting evidence">
              <textarea
                minLength={20}
                maxLength={2000}
                required
                name="evidence"
              />
            </Field>
            <button className="primary" disabled={busy}>
              Save review
            </button>
            {msg && <Notice>{msg}</Notice>}
          </form>
        </section>
      </div>
    </>
  );
}
