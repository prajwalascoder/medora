"use client";
import { useState } from "react";
import { brand } from "../brand";
import Link from "next/link";
import { Download, Layers } from "lucide-react";
import {
  api,
  practice,
  useData,
  Load,
  Heading,
  Field,
  Select,
  Empty,
  Notice,
  readable,
  query,
  subjects,
  type Taxonomy,
  type PracticeHistory as HistoryResponse,
  type Catalog,
  type Q,
} from "./api";
import { QuestionTools, Prompt } from "./science";
import { practiceLabels } from "../../shared/practice";
const historyStatus = {
  "in-progress": "In progress",
  completed: "Completed",
  expired: "Time expired",
};
const practiceDate = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

export function PracticeHistory() {
  const [page, setPage] = useState(1);
  const { data, error } = useData<HistoryResponse>(
    "practice/history?page=" + page,
  );
  return (
    <>
      <Heading title="Practice History">
        <Link className="btn" href="/practice">
          Configure practice
        </Link>
      </Heading>
      <section className="panel" aria-label="Practice sessions">
        {!data ? (
          <Load error={error} />
        ) : !data.items.length ? (
          <Empty title="No practice sessions yet" />
        ) : (
          data.items.map((session) => (
            <div className="line practice-history-row" key={session.id}>
              <div>
                <b>
                  {session.mode
                    ? practiceLabels[session.mode]
                    : "Practice session"}
                </b>
                <div className="meta">
                  <time dateTime={session.startedAt}>
                    {practiceDate.format(new Date(session.startedAt))}
                  </time>
                  <span>{historyStatus[session.status]}</span>
                </div>
              </div>
              <div>
                <span>
                  {session.answered} of {session.questionCount} answered
                </span>
                {session.graded > 0 && (
                  <small>
                    {session.correct} of {session.graded} correct
                  </small>
                )}
              </div>
              <Link
                className="btn"
                href={
                  "/practice/" +
                  session.id +
                  (session.status === "in-progress" ? "" : "/analytics")
                }
              >
                {session.status === "in-progress"
                  ? "Resume practice"
                  : "Review session"}
              </Link>
            </div>
          ))
        )}
        {(page > 1 || (data && page * data.pageSize < data.total)) && (
          <div className="pager">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span>Page {page}</span>
            <button
              disabled={!data || page * data.pageSize >= data.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </>
  );
}
type PersonalRow = {
  category?: string;
  occurrences?: number;
  questionId: string;
  subject?: string;
  resolved?: boolean;
  understood?: boolean;
  dueAt?: string;
  reviewedAt?: string;
};
function PersonalQuestion({
  row,
  mode,
  refresh,
}: {
  row: PersonalRow;
  mode: string;
  refresh: () => void;
}) {
  const q = useData<Q>("questions/" + row.questionId),
    [msg, setMsg] = useState(""),
    [expand, setExpand] = useState(false);
  async function patch(value: unknown) {
    try {
      await api("journal/" + row.questionId, "PATCH", value);
      refresh();
      setMsg("Revision updated.");
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  if (!q.data) return <Load error={q.error} />;
  const question = q.data;
  return (
    <article className="question-row">
      <div className="meta">
        {question.examination} {question.year} · Q{question.number} ·{" "}
        {question.subject}
      </div>
      <button className="question-title" onClick={() => setExpand(!expand)}>
        {question.chapter || "Unclassified question"}
        <span>{expand ? "−" : "+"}</span>
      </button>
      <p>
        {question.topic || readable(question.difficulty)}
        {row.dueAt ? " · Due " + new Date(row.dueAt).toLocaleDateString() : ""}
        {row.understood || row.resolved ? " · Understood" : ""}
        {row.category ? " · " + row.category : ""}
        {row.reviewedAt
          ? " · Revised " + new Date(row.reviewedAt).toLocaleDateString()
          : ""}
      </p>
      {expand && (
        <>
          <Prompt q={question} />
          <QuestionTools q={question} />
          <div className="row">
            <button
              onClick={() =>
                practice({ qid: question.id, limit: 1 }).catch((e) =>
                  setMsg(e.message),
                )
              }
            >
              Retry question
            </button>
            <Link
              href={
                "/practice?" +
                (question.chapterId
                  ? "chapterId=" + question.chapterId
                  : "subject=" + question.subject)
              }
            >
              Practise similar
            </Link>
          </div>
          {mode !== "bookmarks" && (
            <>
              <Select
                label="Mistake category"
                value={row.category}
                items={[
                  "Concept gap",
                  "Formula mistake",
                  "Calculation mistake",
                  "Misread question",
                  "Guessing",
                  "Time pressure",
                  "Memory lapse",
                ]}
                onChange={(v) => v && patch({ category: v })}
              />
              <Field name="Schedule revision">
                <input
                  type="date"
                  onChange={(e) =>
                    e.target.value &&
                    patch({ due: e.target.value, understood: false })
                  }
                />
              </Field>
              <button onClick={() => patch({ understood: true })}>
                Mark as understood
              </button>
            </>
          )}
        </>
      )}
      {msg && <Notice>{msg}</Notice>}
    </article>
  );
}
export function Notebook({ mode }: { mode: string }) {
  const [f, setF] = useState<Record<string, string>>({}),
    [page, setPage] = useState(1);
  const data = useData<{ total: number; items: PersonalRow[] }>(
      "learning/notebook/" + mode + "?" + query({ ...f, page }),
    ),
    taxonomy = useData<Taxonomy>("catalog/taxonomy");
  const visible = data.data?.items || [],
    change = (k: string, v: string) => {
      setF({ ...f, [k]: v });
      setPage(1);
    };
  return (
    <>
      <Heading
        title={
          mode === "revision"
            ? "Revision Centre"
            : mode === "bookmarks"
              ? "Bookmarks"
              : "Mistake Notebook"
        }
        description={
          mode === "bookmarks"
            ? "Return to the questions you saved."
            : "Review your previous responses and plan your next revision."
        }
      />
      <section className="panel">
        <div className="split">
          <h2>
            {data.data?.total ?? "…"}{" "}
            {data.data?.total === 1 ? "question" : "questions"}
          </h2>
          {mode !== "bookmarks" && (
            <Select
              label="Revision status"
              items={[
                "Open",
                "Understood",
                ...(mode === "revision" ? ["Due"] : []),
              ]}
              value={f.status}
              onChange={(v) => change("status", v)}
            />
          )}
          <Link
            href={
              "/practice?activity=" +
              (mode === "bookmarks" ? "bookmarked" : "incorrect")
            }
          >
            Configure practice →
          </Link>
          {mode !== "bookmarks" && (
            <Link href="/mocks?mistakes=1">Create mistake-only test →</Link>
          )}
        </div>
        <details>
          <summary>Filter questions</summary>
          <div className="form-grid">
            <Select
              label="Subject"
              items={subjects}
              value={f.subject}
              onChange={(v) => change("subject", v)}
            />
            <Select
              label="Difficulty"
              items={["easy", "moderate", "hard", "unknown"]}
              value={f.difficulty}
              onChange={(v) => change("difficulty", v)}
            />
            <Select
              label="Examination"
              items={["NEET", "AIPMT"]}
              value={f.examination}
              onChange={(v) => change("examination", v)}
            />
            <Select
              label="Chapter"
              items={(taxonomy.data?.chapters || [])
                .filter((c) => !f.subject || c.subject === f.subject)
                .map((c) => [c._id, c.name])}
              value={f.chapterId}
              onChange={(v) => change("chapterId", v)}
            />
            <Select
              label="Topic"
              items={(taxonomy.data?.topics || [])
                .filter((t) => !f.chapterId || t.chapterId === f.chapterId)
                .map((t) => [t.id, t.topic])}
              value={f.topicId}
              onChange={(v) => change("topicId", v)}
            />
            {mode === "mistakes" && (
              <Select
                label="Repeated mistakes"
                items={[["yes", "Repeated only"]]}
                value={f.repeat}
                onChange={(v) => change("repeat", v)}
              />
            )}
          </div>
        </details>
        {!data.data ? (
          <Load error={data.error} />
        ) : visible.length ? (
          visible.map((r) => (
            <PersonalQuestion
              key={r.questionId}
              row={r}
              mode={mode}
              refresh={data.refresh}
            />
          ))
        ) : (
          <Empty title="No questions here yet">
            {mode === "bookmarks"
              ? "Save a question from the library or during practice."
              : "Incorrect responses from submitted examinations and practice will appear here."}
          </Empty>
        )}
        {data.data && data.data.total > 10 && (
          <div className="pager">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            Page {page}
            <button
              disabled={page * 10 >= data.data.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </>
  );
}
export function Resources({ ai = false }: { ai?: boolean }) {
  const stats = useData<Catalog>("catalog/summary");
  return (
    <>
      <Heading
        title={ai ? "AI Model Papers" : "Downloads"}
        description={
          ai
            ? "Original model papers and their verification status."
            : "Manage practice materials for this device."
        }
      />
      <section className="panel">
        <div className="icon-block">{ai ? <Layers /> : <Download />}</div>
        <h2>
          {ai ? "Generated papers await review" : "Saved practice materials"}
        </h2>
        {ai ? (
          <>
            {stats.data ? (
              <p>
                {stats.data.generated} approved generated questions. The
                model-paper generation service is unavailable.
              </p>
            ) : (
              <Load error={stats.error} />
            )}
            <Link href="/mocks">Create a historical mock instead →</Link>
          </>
        ) : (
          <>
            <p>
              Open a practice session and select “Save for offline practice” to
              keep its questions and images on this device.
            </p>
            <a className="btn primary" href="/offline.html">
              Open saved practice
            </a>
            <div className="line">
              <span>Printable papers, answer keys and worked solutions</span>
              <small>No authorised export available</small>
            </div>
            <button onClick={() => window.print()}>
              Print blank OMR sheet
            </button>
            <div className="omr">
              <h1>{brand.name} · Answer sheet</h1>
              {Array.from({ length: 180 }, (_, i) => (
                <span key={i}>{i + 1}.　Ⓐ　Ⓑ　Ⓒ　Ⓓ</span>
              ))}
            </div>
          </>
        )}
      </section>
    </>
  );
}
