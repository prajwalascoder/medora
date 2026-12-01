"use client";
import { useEffect, useState, useRef } from "react";
import { brand } from "./brand";
import Link from "next/link";
import { Clock3, Flag, ArrowRight, ChevronLeft } from "lucide-react";
import { api, useData, Load, Notice, Field, readable, type Q } from "./ui/api";
import { Prompt, Picture, MathText, QuestionTools } from "./ui/science";
import { savePack, syncPacks } from "./ui/offline";
import type { Choice } from "../backend/schema";
import type { publicExplanation } from "../backend/questions";
import { practiceLabels, type PracticeMode } from "../shared/practice";
type Solution = ReturnType<typeof publicExplanation>;
export type PlayerData = {
  questions: Q[];
  navigation?: { id: string; subject: string }[];
  chunkSize?: number;
  historical?: boolean;
  mode?: PracticeMode;
  instructions?: string;
  status?: string;
  deadline?: string;
  closedAt?: string | null;
  choices?: { questionId: string; choice: Choice | null }[];
};
export function Explanation({ solution }: { solution: Solution }) {
  return (
    <section className="explanation">
      <h2>Explanation</h2>
      <b>Accepted options {solution.acceptedOptions.join(", ")}</b>
      <p>{readable(solution.verification)}</p>
      {solution.text && <MathText text={solution.text} />}{" "}
      {solution.images.map((a) => (
        <Picture key={a.id} asset={a} label="Worked solution" />
      ))}
      {!solution.text && !solution.images.length && (
        <p>No worked solution is available for this source.</p>
      )}
    </section>
  );
}
export default function StudyPlayer({
  kind,
  sessionId,
}: {
  kind: "practice" | "exam";
  sessionId: string;
}) {
  const exam = kind === "exam",
    base = (exam ? "attempts/" : "practice/") + sessionId,
    { data, error } = useData<PlayerData>(base);
  const [index, setIndex] = useState(0),
    [choices, setChoices] = useState<Record<string, Choice | null>>({}),
    [checked, setChecked] = useState<Record<string, boolean>>({}),
    [visited, setVisited] = useState<number[]>([0]),
    [flags, setFlags] = useState<number[]>([]),
    [solution, setSolution] = useState<Solution>(),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false),
    [ended, setEnded] = useState(false),
    [now, setNow] = useState(Date.now()),
    [jump, setJump] = useState(""),
    [showPalette, setPalette] = useState(false),
    [exitError, setExitError] = useState("");
  const confirm = useRef<HTMLDialogElement>(null),
    exitDialog = useRef<HTMLDialogElement>(null),
    leaving = useRef(false),
    heading = useRef<HTMLHeadingElement>(null),
    focusQuestion = useRef(false),
    storage = "medora-nav-" + sessionId;
  const confirmExit = exam && data?.status === "active";
  useEffect(() => {
    if (!confirmExit) return;
    leaving.current = false;
    const url = location.href;
    if (history.state?.medoraStudyGuard !== sessionId) {
      history.pushState({ ...history.state, medoraStudyGuard: sessionId }, "");
    }
    const onBack = () => {
      if (
        leaving.current ||
        location.href !== url ||
        history.state?.medoraStudyGuard === sessionId
      )
        return;
      // Restore the existing entry so repeated Back actions do not add history entries.
      history.forward();
      confirm.current?.close();
      if (exitDialog.current && !exitDialog.current.open) {
        setExitError("");
        exitDialog.current.showModal();
      }
    };
    addEventListener("popstate", onBack);
    return () => removeEventListener("popstate", onBack);
  }, [confirmExit, sessionId]);
  useEffect(() => {
    if (!data) return;
    setChoices(
      Object.fromEntries(
        (data.choices || []).map((x) => [x.questionId, x.choice]),
      ),
    );
    setChecked(
      Object.fromEntries((data.choices || []).map((x) => [x.questionId, true])),
    );
    try {
      const saved = JSON.parse(sessionStorage.getItem(storage) || "null");
      if (saved) {
        setIndex(
          Math.min(saved.index, (data.navigation || data.questions).length - 1),
        );
        setFlags(saved.flags);
        setVisited(saved.visited);
      } else if (confirmExit && data.choices?.some((entry) => entry.choice)) {
        const answered = new Set(
          data.choices
            .filter((entry) => entry.choice)
            .map((entry) => entry.questionId),
        );
        const unanswered = data.questions.findIndex(
          (item) => !answered.has(item.id),
        );
        if (unanswered >= 0) {
          setIndex(unanswered);
          setVisited(unanswered ? [0, unanswered] : [0]);
        }
      }
    } catch {}
  }, [data, storage, confirmExit]);
  useEffect(() => {
    if (!data?.deadline) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [data?.deadline]);
  const chunkSize = data?.chunkSize;
  const chunk = chunkSize ? Math.floor(index / chunkSize) : 0;
  const page = useData<Q[]>(chunk ? base + "/chunks/" + chunk : null);
  const questions = chunk ? page.data : data?.questions;
  const q = questions?.[chunkSize ? index % chunkSize : index],
    due = data?.deadline
      ? Math.max(0, Math.ceil((Date.parse(data.deadline) - now) / 1000))
      : null,
    active =
      !ended &&
      (exam
        ? data?.status === "active" && due !== 0
        : !data?.closedAt && due !== 0);
  useEffect(() => {
    if (q && focusQuestion.current) {
      focusQuestion.current = false;
      heading.current?.focus();
    }
  }, [q, index]);
  if (!data || !q)
    return (
      <main className="standalone">
        <Load error={error || page.error} />
        {page.error && (
          <button onClick={() => page.refresh()}>Try again</button>
        )}
      </main>
    );
  const list = data.navigation || data.questions,
    start = chunk * (chunkSize || list.length),
    question = q,
    selected = choices[q.id] || null;
  function nav(i: number, nextFlags = flags) {
    setIndex(i);
    setFlags(nextFlags);
    const seen = Array.from(new Set([...visited, i]));
    setVisited(seen);
    try {
      sessionStorage.setItem(
        storage,
        JSON.stringify({ index: i, flags: nextFlags, visited: seen }),
      );
    } catch {}
    setSolution(undefined);
    setMsg("");
    setJump("");
    setPalette(false);
  }
  async function choose(choice: Choice | null) {
    if (busy || !active) return;
    if (exam) {
      const previous = choices[question.id] || null;
      setBusy(true);
      setChoices((p) => ({ ...p, [question.id]: choice }));
      setMsg("Saving response…");
      try {
        await api(base + "/responses/" + question.id, "PUT", { choice });
        if (choice && index < list.length - 1) {
          focusQuestion.current = !exitDialog.current?.open;
          nav(index + 1);
        } else setMsg("Response saved.");
      } catch (e) {
        setChoices((p) => ({ ...p, [question.id]: previous }));
        setMsg(
          (e as Error).message +
            " Your previous response is shown. Select again to retry.",
        );
      } finally {
        setBusy(false);
      }
    } else setChoices((p) => ({ ...p, [question.id]: choice }));
  }
  async function check() {
    setBusy(true);
    try {
      const path = base + "/questions/" + question.id;
      const a = await api<{ choice: Choice; correct: boolean | null }>(
        path + "/response",
        "POST",
        { choice: selected },
      );
      setChoices((p) => ({ ...p, [question.id]: a.choice }));
      setChecked((p) => ({ ...p, [question.id]: true }));
      if (a.correct === null) {
        setMsg("Response saved without a score.");
      } else {
        setSolution(await api<Solution>(path + "/explanation"));
        setMsg(a.correct ? "Correct." : "Incorrect.");
      }
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function finish() {
    setBusy(true);
    try {
      if (!exam) await syncPacks();
      await api(base + (exam ? "/submit" : "/close"), "POST");
      if (exam) leavePage("/results/" + sessionId);
      else {
        setEnded(true);
        setMsg("Practice complete.");
      }
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
      confirm.current?.close();
    }
  }
  const examHome = data.historical ? "/archive" : "/mocks";
  function leavePage(destination: string, returnToPrevious = false) {
    leaving.current = true;
    const guarded = history.state?.medoraStudyGuard === sessionId;
    if (returnToPrevious && guarded && history.length > 2) {
      history.go(-2);
    } else if (guarded) {
      addEventListener("popstate", () => location.replace(destination), {
        once: true,
      });
      history.back();
    } else location.replace(destination);
  }
  function requestExit() {
    if (confirmExit) {
      setExitError("");
      exitDialog.current?.showModal();
    } else leavePage(examHome, true);
  }
  async function discard() {
    setBusy(true);
    setExitError("");
    try {
      await api(base + "/discard", "POST");
      try {
        sessionStorage.removeItem(storage);
      } catch {}
      leavePage(examHome, true);
    } catch (error) {
      setExitError((error as Error).message);
      setBusy(false);
    }
  }
  return (
    <main className="player">
      <header className="player-head">
        {exam ? (
          <button type="button" onClick={requestExit}>
            <ChevronLeft size={16} /> Back
          </button>
        ) : (
          <Link href="/overview" aria-label="Return to overview">
            <img src={brand.icon} width="34" height="34" alt="" /> {brand.name}
          </Link>
        )}
        <span>
          {exam
            ? data.historical
              ? "Past paper"
              : "Mock examination"
            : "Practice session"}
        </span>
        {due !== null && (
          <b>
            <Clock3 size={16} />
            {Math.floor(due / 3600)}:
            {String(Math.floor(due / 60) % 60).padStart(2, "0")}:
            {String(due % 60).padStart(2, "0")}
          </b>
        )}
      </header>
      <div className="player-grid">
        <div>
          <div className="split">
            <div>
              <p className="eyebrow">
                {q.subject} ·{" "}
                {exam
                  ? "Timed examination"
                  : data.mode
                    ? practiceLabels[data.mode]
                    : data.deadline
                      ? practiceLabels.timed
                      : "Practice"}
              </p>
              <h1 ref={heading} tabIndex={-1}>
                Question {index + 1} <small>/ {list.length}</small>
              </h1>
            </div>
            <button
              onClick={() => setPalette(!showPalette)}
              className="palette-toggle"
            >
              Question palette
            </button>
          </div>
          <progress
            max={list.length}
            value={Object.values(choices).filter(Boolean).length}
            aria-label="Response progress"
          />
          <article className="panel">
            <div className="meta">
              {q.examination} {q.year} · {readable(q.session)} · Source question{" "}
              {q.number}
            </div>
            <Prompt q={q} />
            {q.unscored && q.render.mode !== "unavailable" && (
              <p>
                This question is for practice only. Its response does not count
                toward your score.
              </p>
            )}
            <fieldset
              disabled={
                !active ||
                busy ||
                q.render.mode === "unavailable" ||
                (!exam && checked[q.id])
              }
              className="answers"
            >
              <legend>Select an answer</legend>
              {q.render.options.map((o) => (
                <div key={o.label}>
                  <label className={selected === o.label ? "chosen" : ""}>
                    <input
                      type="radio"
                      name={q.id}
                      aria-label={o.accessibleLabel}
                      checked={selected === o.label}
                      onChange={() => void choose(o.label)}
                    />
                    <b>{o.label}</b>
                    <MathText text={o.text || o.accessibleLabel} />
                  </label>
                  {o.images.map((a) => (
                    <Picture key={a.id} asset={a} label={o.accessibleLabel} />
                  ))}
                </div>
              ))}
            </fieldset>
            {!exam &&
              q.render.mode !== "unavailable" &&
              !(q.unscored && checked[q.id]) && (
                <button
                  className="primary"
                  disabled={busy || !selected || (!active && !checked[q.id])}
                  onClick={async () => {
                    if (checked[q.id]) {
                      try {
                        setSolution(
                          await api<Solution>(
                            base + "/questions/" + question.id + "/explanation",
                          ),
                        );
                      } catch (e) {
                        setMsg((e as Error).message);
                      }
                    } else await check();
                  }}
                >
                  {q.unscored
                    ? "Save response"
                    : checked[q.id]
                      ? "View explanation"
                      : "Check answer"}
                </button>
              )}
            {exam && (
              <div className="row">
                <button disabled={busy || !active} onClick={() => choose(null)}>
                  Clear response
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    nav(
                      index,
                      flags.includes(index)
                        ? flags.filter((i) => i !== index)
                        : [...flags, index],
                    )
                  }
                >
                  <Flag size={15} />
                  {flags.includes(index)
                    ? "Remove review mark"
                    : "Mark for review"}
                </button>
              </div>
            )}
            <p role="status">{msg}</p>
            {due === 0 && (
              <Notice>
                {exam
                  ? "Time has expired. Submit to view your server-scored results."
                  : "Practice time has expired. End this session to continue."}
              </Notice>
            )}
            {solution && <Explanation solution={solution} />}
            {!exam && <QuestionTools key={q.id} q={q} />}
          </article>
          <div className="player-actions">
            <button disabled={busy || !index} onClick={() => nav(index - 1)}>
              <ChevronLeft size={16} /> Previous
            </button>
            <button
              className="primary"
              disabled={busy || index === list.length - 1}
              onClick={() => nav(index + 1)}
            >
              Next question
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
        <aside className={"panel palette " + (showPalette ? "show" : "")}>
          <h2>Question navigation</h2>
          {exam && data.instructions && (
            <details>
              <summary>Instructions</summary>
              <p>{data.instructions}</p>
            </details>
          )}
          {chunkSize ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const position = Number(jump);
                if (position >= 1 && position <= list.length) nav(position - 1);
              }}
            >
              <Field name="Question number">
                <input
                  type="number"
                  required
                  min="1"
                  max={list.length}
                  value={jump}
                  onChange={(e) => setJump(e.target.value)}
                  placeholder={String(index + 1)}
                />
              </Field>
              <button disabled={busy}>Go to question</button>
            </form>
          ) : (
            <Field name="Question">
              <select
                disabled={busy}
                value={index}
                onChange={(e) => nav(+e.target.value)}
              >
                {list.map((q, i) => (
                  <option value={i} key={q.id}>
                    {i + 1} · {q.subject}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field name="Subject navigation">
            <select
              value={q.subject}
              disabled={busy}
              onChange={(e) =>
                nav(list.findIndex((x) => x.subject === e.target.value))
              }
            >
              {Array.from(new Set(list.map((x) => x.subject))).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <div className="palette-grid">
            {list
              .slice(start, start + (chunkSize || list.length))
              .map((q, offset) => {
                const i = start + offset;
                const state =
                  (choices[q.id]
                    ? "Answered"
                    : visited.includes(i)
                      ? "Unanswered"
                      : "Not visited") +
                  (flags.includes(i) ? " · marked for review" : "");
                return (
                  <button
                    key={q.id}
                    disabled={busy}
                    aria-label={"Question " + (i + 1) + ", " + state}
                    aria-current={i === index ? "step" : undefined}
                    title={state}
                    onClick={() => nav(i)}
                  >
                    {i + 1}
                    {flags.includes(i)
                      ? "⚑"
                      : choices[q.id]
                        ? "✓"
                        : visited.includes(i)
                          ? "·"
                          : ""}
                  </button>
                );
              })}
          </div>
          <small>✓ Answered · ⚑ Review · dot for visited</small>
          <hr />
          {!exam && !data.deadline && (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await savePack(
                    sessionId,
                    questions!,
                    Object.fromEntries(
                      Object.entries(choices).filter(([id]) => checked[id]),
                    ),
                  );
                  setMsg("Practice materials saved on this device.");
                } catch (e) {
                  setMsg((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {chunkSize
                ? "Save this group for offline practice"
                : "Save for offline practice"}
            </button>
          )}
          {exam && data.status === "submitted" ? (
            <Link href={"/results/" + sessionId}>View results</Link>
          ) : (
            <button
              disabled={busy || ended || (!exam && !!data.closedAt)}
              onClick={() =>
                exam ? confirm.current?.showModal() : void finish()
              }
            >
              {exam ? "Submit examination" : "End practice"}
            </button>
          )}
          {!exam && (
            <p className="row">
              <Link href="/practice-history">Practice History</Link>
              {(ended || data.closedAt || due === 0) && (
                <Link href={"/practice/" + sessionId + "/analytics"}>
                  Review session
                </Link>
              )}
            </p>
          )}
        </aside>
      </div>
      {exam && (
        <dialog
          ref={exitDialog}
          className="test-exit"
          aria-labelledby="test-exit-title"
          onCancel={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <h2 id="test-exit-title">Exit test?</h2>
          <p>Save your answers to resume later. The timer keeps running.</p>
          {exitError && <Notice>{exitError}</Notice>}
          {msg && <p role="status">{msg}</p>}
          <div className="row">
            <button
              autoFocus
              disabled={busy}
              onClick={() => exitDialog.current?.close()}
            >
              Continue test
            </button>
            <button disabled={busy} onClick={() => void discard()}>
              Exit without saving
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => leavePage(examHome, true)}
            >
              Save and exit
            </button>
          </div>
        </dialog>
      )}
      <dialog ref={confirm}>
        <h2>Submit examination?</h2>
        <p>
          {Object.values(choices).filter(Boolean).length} of {list.length}{" "}
          questions answered. Submission closes this attempt.
        </p>
        <div className="row">
          <button onClick={() => confirm.current?.close()}>
            Continue examination
          </button>
          <button className="primary" disabled={busy} onClick={finish}>
            Confirm submission
          </button>
        </div>
      </dialog>
    </main>
  );
}
