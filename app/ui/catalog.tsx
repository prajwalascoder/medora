"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search,
  SlidersHorizontal,
  LibraryBig,
  ArrowRight,
  BookOpen,
  X,
} from "lucide-react";
import {
  api,
  RequestError,
  practice,
  useData,
  Heading,
  Field,
  Select,
  Empty,
  Notice,
  Load,
  query,
  subjects,
  readable,
  type Taxonomy,
  type Catalog,
  type Q,
} from "./api";
import { Prompt, QuestionTools, Picture, MathText } from "./science";
import {
  practiceLabels,
  practiceModes,
  type PracticeMode,
} from "../../shared/practice";
export type Filters = Record<string, string>;
type Paper = {
  _id: string;
  year: number;
  session: string;
  examination: string;
  language: string;
  original_title: string;
  observed_question_count: number;
  subject_boundaries: { subject: string; observed_question_count: number }[];
  answer_key_available: boolean;
  worked_solutions_available: boolean;
};
export function FilterFields({
  v,
  change,
  personal = true,
  showSource = false,
}: {
  v: Filters;
  change: (k: string, v: string) => void;
  personal?: boolean;
  showSource?: boolean;
}) {
  const tax = useData<Taxonomy>("catalog/taxonomy"),
    papers = useData<Paper[]>(v.paperId ? null : "catalog/sessions"),
    catalog = useData<Catalog>("catalog/summary");
  const topics = (tax.data?.topics || []).filter(
    (topic) =>
      (!v.subject || topic.source_subject === v.subject) &&
      (!v.track || topic.subject === v.track || topic.subject === "Biology"),
  );
  const chapterIds = new Set(topics.map((topic) => topic.chapterId));
  const chapters = (tax.data?.chapters || [])
    .filter(
      (chapter) =>
        chapterIds.has(chapter._id) &&
        (!v.grade || chapter.grade === Number(v.grade)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const visibleChapterIds = new Set(chapters.map((chapter) => chapter._id));
  const select = (
    label: string,
    k: string,
    items: (string | [string, string])[],
    all?: string,
  ) => (
    <Select
      key={k}
      label={label}
      value={v[k]}
      items={items}
      onChange={(s) => change(k, s)}
      all={all}
    />
  );
  return (
    <>
      {select("Subject", "subject", subjects)}
      {(!v.subject || v.subject === "Biology") &&
        select("Biology track", "track", ["Botany", "Zoology"])}
      {select("Class", "grade", ["11", "12"])}
      {select(
        "Chapter",
        "chapterId",
        chapters.map((x) => [x._id, x.name]),
      )}
      {select(
        "Topic",
        "topicId",
        topics
          .filter(
            (x) =>
              visibleChapterIds.has(x.chapterId) &&
              (!v.chapterId || x.chapterId === v.chapterId),
          )
          .sort((a, b) => a.topic.localeCompare(b.topic))
          .map((x) => [x.id, x.topic]),
      )}
      {select("Difficulty", "difficulty", [
        "easy",
        "moderate",
        "hard",
        "unknown",
      ])}
      {!v.paperId &&
        select(
          "Year",
          "year",
          Array.from(new Set(papers.data?.map((x) => String(x.year)))),
        )}
      {!v.paperId &&
        select(
          "Session",
          "session",
          Array.from(new Set(papers.data?.map((x) => x.session))),
        )}
      {select(
        "Question type",
        "questionType",
        (catalog.data?.types || []).filter(Boolean),
      )}
      {personal &&
        select("Study history", "activity", [
          "bookmarked",
          "incorrect",
          "unattempted",
          "attempted",
        ])}
      {showSource && select("Source", "source", ["Historical", "Generated"])}
      {(tax.error || papers.error || catalog.error) && (
        <Notice>{tax.error || papers.error || catalog.error}</Notice>
      )}
    </>
  );
}
export function FilterPanel({ children }: { children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        aria-haspopup="dialog"
      >
        <SlidersHorizontal size={16} /> Filters
      </button>
      <dialog
        ref={dialog}
        className="filter-dialog"
        aria-labelledby="library-filter-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="filter-dialog-content">
          <div className="split">
            <h2 id="library-filter-title">Filter questions</h2>
            <button
              type="button"
              aria-label="Close filters"
              onClick={() => dialog.current?.close()}
            >
              <X size={18} />
            </button>
          </div>
          <div className="form-grid">{children}</div>
          <button
            type="button"
            className="primary"
            onClick={() => dialog.current?.close()}
          >
            Apply filters
          </button>
        </div>
      </dialog>
    </>
  );
}
export function Library({
  initial,
  admin = false,
}: {
  initial: Filters;
  admin?: boolean;
}) {
  const [f, setF] = useState<Filters>(initial),
    [page, setPage] = useState(1),
    [text, setText] = useState(initial.q || ""),
    [expanded, setExpanded] = useState(""),
    [starting, setStarting] = useState(false),
    [practiceError, setPracticeError] = useState<{
      qid: string;
      message: string;
      examId?: string;
    }>();
  const {
    source: _source,
    verification: _verification,
    unclassified: _unclassified,
    ...filters
  } = f;
  const list = useData<{ items: Q[]; total: number }>(
    "questions?" + query({ ...filters, page, limit: 12 }),
  );
  const change = (k: string, v: string) => {
    setPage(1);
    setF((p) => ({
      ...p,
      ...(k === "subject"
        ? { track: "", chapterId: "", topicId: "" }
        : k === "grade" || k === "track"
          ? { chapterId: "", topicId: "" }
          : k === "chapterId"
            ? { topicId: "" }
            : {}),
      [k]: v,
    }));
  };
  async function startQuestion(qid: string) {
    setStarting(true);
    setPracticeError(undefined);
    try {
      await practice({ qid, limit: 1 });
    } catch (error) {
      setPracticeError({
        qid,
        message: (error as Error).message,
        examId:
          error instanceof RequestError ? error.details?.examId : undefined,
      });
      setStarting(false);
    }
  }
  return (
    <>
      <Heading
        title="Question Bank"
        description="Explore questions by subject, class, chapter and topic."
      />
      <section className="panel">
        <div className="toolbar">
          <form
            className="search"
            onSubmit={(e) => {
              e.preventDefault();
              change("q", text);
            }}
          >
            <Search size={17} />
            <input
              aria-label="Search question text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Search question text or topic"
            />
            <button>Search</button>
          </form>
          <FilterPanel>
            <FilterFields v={f} change={change} personal={!admin} />
          </FilterPanel>
          <button
            onClick={() => {
              setF({});
              setText("");
              setPage(1);
            }}
          >
            Clear filters
          </button>
        </div>
        <div className="split">
          <b>{list.data?.total.toLocaleString() || "…"} questions</b>
          <Select
            label="Sort"
            all="Most recent"
            value={f.sort}
            onChange={(v) => change("sort", v)}
            items={[
              ["oldest", "Oldest first"],
              ["number", "Question number"],
            ]}
          />
        </div>
        {!list.data ? (
          <Load error={list.error} />
        ) : list.data.items.length === 0 ? (
          <Empty title="No matching questions">
            Try clearing a filter or searching a different term.
          </Empty>
        ) : (
          list.data.items.map((q) => (
            <article className="question-row" key={q.id}>
              <div className="meta">
                <span className="pill">{q.subject}</span>
                {q.classification?.track &&
                  q.classification.track !== q.subject && (
                    <span>{q.classification.track}</span>
                  )}
                {q.classification?.grade && (
                  <span>Class {q.classification.grade}</span>
                )}
                {admin && (
                  <span>
                    {q.examination} {q.year} · {readable(q.session)} · Q
                    {q.number}
                  </span>
                )}
              </div>
              <button
                className="question-title"
                aria-expanded={expanded === q.id}
                onClick={() => setExpanded(expanded === q.id ? "" : q.id)}
              >
                {q.render.text?.slice(0, 175) ||
                  (q.render.mode === "unavailable"
                    ? q.subject + " question " + q.number + " · Unavailable"
                    : q.subject + " question " + q.number + " · View image")}
                <span>{expanded === q.id ? "−" : "+"}</span>
              </button>
              {((q.chapter && q.classification?.status === "classified") ||
                (admin && q.verification)) && (
                <small>
                  {q.classification?.status === "classified" && q.chapter
                    ? [q.chapter, q.topic].filter(Boolean).join(" · ")
                    : q.subject}
                  {admin && q.verification && " · " + readable(q.verification)}
                </small>
              )}
              {expanded === q.id && (
                <div className="question-preview">
                  <Prompt q={q} />
                  {q.render.options.map((o) => (
                    <div key={o.label}>
                      <b>{o.label}</b> <MathText text={o.text || ""} />
                      {o.images.map((a) => (
                        <Picture
                          key={a.id}
                          asset={a}
                          label={"Option " + o.label}
                        />
                      ))}
                    </div>
                  ))}
                  {admin && (
                    <p>
                      Source pages {q.source.pages.join(", ")} ·{" "}
                      {q.source.filename}
                    </p>
                  )}
                  {!admin && (
                    <>
                      <QuestionTools q={q} />
                      {q.practiceReady && (
                        <button
                          disabled={starting}
                          onClick={() => void startQuestion(q.id)}
                        >
                          Practise this question
                        </button>
                      )}
                      {practiceError?.qid === q.id && (
                        <Notice>
                          {practiceError.message}{" "}
                          {practiceError.examId && (
                            <Link href={"/exam/" + practiceError.examId}>
                              Resume examination
                            </Link>
                          )}
                        </Notice>
                      )}
                    </>
                  )}
                </div>
              )}
            </article>
          ))
        )}
        {list.data && (
          <div className="pager">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span>
              Page {page} of {Math.max(1, Math.ceil(list.data.total / 12))}
            </span>
            <button
              disabled={page * 12 >= list.data.total}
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
export function Archive({
  admin = false,
  paperId,
}: {
  admin?: boolean;
  paperId?: string;
}) {
  const router = useRouter();
  const progress = useData<{
    responses: { _id: string; answered: number }[];
    exams: { _id: string; paperIds: string[]; submittedAt: string }[];
  }>(admin ? null : "learning/paper-progress");
  const papers = useData<Paper[]>("catalog/sessions"),
    [f, setF] = useState<Filters>({}),
    [msg, setMsg] = useState(""),
    [starting, setStarting] = useState(false);
  async function openPaper(id: string) {
    setStarting(true);
    setMsg("");
    try {
      const session = await api<{ id: string }>(
        "catalog/papers/" + id + "/attempt?" + query({ subject: f.subject }),
        "POST",
      );
      router.push("/exam/" + session.id);
    } catch (error) {
      setMsg((error as Error).message);
      setStarting(false);
    }
  }
  if (!papers.data) return <Load error={papers.error} />;
  const filterKeys = ["year", "session", "subject"] as const;
  const rows = papers.data.filter(
    (p) =>
      (!paperId || p._id === paperId) &&
      Object.entries(f).every(
        ([k, v]) =>
          !v ||
          (k === "subject"
            ? p.subject_boundaries?.some((s) => s.subject === v)
            : String(p[k as keyof Paper]) === v),
      ),
  );
  return (
    <>
      <Heading
        title="Previous Year Papers"
        description="Browse past papers by year, session and subject."
      />
      {paperId && (
        <p>
          <Link href="/archive">See all past papers</Link>
        </p>
      )}
      <div className="panel form-grid">
        {filterKeys
          .filter((key) => !paperId || key === "subject")
          .map((k) => (
            <Select
              key={k}
              label={k[0].toUpperCase() + k.slice(1)}
              value={f[k]}
              items={
                k === "subject"
                  ? subjects
                  : Array.from(
                      new Set(
                        papers
                          .data!.map((p) => String(p[k] || ""))
                          .filter(Boolean),
                      ),
                    )
              }
              onChange={(v) => setF({ ...f, [k]: v })}
            />
          ))}
      </div>
      <p className="muted">{rows.length} examination sessions</p>
      <div className="archive-grid">
        {rows.map((p) => {
          const sections =
            p.subject_boundaries?.filter(
              (section) => !f.subject || section.subject === f.subject,
            ) ?? [];
          const questionCount = f.subject
            ? sections.reduce(
                (count, section) => count + section.observed_question_count,
                0,
              )
            : p.observed_question_count;
          return (
            <section className="panel paper" key={p._id}>
              <div className="split">
                <div className="icon-block">
                  <LibraryBig />
                </div>
                <span className="pill">{p.year}</span>
              </div>
              <h2>{p.original_title || p.examination + " " + p.year}</h2>
              <p>
                {readable(p.session)} · {p.language || "Language unknown"} ·{" "}
                {questionCount} {f.subject ? f.subject + " " : ""}questions
              </p>
              {!f.subject && (
                <small>
                  {sections
                    .map((s) => s.subject + " " + s.observed_question_count)
                    .join(" · ")}
                </small>
              )}
              <p>
                {p.answer_key_available
                  ? "Publisher key available"
                  : "No recorded key"}{" "}
                ·{" "}
                {p.worked_solutions_available
                  ? "Worked solutions"
                  : "No recorded solutions"}
              </p>
              {!admin && progress.data && (
                <p>
                  {progress.data.responses.find((r) => r._id === p._id)
                    ?.answered || 0}{" "}
                  / {p.observed_question_count} attempted
                  {f.subject ? " across the full paper" : ""} ·{" "}
                  {progress.data.exams
                    .filter((e) => e.paperIds.includes(p._id))
                    .map((e, i) => (
                      <Link key={e._id} href={"/results/" + e._id}>
                        Review attempt {i + 1}{" "}
                      </Link>
                    ))}
                </p>
              )}
              <div className="row">
                <Link
                  className="btn"
                  href={
                    "/library?" + query({ paperId: p._id, subject: f.subject })
                  }
                >
                  Browse
                </Link>
                {!admin && (
                  <button
                    className="primary"
                    disabled={starting}
                    onClick={() => void openPaper(p._id)}
                  >
                    {f.subject
                      ? "Start " + f.subject + " section"
                      : "Start full paper"}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {!rows.length && <Empty title="No matching papers" />}
      {msg && <Notice>{msg}</Notice>}
    </>
  );
}
export function PracticeCentre({ initial }: { initial: Filters }) {
  const [f, setF] = useState<Filters>(initial),
    [mode, setMode] = useState<PracticeMode>(
      initial.activity === "incorrect" ? "mistakes" : "mixed",
    ),
    [countOverride, setCountOverride] = useState<string | null>(null),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false);
  const {
    source,
    activity,
    verification: _verification,
    unclassified: _unclassified,
    limit: _limit,
    ...fields
  } = f;
  const filters: Filters = {
    ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value)),
    ...(mode !== "mistakes" && activity && activity !== "incorrect"
      ? { activity }
      : {}),
    mode,
  };
  const availabilityPath =
    source === "Generated" ? null : "practice/availability?" + query(filters);
  const availability = useData<{
    available: number;
    maxQuestions: number;
    activeExamId: string | null;
  }>(availabilityPath);
  const max = availability.data?.maxQuestions ?? 0;
  const count = availability.data
    ? max
      ? (countOverride ?? String(max))
      : "0"
    : "";
  const size = Number(count);
  const validSize = Number.isInteger(size) && size >= 1 && size <= max;
  const canStart = !busy && !availability.data?.activeExamId && validSize;
  return (
    <>
      <Heading
        title="Practice centre"
        description="Choose a focused question set and review each answer as you go."
      >
        <Link className="btn" href="/practice-history">
          Practice History
        </Link>
      </Heading>
      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!canStart) return;
          setBusy(true);
          setMsg("");
          try {
            await practice({ ...filters, limit: size });
          } catch (e) {
            setMsg((e as Error).message);
            availability.refresh();
            setBusy(false);
          }
        }}
      >
        <div className="section-head">
          <div className="icon-block">
            <BookOpen />
          </div>
          <h2>Configure practice</h2>
        </div>
        <div className="form-grid">
          <Field name="Practice mode">
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as PracticeMode);
                setCountOverride(null);
                setMsg("");
              }}
            >
              {practiceModes.map((x) => (
                <option key={x} value={x}>
                  {practiceLabels[x]}
                </option>
              ))}
            </select>
          </Field>
          {mode === "timed" && (
            <Field name="Time limit (minutes)">
              <input type="number" value={validSize ? size : ""} readOnly />
            </Field>
          )}
          <Field name="Number of questions">
            <input
              type="number"
              min="1"
              max={max || undefined}
              required
              disabled={!max}
              value={count}
              onChange={(e) => setCountOverride(e.target.value)}
            />
          </Field>
          <FilterFields
            showSource
            personal={mode !== "mistakes"}
            v={f.activity === "incorrect" ? { ...f, activity: "" } : f}
            change={(k, v) => {
              if (k === "activity" && v === "incorrect") setMode("mistakes");
              setCountOverride(null);
              setMsg("");
              setF({
                ...f,
                ...(k === "subject"
                  ? { track: "", chapterId: "", topicId: "" }
                  : k === "grade" || k === "track"
                    ? { chapterId: "", topicId: "" }
                    : k === "chapterId"
                      ? { topicId: "" }
                      : {}),
                [k]: k === "activity" && v === "incorrect" ? "" : v,
              });
            }}
          />
        </div>
        {source === "Generated" && (
          <p role="status">Generated questions are unavailable.</p>
        )}
        {availabilityPath &&
          (availability.error ? (
            <Notice>{availability.error}</Notice>
          ) : (
            <p role="status">
              {availability.data
                ? availability.data.available.toLocaleString() +
                  (mode === "mistakes" ||
                  filters.activity === "attempted" ||
                  filters.qid
                    ? " matching questions"
                    : " unanswered questions") +
                  (availability.data.available > max
                    ? " · Up to " + max + " per session"
                    : "")
                : "Checking question availability…"}
            </p>
          ))}
        {availability.data?.activeExamId && (
          <Notice>
            An examination is in progress.{" "}
            <Link href={"/exam/" + availability.data.activeExamId}>
              Resume examination
            </Link>
          </Notice>
        )}
        {msg && <Notice>{msg}</Notice>}
        <button disabled={!canStart} className="primary">
          Start practice <ArrowRight size={16} />
        </button>
      </form>
    </>
  );
}
