export const practiceModes = ["mixed", "timed", "mistakes"] as const;
export type PracticeMode = (typeof practiceModes)[number];
export const practiceLabels = {
  mixed: "Mixed practice",
  timed: "Timed practice",
  mistakes: "Mistake revision",
} satisfies Record<PracticeMode, string>;

export const practiceQuestionLimit = 180;
