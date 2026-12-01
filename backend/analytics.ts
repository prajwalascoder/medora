import { collection, database } from "./db";
import type { User } from "./auth";
import type { Question } from "./questions";
import type { Attempt } from "./study";

type SubmittedMock = Pick<Attempt, "_id" | "startedAt" | "deadline"> &
  Required<Pick<Attempt, "submittedAt" | "result">>;

async function submittedMocks(user: User) {
  const db = await database();
  return collection<Attempt>(db, "examinationAttempts")
    .aggregate<SubmittedMock>([
      {
        $match: {
          userId: user._id,
          status: "submitted",
          result: { $exists: true },
        },
      },
      { $sort: { submittedAt: -1 } },
      {
        $lookup: {
          from: "generatedPapers",
          localField: "paperId",
          foreignField: "_id",
          pipeline: [
            { $match: { historicalPaperId: { $exists: false } } },
            { $project: { _id: 1 } },
          ],
          as: "mock",
        },
      },
      { $match: { "mock.0": { $exists: true } } },
      { $project: { result: 1, submittedAt: 1, startedAt: 1, deadline: 1 } },
    ])
    .toArray();
}

type Outcome = SubmittedMock["result"]["outcomes"][number];

export async function statistics(user: User) {
  const db = await database();
  const exams = await submittedMocks(user);
  const openMistakes = exams.length
    ? await db.collection("mistakeNotebook").countDocuments({
        userId: user._id,
        source: { $in: exams.map((exam) => exam._id) },
        resolved: false,
      })
    : 0;

  const attempted = exams
    .flatMap((exam) => exam.result.outcomes)
    .filter((row) => typeof row.correct === "boolean");
  const summarize = (items: Outcome[]) => {
    const correct = items.filter((item) => item.correct === true).length;
    return {
      attempted: items.length,
      correct,
      accuracy: items.length ? correct / items.length : null,
    };
  };
  function performance(by: "subject" | "chapterId") {
    const grouped = new Map<string, Outcome[]>();
    for (const event of attempted) {
      const key = event[by] || "unclassified";
      const current = grouped.get(key) || [];
      current.push(event);
      grouped.set(key, current);
    }
    return [...grouped].map(([id, rows]) => ({
      id,
      name: by === "chapterId" ? (rows[0].chapter ?? "Unclassified") : id,
      ...summarize(rows),
    }));
  }
  const studyMs = exams.reduce(
    (sum, row) =>
      sum +
      Math.max(
        0,
        Math.min(row.submittedAt.getTime(), row.deadline.getTime()) -
          row.startedAt.getTime(),
      ),
    0,
  );
  return {
    ...summarize(attempted),
    examCount: exams.length,
    openMistakes,
    studyTimeSeconds: Math.floor(studyMs / 1000),
    bySubject: performance("subject"),
    byChapter: performance("chapterId"),
    scoreHistory: exams.slice(0, 100).map((row) => ({
      id: row._id,
      submittedAt: row.submittedAt,
      points: row.result.points,
      maximum: row.result.maximum,
    })),
  };
}

export async function insights(user: User) {
  const db = await database();
  const exams = await submittedMocks(user);
  const events = exams.flatMap((exam) =>
    exam.result.outcomes.map((row) => ({
      ...row,
      date: exam.submittedAt,
    })),
  );
  const answered = events.filter((event) => typeof event.correct === "boolean");
  const ids = [...new Set(answered.map((event) => event.questionId))];
  const [questions, totalChapters] = await Promise.all([
    collection<Question>(db, "questions")
      .find(
        { _id: { $in: ids } },
        { projection: { difficulty: 1, "display.topic": 1 } },
      )
      .toArray(),
    db.collection("chapters").countDocuments(),
  ]);
  const byId = new Map(questions.map((question) => [question._id, question]));
  const rows = answered.map((event) => {
    const question = byId.get(event.questionId);
    return {
      day: event.date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      subject: event.subject,
      topic: question?.display.topic || "Unclassified",
      difficulty: question?.difficulty || "unknown",
      correct: event.correct,
      points: event.points,
    };
  });
  function group(by: "day" | "subject" | "topic" | "difficulty") {
    const result = new Map<
      string,
      { label: string; attempted: number; correct: number; points: number }
    >();
    for (const row of rows) {
      const label = row[by];
      const cell = result.get(label) || {
        label,
        attempted: 0,
        correct: 0,
        points: 0,
      };
      cell.attempted++;
      cell.correct += Number(row.correct);
      cell.points += row.points;
      result.set(label, cell);
    }
    return [...result.values()].sort((a, b) => a.label.localeCompare(b.label));
  }
  return {
    days: group("day").slice(-30),
    subjects: group("subject"),
    topics: group("topic"),
    difficulties: group("difficulty"),
    totalChapters,
    touchedChapters: new Set(
      answered.flatMap((event) => (event.chapterId ? [event.chapterId] : [])),
    ).size,
    negativeMarks: events.reduce(
      (sum, event) => sum + Math.min(0, event.points),
      0,
    ),
  };
}
