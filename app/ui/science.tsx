"use client";
import { useState, useRef } from "react";
import katex from "katex";
import { ZoomIn, X } from "lucide-react";
import { api, useData, Notice, Field, type Q } from "./api";
type ImageRef = { url: string; page: number; id?: string };
export function Picture({ asset, label }: { asset: ImageRef; label: string }) {
  const ref = useRef<HTMLDialogElement>(null),
    [broken, setBroken] = useState(false),
    [zoom, setZoom] = useState(100);
  return broken ? (
    <p className="notice">Source image unavailable · page {asset.page}</p>
  ) : (
    <figure className="picture">
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        aria-label={"Enlarge " + label}
      >
        <img
          alt={label + ", source page " + asset.page}
          loading="lazy"
          src={asset.url}
          onError={() => setBroken(true)}
        />
        <span>
          <ZoomIn size={14} /> Enlarge
        </span>
      </button>
      <dialog ref={ref}>
        <header className="split">
          <b>
            {label} · page {asset.page}
          </b>
          <button onClick={() => ref.current?.close()} aria-label="Close image">
            <X />
          </button>
        </header>
        <Field name="Magnification">
          <input
            type="range"
            min="100"
            max="350"
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          />
        </Field>
        <div className="zoom-area">
          <img
            alt={label + " enlarged"}
            style={{ width: zoom + "%", maxWidth: "none" }}
            loading="lazy"
            src={asset.url}
          />
        </div>
      </dialog>
    </figure>
  );
}
export function MathText({ text }: { text: string }) {
  return (
    <div className="scientific">
      {text
        .split(/(\$\$[\s\S]+?\$\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g)
        .map((s, i) =>
          s.startsWith("$$") || s.startsWith("\\(") || s.startsWith("\\[") ? (
            <span
              key={i}
              dangerouslySetInnerHTML={{
                __html: katex.renderToString(s.slice(2, -2), {
                  displayMode: !s.startsWith("\\("),
                  throwOnError: false,
                  trust: false,
                  maxSize: 10,
                  maxExpand: 100,
                }),
              }}
            />
          ) : (
            s
          ),
        )}
    </div>
  );
}
export function Prompt({ q }: { q: Q }) {
  return (
    <>
      {q.render.text && <MathText text={q.render.text} />}{" "}
      {q.render.latex.map((formula, i) => (
        <MathText key={i} text={"\\[" + formula + "\\]"} />
      ))}
      {q.render.mode === "unavailable" && (
        <Notice>This question is unavailable.</Notice>
      )}
      {q.render.segments.map((a, i) => (
        <Picture key={a.id} label={"Question image " + (i + 1)} asset={a} />
      ))}
      {q.render.segments.length === 0 &&
        q.render.figures.map((a, i) => (
          <Picture
            key={a.id}
            label={"Original " + a.kind + " " + (i + 1)}
            asset={a}
          />
        ))}
    </>
  );
}
export function QuestionTools({ q }: { q: Q }) {
  const journal = useData<{ note?: string; category?: string }>(
      "journal/" + q.id,
    ),
    bookmarks = useData<{ questionId: string }[]>("bookmarks"),
    [msg, setMsg] = useState("");
  const saved = bookmarks.data?.some((x) => x.questionId === q.id);
  async function write(method: string, path: string, value?: unknown) {
    try {
      await api(path, method, value);
      setMsg("Saved.");
      bookmarks.refresh();
      journal.refresh();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  return (
    <div className="question-tools">
      <button
        disabled={!bookmarks.data}
        onClick={() => write(saved ? "DELETE" : "PUT", "bookmarks/" + q.id)}
      >
        {saved ? "Remove bookmark" : "Bookmark"}
      </button>
      <details>
        <summary>Personal note</summary>
        {journal.data && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void write("PATCH", "journal/" + q.id, {
                note: new FormData(e.currentTarget).get("note"),
              });
            }}
          >
            <textarea
              aria-label="Personal note"
              name="note"
              maxLength={4000}
              defaultValue={journal.data.note}
            />
            <button>Save note</button>
          </form>
        )}
      </details>
      <details>
        <summary>Report issue</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void write("PATCH", "journal/" + q.id, {
              issue: new FormData(e.currentTarget).get("issue"),
            });
          }}
        >
          <textarea
            aria-label="Describe the issue"
            name="issue"
            minLength={5}
            required
          />
          <button>Send issue</button>
        </form>
      </details>
      <details>
        <summary>AI tutor</summary>
        <p>
          Hints, formula guidance and English or Kannada explanations await the
          tutor service.
        </p>
      </details>
      {msg && <small aria-live="polite">{msg}</small>}
    </div>
  );
}
