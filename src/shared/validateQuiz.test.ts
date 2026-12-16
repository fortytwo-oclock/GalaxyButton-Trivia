import { describe, expect, it } from "vitest";
import { parseQuizCsv, CSV_TEMPLATE } from "./csvImport.js";
import { SAMPLE_QUIZZES } from "./sampleQuizzes.js";
import { quizShapeError } from "./validateQuiz.js";

describe("quizShapeError", () => {
  it("accepts the built-in quizzes and the CSV template", () => {
    for (const quiz of [...SAMPLE_QUIZZES, parseQuizCsv(CSV_TEMPLATE)]) {
      expect(quizShapeError(quiz)).toBeNull();
    }
  });

  it("rejects data that would break the library or a game", () => {
    const good = SAMPLE_QUIZZES[0];
    expect(quizShapeError({ ...good, questions: [null] })).toMatch(/Question 1/);
    expect(quizShapeError({ ...good, tags: "oops" })).toMatch(/tags/);
    expect(quizShapeError({ ...good, questions: [{ ...good.questions[0], options: 5 }] })).toMatch(/options/);
    expect(
      quizShapeError({ ...good, questions: [{ ...good.questions[0], acceptedAnswers: "x" }] })
    ).toMatch(/accepted/);
  });
});
