/** Future integrations require a server that enforces approval, ownership and active-exam answer locks. */
export type TutorIntent =
  | "basics"
  | "mistake"
  | "options"
  | "formula"
  | "hint"
  | "simpler-example"
  | "similar-question";
export type TutorRequest = {
  sessionId: string;
  questionId: string;
  intent: TutorIntent;
  language: "English" | "Kannada";
};
export type GeneratedPaperRequest = {
  source: "approved-generated" | "mixed";
  subjects: string[];
  count: number;
  durationMinutes: number;
};
export type AdaptiveRecommendation = {
  questionId: string;
  topicId: string | null;
  reason: string;
  dueAt: string | null;
};
export type PrintArtifact = {
  kind: "question-paper" | "answer-key" | "worked-solutions";
  paperId: string;
  authorizedUrl: string;
  expiresAt: string;
};
