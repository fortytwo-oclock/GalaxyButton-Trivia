import type { QuestionType } from "./types.js";

const QUESTION_TYPES: QuestionType[] = ["quiz", "true_false", "multi_select", "type_answer", "poll"];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isStringArray = (v: unknown): boolean => Array.isArray(v) && v.every((s) => typeof s === "string");

function questionError(q: unknown): string | null {
  if (!isRecord(q)) return "is not a question object";
  if (!QUESTION_TYPES.includes(q.type as QuestionType)) return "has an unknown type";
  if (typeof q.prompt !== "string") return "is missing its prompt";
  if (!Number.isFinite(q.timeLimitSec)) return "needs a numeric timeLimitSec";
  if (![0, 1, 2].includes(q.pointsMultiplier as number)) return "needs a pointsMultiplier of 0, 1 or 2";
  if (
    !Array.isArray(q.options) ||
    !q.options.every((o) => isRecord(o) && typeof o.id === "string" && typeof o.text === "string")
  ) {
    return "has invalid answer options";
  }
  if (q.acceptedAnswers != null && !isStringArray(q.acceptedAnswers)) return "has invalid accepted answers";
  return null;
}

/**
 * Checks the structure of an untrusted quiz, so bad data can't break the
 * library list or a live game. Returns a message, or null when it is usable.
 */
export function quizShapeError(quiz: unknown): string | null {
  if (!isRecord(quiz)) return "Quiz must be an object.";
  for (const field of ["title", "description", "category", "authorName"]) {
    if (typeof quiz[field] !== "string") return `Quiz ${field} must be text.`;
  }
  if (quiz.tags != null && !isStringArray(quiz.tags)) return "Quiz tags must be a list of text.";
  if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    return "Quiz must have at least one question.";
  }
  for (let i = 0; i < quiz.questions.length; i++) {
    const err = questionError(quiz.questions[i]);
    if (err) return `Question ${i + 1} ${err}.`;
  }
  return null;
}
