import type { Question } from "./types.js";

export interface GradeResult {
  isCorrect: boolean;
  isPoll: boolean;
  basePoints: number;
  streakBonus: number;
  totalEarned: number;
}

export function normalizeTextAnswer(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['"`.,!?;:()\-_/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function gradeAnswer(
  question: Question,
  submission: { optionIds?: string[]; text?: string },
  elapsedMs: number,
  currentStreak: number
): GradeResult {
  if (question.type === "poll" || question.pointsMultiplier === 0) {
    return {
      isCorrect: true,
      isPoll: question.type === "poll",
      basePoints: 0,
      streakBonus: 0,
      totalEarned: 0,
    };
  }

  let correctnessRatio = 0;

  if (question.type === "quiz" || question.type === "true_false") {
    const picked = submission.optionIds?.[0];
    const correctIds = question.options.filter((o) => o.isCorrect).map((o) => o.id);
    if (picked && correctIds.includes(picked)) {
      correctnessRatio = 1;
    }
  } else if (question.type === "multi_select") {
    const pickedSet = new Set(submission.optionIds ?? []);
    const correctSet = new Set(question.options.filter((o) => o.isCorrect).map((o) => o.id));
    if (pickedSet.size > 0 && correctSet.size > 0) {
      let wrongPicks = 0;
      let rightPicks = 0;
      for (const id of pickedSet) {
        if (correctSet.has(id)) rightPicks++;
        else wrongPicks++;
      }
      if (wrongPicks === 0 && rightPicks === correctSet.size) {
        correctnessRatio = 1;
      } else if (wrongPicks === 0 && rightPicks > 0) {
        // Partial credit when player picked only correct answers but missed some
        correctnessRatio = rightPicks / correctSet.size;
      }
    }
  } else if (question.type === "type_answer") {
    const normalized = normalizeTextAnswer(submission.text ?? "");
    const accepted = (question.acceptedAnswers ?? []).map(normalizeTextAnswer).filter(Boolean);
    if (normalized && accepted.includes(normalized)) {
      correctnessRatio = 1;
    }
  }

  const isCorrect = correctnessRatio > 0;
  if (!isCorrect) {
    return {
      isCorrect: false,
      isPoll: false,
      basePoints: 0,
      streakBonus: 0,
      totalEarned: 0,
    };
  }

  const limitMs = Math.max(1000, question.timeLimitSec * 1000);
  const clampedElapsed = Math.min(limitMs, Math.max(0, elapsedMs));
  // Classic Kahoot speed formula: 1000 * (1 - (elapsed / limit) / 2) -> ranges from 500 to 1000
  const speedFactor = 1 - clampedElapsed / limitMs / 2;
  const maxPoints = 1000 * question.pointsMultiplier;
  const basePoints = Math.round(maxPoints * speedFactor * correctnessRatio);

  // Streak bonus: +100 per consecutive correct answer starting at streak 2, capped at +500
  const nextStreak = currentStreak + 1;
  const streakBonus = nextStreak >= 2 ? Math.min(500, (nextStreak - 1) * 100) : 0;

  return {
    isCorrect: true,
    isPoll: false,
    basePoints,
    streakBonus,
    totalEarned: basePoints + streakBonus,
  };
}
