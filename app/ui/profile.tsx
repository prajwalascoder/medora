"use client";
import { useState } from "react";
import {
  Field,
  Heading,
  Load,
  Notice,
  api,
  useData,
  subjects,
  type Profile,
} from "./api";
import { Theme } from "./shell";
export default function Preferences({ setup = false }: { setup?: boolean }) {
  const p = useData<Profile>("profile"),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false);
  if (!p.data) return <Load error={p.error} />;
  const profile = p.data;
  return (
    <>
      <Heading
        title={setup ? "Set up your study plan" : "Profile & settings"}
        description="Adjust your targets, schedule and account preferences."
      />
      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMsg("");
          const f = new FormData(e.currentTarget),
            str = (k: string) => String(f.get(k) || ""),
            num = (k: string) => (str(k) === "" ? null : Number(str(k)));
          try {
            await api("profile", "PATCH", {
              name: str("name"),
              targetYear: num("targetYear"),
              targetScore: num("targetScore") ?? undefined,
              previousScore: num("previousScore"),
              priorMarks: Object.fromEntries(subjects.map((s) => [s, num(s)])),
              dailyGoalMinutes: Math.round(Number(str("hours")) * 60),
              dailyQuestions: num("dailyQuestions"),
              schedule: str("schedule"),
              language: str("language"),
              strong: f.getAll("strong"),
              weak: f.getAll("weak"),
            });
            if (setup) location.assign("/overview");
            else setMsg("Preferences saved.");
          } catch (e) {
            setMsg((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>Study profile</h2>
        <div className="form-grid">
          <Field name="Name">
            <input
              name="name"
              defaultValue={profile.name}
              required
              maxLength={80}
            />
          </Field>
          {[
            [
              "Target year",
              "targetYear",
              profile.targetYear || 2027,
              2026,
              2040,
            ],
            ["Target score", "targetScore", profile.targetScore, 1, 720],
            [
              "Previous examination score",
              "previousScore",
              profile.previousScore,
              0,
              720,
            ],
            [
              "Study hours per day",
              "hours",
              (profile.dailyGoalMinutes || 60) / 60,
              0.25,
              12,
            ],
            [
              "Daily question target",
              "dailyQuestions",
              profile.dailyQuestions || 10,
              1,
              200,
            ],
            ...subjects.map((s) => [
              "Previous " + s + " marks",
              s,
              profile.priorMarks?.[s],
              s === "Biology" ? -90 : -45,
              s === "Biology" ? 360 : 180,
            ]),
          ].map(([l, n, v, min, max]) => (
            <Field name={String(l)} key={String(n)}>
              <input
                type="number"
                name={String(n)}
                defaultValue={v ?? ""}
                min={Number(min)}
                max={Number(max)}
                step={n === "hours" ? "any" : 1}
                required={["targetYear", "dailyQuestions", "hours"].includes(
                  String(n),
                )}
              />
            </Field>
          ))}
          <Field name="Preferred language">
            <input
              name="language"
              defaultValue={profile.language || "English"}
              required
              maxLength={40}
            />
          </Field>
          <Field name="Study schedule">
            <select
              name="schedule"
              defaultValue={profile.schedule || "Flexible"}
            >
              {["Flexible", "Morning", "Afternoon", "Evening"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
        </div>
        {(["strong", "weak"] as const).map((k) => (
          <fieldset key={k}>
            <legend>
              {k === "strong" ? "Strong subjects" : "Subjects to strengthen"}
            </legend>
            <div className="row">
              {subjects.map((s) => (
                <label key={s}>
                  <input
                    type="checkbox"
                    name={k}
                    value={s}
                    defaultChecked={profile[k]?.includes(s)}
                  />{" "}
                  {s}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <button className="primary" disabled={busy}>
          {setup ? "Save & continue" : "Save preferences"}
        </button>
      </form>
      {msg && <Notice>{msg}</Notice>}
      {!setup && (
        <section className="panel">
          <h2>Account</h2>
          <div className="line">
            Appearance
            <Theme />
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              try {
                await api(
                  "auth/password",
                  "POST",
                  Object.fromEntries(new FormData(form)),
                );
                form.reset();
                setMsg("Password changed.");
              } catch (e) {
                setMsg((e as Error).message);
              }
            }}
          >
            <h3>Change password</h3>
            <div className="form-grid">
              {["oldPassword", "newPassword"].map((n, i) => (
                <Field key={n} name={i ? "New password" : "Current password"}>
                  <input
                    type="password"
                    autoComplete={i ? "new-password" : "current-password"}
                    name={n}
                    minLength={12}
                    required
                  />
                </Field>
              ))}
            </div>
            <button>Update password</button>
          </form>
        </section>
      )}
    </>
  );
}
