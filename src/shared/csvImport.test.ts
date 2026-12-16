import { describe, expect, it } from "vitest";
import { CSV_TEMPLATE, parseQuizCsv } from "./csvImport.js";

describe("parseQuizCsv", () => {
  it("parses all 5 question types from the CSV template", () => {
    const quiz = parseQuizCsv(CSV_TEMPLATE, "Sample CSV");
    expect(quiz.title).toBe("Sample CSV");
    expect(quiz.questions).toHaveLength(5);
    expect(quiz.questions.map((q) => q.type)).toEqual([
      "quiz",
      "true_false",
      "multi_select",
      "type_answer",
      "poll",
    ]);
    expect(quiz.questions[0].options[2].isCorrect).toBe(true);
    expect(quiz.questions[2].options.filter((o) => o.isCorrect)).toHaveLength(3);
    expect(quiz.questions[3].acceptedAnswers).toEqual(["H2O", "h2o"]);
    expect(quiz.questions[4].pointsMultiplier).toBe(0);
  });
});
