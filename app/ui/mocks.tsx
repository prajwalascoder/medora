"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, ArrowRight } from "lucide-react";
import {
  api,
  RequestError,
  useData,
  Field,
  Select,
  Heading,
  Notice,
  query,
  subjects,
  type Taxonomy,
  type Catalog,
  type LearnHome,
} from "./api";

type Section = {
  id: string;
  count: number;
  filter: Record<string, string | number | undefined>;
};
type Feasibility = {
  key: string;
  feasible: boolean;
  counts: {
    id: string;
    requested: number;
    available: number;
    distinctFamilies: number;
    shortage: number;
  }[];
};
const presetCounts: Record<string, number> = {
  Physics: 45,
  Chemistry: 45,
  Biology: 90,
};
const difficultyLevels = ["easy", "moderate", "hard"];

export default function Mocks({
  initial,
}: {
  initial: Record<string, string>;
}) {
  const router = useRouter();
  const [subject, setSubject] = useState(initial.count ? "" : "standard"),
    [difficulty, setDifficulty] = useState(""),
    [chapter, setChapter] = useState(""),
    [topic, setTopic] = useState(""),
    [countOverride, setCountOverride] = useState<string | null>(
      initial.count || null,
    ),
    [minutesOverride, setMinutesOverride] = useState<string | null>(null),
    [mix, setMix] = useState(["3", "4", "3"]),
    [source, setSource] = useState("Historical"),
    [year, setYear] = useState(initial.year || ""),
    [added, setAdded] = useState<Section[]>([]),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState(""),
    [activeExamId, setActiveExamId] = useState<string>(),
    [pool, setPool] = useState<Feasibility | null>(null);
  const mistakesOnly = initial.mistakes === "1",
    curriculum = !!(chapter || topic);
  const singleDifficulty = difficulty !== "" && difficulty !== "custom";
  const countByAvailability = curriculum || mistakesOnly || singleDifficulty;
  const preset = subject === "standard" && !countByAvailability && !difficulty;
  const tax = useData<Taxonomy>("catalog/taxonomy");
  const years = useData<number[]>("catalog/years");
  const catalog = useData<Catalog>("catalog/summary");
  const home = useData<LearnHome>("learning/home");
  const resumeId = home.data?.exam?._id || activeExamId;
  const yearFilter = year ? { year: Number(year) } : {};
  const filter: Section["filter"] = {
    ...(subject && subject !== "standard" ? { subject } : {}),
    ...(singleDifficulty ? { difficulty } : {}),
    ...(chapter ? { chapterId: chapter } : {}),
    ...(topic ? { topicId: topic } : {}),
    ...yearFilter,
  };
  const includeHistoricalRepeats =
    curriculum || added.some((q) => !!q.filter.chapterId || !!q.filter.topicId);
  const scoped = useData<{ available: number; distinctFamilies: number }>(
    countByAvailability && source === "Historical"
      ? "examinations/availability?" +
          query({
            ...filter,
            pool: "practice-ready",
            mistakesOnly: mistakesOnly ? "true" : undefined,
          })
      : null,
  );
  const scopeMax = includeHistoricalRepeats
    ? scoped.data?.available
    : scoped.data?.distinctFamilies;
  const remainingSlots =
    200 - added.reduce((total, quota) => total + quota.count, 0);
  const max = Math.min(scopeMax ?? remainingSlots, remainingSlots);
  const countInput =
    countOverride ??
    (scopeMax !== undefined
      ? String(max)
      : countByAvailability
        ? ""
        : String(presetCounts[subject] ?? 180));
  const useMix = !preset && difficulty === "custom";
  const currentQuotas: Section[] = preset
    ? subjects.map((s) => ({
        id: s.toLowerCase(),
        count: presetCounts[s],
        filter: { subject: s, ...yearFilter },
      }))
    : useMix
      ? mix.flatMap((value, i) =>
          Number(value) > 0
            ? [
                {
                  id: difficultyLevels[i],
                  count: Number(value),
                  filter: { ...filter, difficulty: difficultyLevels[i] },
                },
              ]
            : [],
        )
      : [{ id: "selected", count: Number(countInput), filter }];
  const quotas = [...added, ...currentQuotas];
  const count = quotas.reduce((total, quota) => total + quota.count, 0);
  const minutes = minutesOverride ?? (count ? String(count) : "");
  const config = {
    quotas,
    mistakesOnly,
    pool: "practice-ready",
    includeHistoricalRepeats,
    fresh: true,
    seed: "medora-selection",
    durationMinutes: Number(minutes),
  };
  const formIsValid =
    currentQuotas.length > 0 &&
    quotas.every(
      (q) => Number.isInteger(q.count) && q.count >= 1 && q.count <= 200,
    ) &&
    count <= 200 &&
    Number.isInteger(Number(minutes)) &&
    Number(minutes) >= 1 &&
    Number(minutes) <= 300 &&
    (!countByAvailability ||
      (scopeMax !== undefined &&
        currentQuotas.reduce((total, quota) => total + quota.count, 0) <= max));
  const key =
    formIsValid && source === "Historical" ? JSON.stringify(config) : null;
  const checked = pool?.key === key ? pool : null;

  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => {
      api<Omit<Feasibility, "key">>(
        "examinations/feasibility",
        "POST",
        JSON.parse(key),
      )
        .then((report) => {
          if (live) setPool({ ...report, key });
        })
        .catch((error) => {
          if (live) {
            setPool(null);
            setMsg(error.message);
          }
        });
    }, 220);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);

  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setBusy(false);
        setActiveExamId(undefined);
        setMsg("");
      }
    };
    addEventListener("pageshow", restore);
    return () => removeEventListener("pageshow", restore);
  }, []);

  function resetDefaults() {
    setCountOverride(null);
    setMinutesOverride(null);
    setMsg("");
  }

  async function start() {
    setBusy(true);
    setMsg("");
    setActiveExamId(undefined);
    try {
      const paper = await api<{ id: string }>(
        "examinations/papers",
        "POST",
        config,
      );
      const attempt = await api<{ id: string }>(
        "examinations/papers/" + paper.id + "/start",
        "POST",
      );
      router.push("/exam/" + attempt.id);
    } catch (error) {
      setMsg((error as Error).message);
      if (error instanceof RequestError) setActiveExamId(error.details?.examId);
      setBusy(false);
    }
  }

  return (
    <>
      <Heading
        title="Mock Examinations"
        description="Choose what to test. The default time is one minute per question."
      />
      <div className="two blueprint">
        <section className="panel">
          <h2>Paper configuration</h2>
          {mistakesOnly && <p>Questions from your mistake notebook.</p>}
          <div className="form-grid">
            <Select
              label="Subject selection"
              all="Any subject"
              items={[["standard", "Full NEET · 45 / 45 / 90"], ...subjects]}
              value={subject}
              onChange={(value) => {
                setSubject(value);
                setChapter("");
                setTopic("");
                resetDefaults();
              }}
            />
            <Select
              label="Chapter"
              value={chapter}
              onChange={(value) => {
                setChapter(value);
                setTopic("");
                resetDefaults();
              }}
              items={(tax.data?.chapters || [])
                .filter(
                  (c) =>
                    filter.subject === undefined ||
                    c.subject === filter.subject,
                )
                .map((c) => [c._id, c.name])}
            />
            <Select
              label="Topic"
              value={topic}
              onChange={(value) => {
                setTopic(value);
                resetDefaults();
              }}
              items={(tax.data?.topics || [])
                .filter(
                  (t) =>
                    (!chapter || t.chapterId === chapter) &&
                    (!filter.subject || t.source_subject === filter.subject),
                )
                .map((t) => [t.id, t.topic])}
            />
            <Field name="Question count">
              <input
                type="number"
                min="1"
                max={max}
                value={
                  preset
                    ? "180"
                    : useMix
                      ? currentQuotas.reduce((n, q) => n + q.count, 0)
                      : countInput
                }
                disabled={
                  preset ||
                  useMix ||
                  max === 0 ||
                  (countByAvailability && scopeMax === undefined)
                }
                onChange={(event) => {
                  setCountOverride(event.target.value);
                  setMsg("");
                }}
              />
            </Field>
            <Field name="Duration (minutes)">
              <input
                type="number"
                min="1"
                max="300"
                value={minutes}
                onChange={(event) => {
                  setMinutesOverride(event.target.value);
                  setMsg("");
                }}
              />
            </Field>
            <Select
              label="Difficulty"
              all="Any difficulty"
              value={difficulty}
              onChange={(value) => {
                setDifficulty(value);
                resetDefaults();
              }}
              items={[
                ...difficultyLevels,
                ["unknown", "Unrated"],
                ["custom", "Custom mix"],
              ]}
            />
            {useMix &&
              difficultyLevels.map((level, i) => (
                <Field
                  key={level}
                  name={level[0].toUpperCase() + level.slice(1) + " questions"}
                >
                  <input
                    type="number"
                    min="0"
                    max={max}
                    value={mix[i]}
                    onChange={(event) => {
                      setMix((current) =>
                        current.map((v, index) =>
                          index === i ? event.target.value : v,
                        ),
                      );
                      setMsg("");
                    }}
                  />
                </Field>
              ))}
            <Select
              label="Year"
              all="Any year"
              value={year}
              onChange={(value) => {
                setYear(value);
                resetDefaults();
              }}
              items={(years.data || []).map(String)}
            />
            <Field name="Question source">
              <select
                value={source}
                onChange={(event) => {
                  setSource(event.target.value);
                  resetDefaults();
                }}
              >
                {["Historical", "Generated", "Mixed"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
          </div>
          <button
            disabled={preset || !formIsValid || added.length >= 36}
            onClick={() => {
              setAdded((current) => [
                ...current,
                ...currentQuotas.map((q, index) => ({
                  ...q,
                  id: "section-" + Date.now().toString(36) + "-" + index,
                })),
              ]);
              setSubject("");
              setChapter("");
              setTopic("");
              setDifficulty("");
              resetDefaults();
              setCountOverride("1");
            }}
          >
            Keep section and configure another
          </button>
          {added.map((section, index) => (
            <div className="line" key={section.id}>
              <span>
                {section.filter.subject || "Any subject"} · {section.count}{" "}
                questions
              </span>
              <button
                onClick={() => setAdded(added.filter((_, i) => i !== index))}
              >
                Remove section {index + 1}
              </button>
            </div>
          ))}
        </section>
        <section className="panel">
          <div className="icon-block">
            <ClipboardList />
          </div>
          <h2>Paper blueprint</h2>
          {[
            ["Questions", count || "—"],
            ["Maximum marks", count * 4 || "—"],
            ["Time limit", minutes ? minutes + " min" : "—"],
            [
              "Question pool",
              catalog.data
                ? catalog.data.practice.toLocaleString() + " scorable questions"
                : "—",
            ],
            ...(chapter
              ? [
                  [
                    "Chapter",
                    tax.data?.chapters.find((item) => item._id === chapter)
                      ?.name,
                  ],
                ]
              : []),
            ...(topic
              ? [
                  [
                    "Topic",
                    tax.data?.topics.find((item) => item.id === topic)?.topic,
                  ],
                ]
              : []),
            ...(scopeMax !== undefined
              ? [["Matching questions", scopeMax.toLocaleString()]]
              : []),
          ].map(([label, value]) => (
            <div className="line" key={label}>
              <span>{label}</span>
              <b>{value}</b>
            </div>
          ))}
          {source !== "Historical" ? (
            <Notice>
              Generated and mixed papers await the approved generation service.
            </Notice>
          ) : scoped.error ? (
            <Notice>{scoped.error}</Notice>
          ) : checked ? (
            checked.counts.map((section) => (
              <p
                key={section.id}
                className={section.shortage ? "notice" : "pill"}
              >
                {section.id === "selected"
                  ? subject && subject !== "standard"
                    ? subject
                    : "Selected questions"
                  : section.id}
                {" · "}
                {section.distinctFamilies.toLocaleString()} available ·{" "}
                {section.requested} requested
                {section.shortage ? " · " + section.shortage + " short" : ""}
              </p>
            ))
          ) : scopeMax === 0 ? (
            <Notice>No scorable questions match these selections.</Notice>
          ) : count > 200 ? (
            <Notice>Choose up to 200 questions per mock.</Notice>
          ) : (
            !msg && (
              <p>
                {key || (countByAvailability && scopeMax === undefined)
                  ? "Checking availability…"
                  : "Enter a question count and time limit."}
              </p>
            )
          )}
          {msg && <Notice>{msg}</Notice>}
          {resumeId ? (
            <Link className="btn primary" href={"/exam/" + resumeId}>
              Resume examination <ArrowRight size={16} />
            </Link>
          ) : (
            <button
              className="primary"
              disabled={!checked?.feasible || busy}
              onClick={() => void start()}
            >
              Start examination <ArrowRight size={16} />
            </button>
          )}
        </section>
      </div>
    </>
  );
}
