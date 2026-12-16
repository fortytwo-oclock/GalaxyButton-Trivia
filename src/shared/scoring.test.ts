import { describe, expect, it } from "vitest";
import { gradeAnswer, normalizeTextAnswer } from "./scoring";
import type { Question } from "./types";

describe("normalizeTextAnswer", () => {
  it("normalizes case, punctuation, and whitespace", () => {
    expect(normalizeTextAnswer("  Forty-Two! ")).toBe("forty two");
    expect(normalizeTextAnswer("Au.")).toBe("au");
  });
});

describe("gradeAnswer", () => {
  const quizQ: Question = {
    id: "q1",
    type: "quiz",
    prompt: "Capital of France?",
    timeLimitSec: 20,
    pointsMultiplier: 1,
    options: [
      { id: "a", text: "Paris", isCorrect: true },
      { id: "b", text: "Rome", isCorrect: false },
    ],
  };

  it("awards speed-weighted points and streak bonus for correct quiz answers", () => {
    const fast = gradeAnswer(quizQ, { optionIds: ["a"] }, 0, 0);
    expect(fast.isCorrect).toBe(true);
    expect(fast.basePoints).toBe(1000);
    expect(fast.streakBonus).toBe(0);

    const halfwayWithStreak = gradeAnswer(quizQ, { optionIds: ["a"] }, 10000, 2);
    expect(halfwayWithStreak.isCorrect).toBe(true);
    expect(halfwayWithStreak.basePoints).toBe(750);
    expect(halfwayWithStreak.streakBonus).toBe(200);
    expect(halfwayWithStreak.totalEarned).toBe(950);

    const wrong = gradeAnswer(quizQ, { optionIds: ["b"] }, 1000, 5);
    expect(wrong.isCorrect).toBe(false);
    expect(wrong.totalEarned).toBe(0);
  });

  it("supports multi_select full and partial credit", () => {
    const multiQ: Question = {
      id: "q2",
      type: "multi_select",
      prompt: "Select primes",
      timeLimitSec: 20,
      pointsMultiplier: 1,
      options: [
        { id: "a", text: "2", isCorrect: true },
        { id: "b", text: "3", isCorrect: true },
        { id: "c", text: "4", isCorrect: false },
      ],
    };

    const full = gradeAnswer(multiQ, { optionIds: ["a", "b"] }, 0, 0);
    expect(full.isCorrect).toBe(true);
    expect(full.basePoints).toBe(1000);

    const partial = gradeAnswer(multiQ, { optionIds: ["a"] }, 0, 0);
    expect(partial.isCorrect).toBe(true);
    expect(partial.basePoints).toBe(500);

    const wrongPick = gradeAnswer(multiQ, { optionIds: ["a", "c"] }, 0, 0);
    expect(wrongPick.isCorrect).toBe(false);
    expect(wrongPick.totalEarned).toBe(0);
  });

  it("grades type_answer case-insensitively with double points", () => {
    const typeQ: Question = {
      id: "q3",
      type: "type_answer",
      prompt: "Symbol for gold?",
      timeLimitSec: 20,
      pointsMultiplier: 2,
      options: [],
      acceptedAnswers: ["Au"],
    };

    const res = gradeAnswer(typeQ, { text: "  au! " }, 0, 0);
    expect(res.isCorrect).toBe(true);
    expect(res.basePoints).toBe(2000);
  });

  it("marks poll answers as valid with 0 points", () => {
    const pollQ: Question = {
      id: "q4",
      type: "poll",
      prompt: "Favorite snack?",
      timeLimitSec: 15,
      pointsMultiplier: 0,
      options: [
        { id: "a", text: "Pizza", isCorrect: true },
        { id: "b", text: "Tacos", isCorrect: true },
      ],
    };

    const res = gradeAnswer(pollQ, { optionIds: ["a"] }, 2000, 3);
    expect(res.isPoll).toBe(true);
    expect(res.totalEarned).toBe(0);
  });
});
