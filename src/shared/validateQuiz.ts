import type { QuestionType } from "./types.js";

const QUESTION_TYPES: QuestionType[] = ["quiz", "true_false", "multi_select", "type_answer", "poll"];

export const QUIZ_LIMITS = {
  maxTitle: 200,
  maxDescription: 1000,
  maxCategory: 80,
  maxAuthorName: 80,
  maxTags: 20,
  maxTagLength: 40,
  maxQuestions: 100,
  maxPrompt: 1000,
  maxExplanation: 1000,
  minTimeLimitSec: 5,
  maxTimeLimitSec: 300,
  maxOptions: 10,
  maxOptionId: 32,
  maxOptionText: 500,
  maxAcceptedAnswers: 20,
  maxAcceptedAnswerLength: 200,
  maxImageUrlLength: 2048,
  maxImageDataUrlLength: 400_000,
} as const;

const SAFE_IMAGE_DATA_URL = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");

export function isSafeImageRef(value: unknown): boolean {
  if (value == null || value === "") return true;
  if (typeof value !== "string") return false;
  if (value.startsWith("data:")) {
    return value.length <= QUIZ_LIMITS.maxImageDataUrlLength && SAFE_IMAGE_DATA_URL.test(value);
  }
  if (value.length > QUIZ_LIMITS.maxImageUrlLength) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function questionError(q: unknown): string | null {
  if (!isRecord(q)) return "is not a question object";
  if (!QUESTION_TYPES.includes(q.type as QuestionType)) return "has an unknown type";
  if (typeof q.prompt !== "string") return "is missing its prompt";
  if (q.prompt.length > QUIZ_LIMITS.maxPrompt) return `prompt exceeds ${QUIZ_LIMITS.maxPrompt} characters`;
  if (q.explanation != null) {
    if (typeof q.explanation !== "string") return "has an invalid explanation";
    if (q.explanation.length > QUIZ_LIMITS.maxExplanation) {
      return `explanation exceeds ${QUIZ_LIMITS.maxExplanation} characters`;
    }
  }
  if (!isSafeImageRef(q.imageUrl)) {
    return "has an invalid imageUrl (must be an https: URL or raster base64 data URL)";
  }
  if (
    typeof q.timeLimitSec !== "number" ||
    !Number.isFinite(q.timeLimitSec) ||
    q.timeLimitSec < QUIZ_LIMITS.minTimeLimitSec ||
    q.timeLimitSec > QUIZ_LIMITS.maxTimeLimitSec
  ) {
    return `needs a timeLimitSec between ${QUIZ_LIMITS.minTimeLimitSec} and ${QUIZ_LIMITS.maxTimeLimitSec}`;
  }
  if (![0, 1, 2].includes(q.pointsMultiplier as number)) return "needs a pointsMultiplier of 0, 1 or 2";
  if (!Array.isArray(q.options) || q.options.length > QUIZ_LIMITS.maxOptions) {
    return "has invalid answer options";
  }
  for (const o of q.options) {
    if (
      !isRecord(o) ||
      typeof o.id !== "string" ||
      typeof o.text !== "string" ||
      o.id.length > QUIZ_LIMITS.maxOptionId ||
      o.text.length > QUIZ_LIMITS.maxOptionText
    ) {
      return "has invalid answer options";
    }
  }
  if (q.acceptedAnswers != null) {
    if (
      !isStringArray(q.acceptedAnswers) ||
      q.acceptedAnswers.length > QUIZ_LIMITS.maxAcceptedAnswers ||
      q.acceptedAnswers.some((a) => a.length > QUIZ_LIMITS.maxAcceptedAnswerLength)
    ) {
      return "has invalid accepted answers";
    }
  }
  return null;
}

/**
 * Checks the structure and size bounds of an untrusted quiz, so bad data can't
 * break the library list or a live game. Returns a message, or null when usable.
 */
export function quizShapeError(quiz: unknown): string | null {
  if (!isRecord(quiz)) return "Quiz must be an object.";
  const textFields: Array<[string, number]> = [
    ["title", QUIZ_LIMITS.maxTitle],
    ["description", QUIZ_LIMITS.maxDescription],
    ["category", QUIZ_LIMITS.maxCategory],
    ["authorName", QUIZ_LIMITS.maxAuthorName],
  ];
  for (const [field, maxLen] of textFields) {
    if (typeof quiz[field] !== "string") return `Quiz ${field} must be text.`;
    if ((quiz[field] as string).length > maxLen) {
      return `Quiz ${field} exceeds ${maxLen} characters.`;
    }
  }
  if (!isSafeImageRef(quiz.coverImage)) {
    return "Quiz coverImage must be an https: URL or raster base64 data URL.";
  }
  if (quiz.tags != null) {
    if (!isStringArray(quiz.tags)) return "Quiz tags must be a list of text.";
    if (quiz.tags.length > QUIZ_LIMITS.maxTags) return `Quiz can have at most ${QUIZ_LIMITS.maxTags} tags.`;
    if (quiz.tags.some((t) => t.length > QUIZ_LIMITS.maxTagLength)) {
      return `Each tag must be at most ${QUIZ_LIMITS.maxTagLength} characters.`;
    }
  }
  if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    return "Quiz must have at least one question.";
  }
  if (quiz.questions.length > QUIZ_LIMITS.maxQuestions) {
    return `Quiz can have at most ${QUIZ_LIMITS.maxQuestions} questions.`;
  }
  for (let i = 0; i < quiz.questions.length; i++) {
    const err = questionError(quiz.questions[i]);
    if (err) return `Question ${i + 1} ${err}.`;
  }
  return null;
}
