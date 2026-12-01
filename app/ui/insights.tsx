"use client";
import { useData, Load, Empty } from "./api";
type Cell = {
  label: string;
  correct: number;
  attempted: number;
  points: number;
};
type Insights = {
  days: Cell[];
  subjects: Cell[];
  topics: Cell[];
  difficulties: Cell[];
  totalChapters: number;
  touchedChapters: number;
  negativeMarks: number;
};
function Accuracy({ rows }: { rows: Cell[] }) {
  return rows.length ? (
    rows.map((r) => (
      <div className="performance" key={r.label}>
        <div className="split">
          <span>{r.label}</span>
          <b>
            {r.correct}/{r.attempted}
          </b>
        </div>
        <progress
          title={r.correct + " of " + r.attempted + " correct"}
          aria-label={r.label + " accuracy"}
          max={r.attempted}
          value={r.correct}
        />
      </div>
    ))
  ) : (
    <Empty title="No recorded answers yet" />
  );
}
export function Insights() {
  const result = useData<Insights>("analytics/insights");
  if (!result.data) return <Load error={result.error} />;
  const s = result.data;
  return (
    <>
      <div className="metrics insight-metrics">
        {[
          ["Chapters attempted", s.touchedChapters + " / " + s.totalChapters],
          ["Negative mock marks", s.negativeMarks],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <div className="two">
        <section className="panel">
          <h2>Accuracy over time</h2>
          <Accuracy rows={s.days} />
        </section>
        <section className="panel">
          <h2>Accuracy by difficulty</h2>
          <Accuracy rows={s.difficulties} />
        </section>
        <section className="panel">
          <h2>Topic accuracy</h2>
          <Accuracy
            rows={[...s.topics].sort(
              (a, b) => a.correct / a.attempted - b.correct / b.attempted,
            )}
          />
        </section>
        <section className="panel">
          <h2>Subject exam marks</h2>
          {s.subjects.length ? (
            s.subjects.map((r) => (
              <div key={r.label} className="line">
                <span>{r.label}</span>
                <b>{r.points}</b>
              </div>
            ))
          ) : (
            <Empty title="No recorded scores" />
          )}
        </section>
      </div>
    </>
  );
}
