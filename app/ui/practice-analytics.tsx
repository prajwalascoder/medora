"use client";

import { useState } from "react";
import Link from "next/link";
import { practiceLabels } from "../../shared/practice";
import { Explanation } from "../study-player";
import { Empty, Heading, Load, Select, query, useData, type Q } from "./api";
import { Prompt } from "./science";

type Report = Awaited<
  ReturnType<typeof import("../../backend/study").practiceAnalytics>
>;
type Row = Report["review"]["items"][number];
type Solution = ReturnType<
  typeof import("../../backend/questions").publicExplanation
>;
const outcomeLabels = {
  correct: "Correct",
  incorrect: "Incorrect",
  unanswered: "Unanswered",
  ungraded: "Ungraded",
} satisfies Record<Row["outcome"], string>;

function AnswerReview({ base, row }: { base: string; row: Row }) {
  const path = base + "/questions/" + row.id;
  const question = useData<Q>(path);
  const solution = useData<Solution>(
    row.outcome === "correct" || row.outcome === "incorrect"
      ? path + "/explanation"
      : null,
  );
  return (
    <>
      {question.data ? (
        <Prompt q={question.data} />
      ) : (
        <Load error={question.error} />
      )}
      {row.choice && <p>Selected option {row.choice}</p>}
      {(row.outcome === "correct" || row.outcome === "incorrect") &&
        (solution.data ? (
          <Explanation solution={solution.data} />
        ) : (
          <Load error={solution.error} />
        ))}
    </>
  );
}

export default function PracticeAnalytics({ id }: { id: string }) {
  const [outcome, setOutcome] = useState("");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState("");
  const base = "practice/" + id;
  const { data, error } = useData<Report>(
    base + "/analytics?" + query({ page, outcome }),
  );
  const totals = data?.totals;
  const graded = totals ? totals.correct + totals.incorrect : 0;
  const elapsed = data
    ? Math.floor(data.elapsedSeconds / 60) +
      " min " +
      (data.elapsedSeconds % 60) +
      " s"
    : "";

  return (
    <>
      <Heading
        title="Practice analytics"
        description={
          data
            ? [
                data.mode ? practiceLabels[data.mode] : "Practice session",
                data.status === "expired" ? "Time expired" : "Completed",
              ].join(" · ")
            : undefined
        }
      >
        <Link className="btn" href="/practice-history">
          Practice History
        </Link>
      </Heading>
      {data && totals ? (
        <>
          <div className="metrics" aria-label="Session summary">
            {[
              [
                "Answered",
                data.questionCount -
                  totals.unanswered +
                  " / " +
                  data.questionCount,
              ],
              [
                "Accuracy",
                graded
                  ? Math.round((totals.correct / graded) * 100) + "%"
                  : "—",
              ],
              ["Correct", totals.correct],
              ["Elapsed time", elapsed],
            ].map(([label, value]) => (
              <div key={label}>
                <small>{label}</small>
                <b>{value}</b>
              </div>
            ))}
          </div>
          <section className="panel">
            <h2>Subject performance</h2>
            {data.subjects.map((subject) => (
              <div key={subject.subject} className="line">
                <b>{subject.subject}</b>
                <span>
                  {subject.correct} correct · {subject.incorrect} incorrect ·{" "}
                  {subject.unanswered} unanswered
                  {subject.ungraded > 0 &&
                    " · " + subject.ungraded + " ungraded"}
                </span>
              </div>
            ))}
          </section>
          <section className="panel">
            <div className="split">
              <h2>Answer review</h2>
              <Select
                label="Responses"
                value={outcome}
                items={Object.entries(outcomeLabels)}
                onChange={(value) => {
                  setOutcome(value);
                  setPage(1);
                  setExpanded("");
                }}
              />
            </div>
            {data.review.items.length ? (
              data.review.items.map((row) => (
                <article key={row.id} className="question-row">
                  <button
                    className="question-title"
                    aria-expanded={expanded === row.id}
                    onClick={() =>
                      setExpanded(expanded === row.id ? "" : row.id)
                    }
                  >
                    Question {row.position} · {row.subject}
                    <b>{outcomeLabels[row.outcome]}</b>
                  </button>
                  {expanded === row.id && (
                    <AnswerReview base={base} row={row} />
                  )}
                </article>
              ))
            ) : (
              <Empty title="No questions match this response filter" />
            )}
            {data.review.total > data.review.pageSize && (
              <div className="pager">
                <button
                  disabled={page === 1}
                  onClick={() => {
                    setPage(page - 1);
                    setExpanded("");
                  }}
                >
                  Previous
                </button>
                <span>Page {page}</span>
                <button
                  disabled={page * data.review.pageSize >= data.review.total}
                  onClick={() => {
                    setPage(page + 1);
                    setExpanded("");
                  }}
                >
                  Next
                </button>
              </div>
            )}
          </section>
        </>
      ) : (
        <Load error={error} />
      )}
    </>
  );
}
