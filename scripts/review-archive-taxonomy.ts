import { readFile } from "node:fs/promises";
import { config as load } from "dotenv";
import { z } from "zod";
import { applyReview, reviewChange } from "../backend/admin";
import { client, collection, database, hash } from "../backend/db";
import type { Question } from "../backend/questions";

load({ path: [".env.local", ".env"], quiet: true });

const evidenceFields = [
  z.string().min(1),
  z.string().trim().min(4),
  z.string().trim().min(20),
] as const;
const recentEntry = z.tuple([
  z.enum(["main", "re_examination"]),
  z.coerce.number().int().positive(),
  ...evidenceFields,
]);
const archiveEntry = z.tuple([
  z.string().regex(/^[a-z0-9_-]+$/),
  ...evidenceFields,
]);
const normalise = (value: string) =>
  value.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

async function run() {
  const apply = process.argv.includes("--apply");
  const text = await readFile(
    new URL("./reviews/neet-2026-classifications.tsv", import.meta.url),
    "utf8",
  );
  const archiveText = await readFile(
    new URL("./reviews/archive-classifications.tsv", import.meta.url),
    "utf8",
  );
  const reviewRows = (content: string) =>
    content
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.split("\t"));
  const db = await database();
  const bank = collection<Question>(db, "questions");
  const papers = await collection<{ _id: string; session: string }>(
    db,
    "examinationPapers",
  )
    .find({ year: 2026, examination: "NEET" }, { projection: { session: 1 } })
    .toArray();
  const ids = new Map(papers.map((paper) => [paper.session, paper._id]));
  const entries = [
    ...reviewRows(text).map((row) => {
      const [examSession, number, taxonId, marker, rationale] =
        recentEntry.parse(row);
      const paperId = ids.get(examSession);
      if (!paperId)
        throw new Error("Missing examination paper for " + examSession);
      return { query: { paperId, number }, taxonId, marker, rationale };
    }),
    ...reviewRows(archiveText).map((row) => {
      const [_id, taxonId, marker, rationale] = archiveEntry.parse(row);
      return { query: { _id }, taxonId, marker, rationale };
    }),
  ];
  const pending = [];
  let alreadyClassified = 0;
  const seen = new Set<string>();

  for (const { query, taxonId, marker, rationale } of entries) {
    const question = await bank.findOne(query);
    if (!question) throw new Error("Missing question " + JSON.stringify(query));
    const key = question._id;
    if (seen.has(key)) throw new Error("Duplicate review for " + key);
    seen.add(key);
    // Preserve any existing classification, including later editorial changes.
    if (question.record.classification.status === "classified") {
      alreadyClassified++;
      continue;
    }
    if (!question.archive || question.record.answer_quarantined)
      throw new Error("Review held for " + key);
    const topic = await db
      .collection("topics")
      .findOne({ id: taxonId, syllabusId: question.syllabusId });
    if (!topic || topic.source_subject !== question.subject)
      throw new Error("Invalid topic for " + key);

    let source =
      question.display.render.text &&
      normalise(question.display.render.text).includes(normalise(marker))
        ? "question text"
        : question.explanation.text &&
            normalise(question.explanation.text).includes(normalise(marker))
          ? "worked solution"
          : null;
    if (
      !source &&
      question.display.render.mode === "image-first" &&
      normalise(question.record.original.question_content || "").includes(
        normalise(marker),
      )
    ) {
      const crop = question.record.original.original_question_image_assets[0];
      if (
        !crop ||
        !question.promptAssets.includes(hash(crop.path)) ||
        hash(await readFile(crop.path)) !== crop.sha256
      )
        throw new Error("Reviewed image is unavailable or changed for " + key);
      source = "question image (SHA-256 " + crop.sha256 + ")";
    }
    if (!source)
      throw new Error(
        "Reviewed evidence is unavailable for " + key + " (" + marker + ")",
      );
    const change = reviewChange.parse({
      action: "classification",
      revision: question.revision,
      taxonId,
      confidence: 0.9,
      evidence:
        "Checked " +
        question.year +
        " " +
        question.session +
        " " +
        source +
        " for question " +
        question.number +
        ". " +
        rationale,
    });
    pending.push({ id: question._id, change });
  }

  if (apply) {
    for (const { id, change } of pending)
      await applyReview({ _id: "local-curriculum-review" }, id, change);
  }
  console.log(
    JSON.stringify({
      mode: apply ? "applied" : "dry-run",
      reviewed: entries.length,
      alreadyClassified,
      changes: pending.length,
    }),
  );
}

try {
  await run();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await (await client()).close();
}
