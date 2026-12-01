"use client";
import { Insights } from "./insights";
import Link from "next/link";
import {
  ArrowUpRight,
  ArrowRight,
  BookOpen,
  Timer,
  Target,
  Activity,
  Clock3,
  Layers,
  NotebookPen,
  CalendarDays,
  PenLine,
} from "lucide-react";
import {
  useData,
  Heading,
  Load,
  Empty,
  subjects,
  type Profile,
  type Stats,
  type LearnHome,
  type Catalog,
} from "./api";
export function Metrics({ stats }: { stats: Stats }) {
  return (
    <div className="metrics">
      {[
        [PenLine, "Mock questions answered", stats.attempted],
        [
          Target,
          "Answer accuracy",
          stats.accuracy === null
            ? "—"
            : Math.round(stats.accuracy * 100) + "%",
        ],
        [
          Clock3,
          "Mock test time",
          Math.floor(stats.studyTimeSeconds / 60) + " min",
        ],
        [NotebookPen, "Open mock mistakes", stats.openMistakes],
      ].map(([Icon, label, value]) => {
        const I = Icon as typeof PenLine;
        return (
          <div key={String(label)}>
            <span className="metric-icon">
              <I size={18} />
            </span>
            <small>{String(label)}</small>
            <b>{String(value)}</b>
          </div>
        );
      })}
    </div>
  );
}
export function Performance({ stats }: { stats: Stats }) {
  return (
    <section className="panel">
      <h2>Subject performance</h2>
      {subjects.map((s) => {
        const a = stats.bySubject.find((x) => x.id === s);
        return (
          <div className="performance" key={s}>
            <div className="split">
              <b>{s}</b>
              <span>
                {a
                  ? Math.round((a.accuracy || 0) * 100) + "% accuracy"
                  : "No attempts yet"}
              </span>
            </div>
            <progress
              aria-label={s + " accuracy"}
              max="100"
              value={(a?.accuracy || 0) * 100}
            />
          </div>
        );
      })}
    </section>
  );
}
export default function Overview({
  analytics = false,
}: {
  analytics?: boolean;
}) {
  const profile = useData<Profile>("profile"),
    stats = useData<Stats>("analytics/dashboard"),
    home = useData<LearnHome>("learning/home"),
    catalog = useData<Catalog>("catalog/summary");
  if (!profile.data || !stats.data || !home.data || !catalog.data)
    return (
      <Load
        error={profile.error || stats.error || home.error || catalog.error}
      />
    );
  const p = profile.data,
    s = stats.data,
    h = home.data,
    c = catalog.data;
  const ranked = [...s.byChapter]
    .filter((x) => x.id !== "unclassified")
    .sort((a, b) => (b.accuracy || 0) - (a.accuracy || 0));
  const active = h.exam ? "/exam/" + h.exam._id : null;
  return (
    <>
      <Heading
        title={
          analytics
            ? "Learning analytics"
            : "Welcome back, " + p.name.split(" ")[0]
        }
        description={
          analytics
            ? "Your performance on submitted mock examinations."
            : "Here’s your study overview for today."
        }
      >
        <span className="date">
          <CalendarDays size={15} />
          {new Date().toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </span>
      </Heading>
      {!analytics && (
        <section className="hero">
          <div>
            <span className="hero-tag">
              <span /> NEET {p.targetYear || 2027} preparation
            </span>
            <h2>
              {active ? "Continue your test" : "Start a mock examination"}
            </h2>
            <p>
              {active
                ? "Resume your saved test."
                : "Choose subjects and topics for a timed test."}
            </p>
            <Link className="hero-button" href={active || "/mocks"}>
              {active ? "Resume test" : "Configure mock"}
              <ArrowRight size={16} />
            </Link>
          </div>
          <img className="hero-plate" src="/brand/anatomy.png" alt="" />
        </section>
      )}
      <Metrics stats={s} />
      {!analytics && (
        <>
          <div className="section-head">
            <h2>Study workspace</h2>
          </div>
          <div className="action-grid">
            {[
              [
                BookOpen,
                "Previous Year Papers",
                c.sessions + " papers · " + c.years + " years",
                "archive",
                "sage",
              ],
              [
                Layers,
                "Question Bank",
                c.questions.toLocaleString() + " historical questions",
                "library",
                "blue",
              ],
              [
                Timer,
                "Mock Examinations",
                "Build a timed question paper",
                "mocks",
                "ochre",
              ],
            ].map(([Icon, title, desc, href, tone]) => {
              const I = Icon as typeof BookOpen;
              return (
                <Link
                  className="action-card"
                  key={String(href)}
                  href={"/" + href}
                >
                  <div className={"icon-block " + tone}>
                    <I />
                  </div>
                  <ArrowUpRight className="card-arrow" size={17} />
                  <h3>{String(title)}</h3>
                  <p>{String(desc)}</p>
                </Link>
              );
            })}
          </div>
        </>
      )}
      <div className="two">
        <Performance stats={s} />
        <section className="panel">
          <h2>{analytics ? "Recent results" : "Study goals"}</h2>
          {analytics ? (
            <ResultsList stats={s} />
          ) : (
            <>
              {h.confirmedDate &&
                Number(h.confirmedDate.slice(0, 4)) ===
                  (p.targetYear || 2027) &&
                Date.parse(h.confirmedDate) >= Date.now() && (
                  <div className="line">
                    <span>Days to examination</span>
                    <b>
                      {Math.ceil(
                        (Date.parse(h.confirmedDate) - Date.now()) / 86400000,
                      )}
                    </b>
                  </div>
                )}
              <div className="line">
                <span>Target score</span>
                <b>{p.targetScore ? p.targetScore + " / 720" : "Not set"}</b>
              </div>
              <div className="line">
                <span>Daily study</span>
                <b>
                  {p.dailyGoalMinutes ? p.dailyGoalMinutes + " min" : "Not set"}
                </b>
              </div>
              <Link href="/settings">Edit study preferences →</Link>
            </>
          )}
        </section>
      </div>
      <div className="two">
        <section className="panel">
          <h2>{analytics ? "Chapter accuracy" : "Recent test results"}</h2>
          {analytics ? (
            ranked.length ? (
              ranked.map((x) => (
                <div className="line" key={x.id}>
                  <span>{x.name}</span>
                  <b>
                    {Math.round((x.accuracy || 0) * 100)}% · {x.attempted}{" "}
                    attempts
                  </b>
                </div>
              ))
            ) : (
              <Empty title="No classified attempts yet" />
            )
          ) : (
            <ResultsList stats={s} />
          )}
        </section>
        <section className="panel">
          <h2>Revision priorities</h2>
          <p>
            {s.openMistakes
              ? s.openMistakes + " open mock mistakes to revisit."
              : "Incorrect mock answers will appear in your mistake notebook."}
          </p>
          <Link href="/mistakes">Open mistake notebook →</Link>
          {ranked.length > 0 && (
            <p>
              Lowest chapter accuracy · {ranked.at(-1)?.name}
              {ranked.length > 1 && (
                <>
                  <br />
                  Highest chapter accuracy · {ranked[0].name}
                </>
              )}
            </p>
          )}
        </section>
      </div>
      {analytics && <Insights />}
    </>
  );
}
function ResultsList({ stats }: { stats: Stats }) {
  return stats.scoreHistory.length ? (
    stats.scoreHistory.map((s) => (
      <Link className="line" key={s.id} href={"/results/" + s.id}>
        <span>
          {new Date(s.submittedAt!).toLocaleDateString()}
          <progress
            max={s.maximum || 1}
            value={Math.max(0, s.points || 0)}
            aria-label="Score relative to maximum"
            title={s.points + " of " + s.maximum}
          />
        </span>
        <b>
          {s.points} / {s.maximum} →
        </b>
      </Link>
    ))
  ) : (
    <Empty title="No submitted mocks">
      Your score history starts with your first submitted mock.
    </Empty>
  );
}
