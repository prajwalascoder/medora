"use client";
import { useState } from "react";
import Link from "next/link";
import { useData, Heading, Load, Select, type Q } from "./api";
import { Prompt, QuestionTools } from "./science";
import { Explanation, type PlayerData } from "../study-player";
type Result = Awaited<ReturnType<typeof import("../../backend/study").results>>;
export default function Results({ id }: { id: string }) {
  const r = useData<Result>("attempts/" + id + "/results"),
    attempt = useData<PlayerData>("attempts/" + id),
    [which, setWhich] = useState(""),
    [open, setOpen] = useState("");
  if (!r.data || !attempt.data)
    return <Load error={r.error || attempt.error} />;
  const result = r.data,
    qs = new Map(attempt.data.questions.map((q) => [q.id, q])),
    out = result.outcomes || [],
    unscored = out.filter((row) => row.unscored).length,
    score = result.points || 0,
    marked = result.answered || 0,
    unanswered = out.length - marked - unscored,
    correct = result.correct || 0,
    sec = Math.max(
      0,
      Math.round(
        (Math.min(+new Date(result.deadline), +new Date(result.submittedAt!)) -
          +new Date(result.startedAt)) /
          1000,
      ),
    );
  const groups = (key: "subject" | "chapter" | "difficulty") =>
    Array.from(
      out
        .filter((row) => !row.unscored)
        .reduce((map, row) => {
          const k =
            (key === "difficulty"
              ? qs.get(row.questionId)?.difficulty
              : row[key]) || "Unclassified";
          map.set(k, (map.get(k) || 0) + row.points);
          return map;
        }, new Map<string, number>()),
    );
  return (
    <>
      <Heading
        title="Examination results"
        description="Your submitted paper and server-calculated marks."
      />
      <section className="hero">
        <div>
          <span className="hero-tag">Final score</span>
          <h2>
            {score} / {result.maximum}
          </h2>
          <p>
            {correct} correct · {marked - correct} incorrect · {unanswered}{" "}
            unanswered{unscored > 0 && " · " + unscored + " unscored"}
          </p>
          {unscored > 0 && (
            <p>
              The score covers questions with a reliable prompt and answer key.
            </p>
          )}
        </div>
        <img className="hero-plate" src="/brand/anatomy.png" alt="" />
      </section>
      <div className="metrics">
        {[
          [
            "Accuracy",
            marked ? Math.round((correct / marked) * 100) + "%" : "—",
          ],
          [
            "Negative marks",
            out.reduce((n, o) => n + Math.min(0, o.points), 0),
          ],
          ["Elapsed time", sec + " s"],
          ["Time per presented question", Math.round(sec / out.length) + " s"],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <section className="panel">
        <h2>Response distribution</h2>
        {[
          ["Correct", correct],
          ["Incorrect", marked - correct],
          ["Unanswered", unanswered],
          ...(unscored ? [["Unscored", unscored]] : []),
        ].map(([label, n]) => (
          <div className="performance" key={label}>
            <div className="split">
              <span>{label}</span>
              <b>
                {n} / {out.length}
              </b>
            </div>
            <progress
              aria-label={String(label) + " responses"}
              title={String(n) + " questions"}
              max={out.length || 1}
              value={Number(n)}
            />
          </div>
        ))}
      </section>
      <div className="archive-grid">
        {(["subject", "chapter", "difficulty"] as const).map((k) => (
          <section className="panel" key={k}>
            <h2>Marks by {k}</h2>
            {groups(k).map(([label, n]) => (
              <div key={label} className="line">
                <span>{label}</span>
                <b>{n}</b>
              </div>
            ))}
          </section>
        ))}
      </div>
      <section className="panel">
        <div className="split">
          <h2>Answer review</h2>
          <Select
            label="Responses"
            items={[
              "Incorrect",
              "Correct",
              "Unanswered",
              ...(unscored ? ["Unscored"] : []),
            ]}
            value={which}
            onChange={setWhich}
          />
        </div>
        {out
          .filter(
            (x) =>
              !which ||
              which ===
                (x.unscored
                  ? "Unscored"
                  : x.correct === null
                    ? "Unanswered"
                    : x.correct
                      ? "Correct"
                      : "Incorrect"),
          )
          .map((row) => {
            const q = qs.get(row.questionId)!,
              sol = result.explanations.find(
                (x) => x.questionId === row.questionId,
              )!;
            return (
              <article className="question-row" key={row.questionId}>
                <button
                  className="question-title"
                  onClick={() => setOpen(open === q.id ? "" : q.id)}
                >
                  {q.subject} · Source question {q.number}
                  <b>{row.unscored ? "Unscored" : row.points + " marks"}</b>
                </button>
                <p>
                  Selected {row.choice || "none"}
                  {!row.unscored && (
                    <> · Accepted {sol.acceptedOptions.join(", ")}</>
                  )}
                </p>
                {open === q.id && (
                  <>
                    <Prompt q={q} />
                    {row.unscored ? (
                      <p>
                        A reliable prompt or answer key is unavailable for
                        scoring.
                      </p>
                    ) : (
                      <Explanation solution={sol} />
                    )}
                    <QuestionTools q={q} />
                    <Link href={"/practice?subject=" + q.subject}>
                      Practise {q.subject}
                    </Link>
                  </>
                )}
              </article>
            );
          })}
      </section>
    </>
  );
}
