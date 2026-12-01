"use client";
import { useState, useEffect, type ReactNode } from "react";
export class RequestError extends Error {
  constructor(
    message: string,
    public details?: { examId?: string },
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/" + path, {
      method,
      cache: "no-store",
      ...(data === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }),
    });
  } catch {
    throw new Error("Connection interrupted. Reconnect and try again.");
  }
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    if (value?.error?.code === "SIGN_IN_REQUIRED" && location.pathname !== "/")
      location.replace("/?expired=1");
    throw new RequestError(
      value?.error?.message || "The service is unavailable. Try again.",
      value?.error?.details,
    );
  }
  return value;
}
export function useData<T>(path: string | null) {
  const [version, setVersion] = useState(0),
    [state, setState] = useState<{ key: string; data?: T; error?: string }>({
      key: "",
    });
  const key = path + "@" + version;
  useEffect(() => {
    let live = true;
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setVersion((n) => n + 1);
    };
    if (path) {
      addEventListener("pageshow", restore);
      api<T>(path)
        .then((data) => {
          if (live) setState({ key, data });
        })
        .catch((e) => {
          if (live) setState({ key, error: e.message });
        });
    }
    return () => {
      live = false;
      removeEventListener("pageshow", restore);
    };
  }, [key, path]);
  return {
    ...(state.key === key ? state : {}),
    refresh: () => setVersion((n) => n + 1),
  };
}
export function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="notice" role="alert">
      {children}
    </p>
  );
}
export function Load({ error }: { error?: string }) {
  return error ? (
    <Notice>{error}</Notice>
  ) : (
    <div className="skeleton" aria-label="Loading" role="status">
      Loading…
    </div>
  );
}
export function readable(s?: string | null) {
  return s ? s.replaceAll("_", " ") : "Unclassified";
}
export const subjects = ["Physics", "Chemistry", "Biology"];
export function query(values: Record<string, string | number | undefined>) {
  return new URLSearchParams(
    Object.entries(values)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
}
export function Field({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{name}</span>
      {children}
    </label>
  );
}
export function Select({
  label,
  value,
  items,
  onChange,
  all = "All",
  disabled = false,
}: {
  label: string;
  value?: string;
  items: (string | [string, string])[];
  onChange: (s: string) => void;
  all?: string;
  disabled?: boolean;
}) {
  return (
    <Field name={label}>
      <select
        aria-label={label}
        disabled={disabled}
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{all}</option>
        {items.map((item) => {
          const [v, l] =
            typeof item === "string" ? [item, readable(item)] : item;
          return (
            <option value={v} key={v}>
              {l}
            </option>
          );
        })}
      </select>
    </Field>
  );
}
export function Heading({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </header>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}
export type Profile = {
  name: string;
  targetScore?: number;
  targetYear?: number;
  dailyGoalMinutes?: number;
  dailyQuestions?: number;
  previousScore?: number | null;
  priorMarks?: Record<string, number | null>;
  strong?: string[];
  weak?: string[];
  schedule?: string;
  language?: string;
};
export type LearnHome = {
  confirmedDate: string | null;
  exam: { _id: string; deadline: string } | null;
};
type HistoryData = Awaited<
  ReturnType<typeof import("../../backend/study").practiceHistory>
>;
export type PracticeHistory = Omit<HistoryData, "items"> & {
  items: (Omit<HistoryData["items"][number], "startedAt"> & {
    startedAt: string;
  })[];
};
export type Stats = Awaited<
  ReturnType<typeof import("../../backend/analytics").statistics>
>;
export type Q = ReturnType<
  typeof import("../../backend/questions").publicQuestion
> & {
  verification?: string;
  practiceReady?: boolean;
  mockReady?: boolean;
  unscored?: boolean;
  chapterId?: string;
  topicId?: string;
  classification?: {
    status: "classified" | "review" | "unclassified";
    grade: number | null;
    track: string;
  };
};
export type Taxonomy = {
  chapters: {
    _id: string;
    subject: string;
    name: string;
    grade: number | null;
  }[];
  topics: {
    id: string;
    chapterId: string;
    topic: string;
    subject: string;
    source_subject: string;
  }[];
};
export type Catalog = {
  questions: number;
  practice: number;
  sessions: number;
  years: number;
  types: string[];
  generated: number;
};
export async function practice(filters: Record<string, unknown>) {
  const s = await api<{ id: string }>("practice", "POST", filters);
  location.assign("/practice/" + s.id);
}
