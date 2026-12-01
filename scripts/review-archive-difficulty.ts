import { readFile } from "node:fs/promises";
import { config as load } from "dotenv";
import { z } from "zod";
import { applyReview, reviewChange } from "../backend/admin";
import { client, collection, database, hash } from "../backend/db";
import type { Question } from "../backend/questions";
import { digest } from "../backend/schema";

load({ path: [".env.local", ".env"], quiet: true });

const entry = z.tuple([
  z.enum(["main", "re_examination"]),
  z.coerce.number().int().positive(),
  z.enum(["easy", "moderate", "hard"]),
  z.coerce.number().int().min(0).max(100),
  digest,
  z.string().trim().min(20),
]);

async function run() {
  const text = await readFile(
    new URL("./reviews/neet-2026-difficulty.tsv", import.meta.url),
    "utf8",
  );
  const entries = text
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => entry.parse(line.split("\t")));
  const db = await database();
  const bank = collection<Question>(db, "questions");
  const pending = [];
  const seen = new Set<string>();
  for (const [
    session,
    number,
    level,
    score,
    reviewedHash,
    rationale,
  ] of entries) {
    const question = await bank.findOne({
      examination: "NEET",
      year: 2026,
      session,
      number,
    });
    if (!question || seen.has(question._id))
      throw new Error(
        "Missing or duplicate question " + session + " " + number,
      );
    seen.add(question._id);
    if (question.difficulty !== "unknown") continue;
    if (level !== (score < 37 ? "easy" : score < 66 ? "moderate" : "hard"))
      throw new Error(
        "Difficulty score must agree with its band for " + question._id,
      );
    const [asset, ...remaining] =
      question.record.original.original_question_image_assets;
    if (
      !question.practice ||
      !asset ||
      remaining.length ||
      asset.sha256 !== reviewedHash ||
      !question.promptAssets.includes(hash(asset.path)) ||
      hash(await readFile(asset.path)) !== reviewedHash
    )
      throw new Error(
        "The reviewed question image is unavailable or changed for " +
          question._id,
      );
    pending.push({
      id: question._id,
      change: reviewChange.parse({
        action: "difficulty",
        revision: question.revision,
        level,
        score,
        confidence: 0.85,
        evidence:
          "Difficulty judged from the original prompt and options (SHA-256 " +
          reviewedHash +
          "). " +
          rationale,
      }),
    });
  }

  const apply = process.argv.includes("--apply");
  if (apply) {
    for (const { id, change } of pending)
      await applyReview({ _id: "local-difficulty-review" }, id, change);
  }
  console.log(
    JSON.stringify({
      mode: apply ? "applied" : "dry-run",
      reviewed: entries.length,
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
