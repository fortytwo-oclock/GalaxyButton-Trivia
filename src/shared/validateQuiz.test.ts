import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseQuizCsv, CSV_TEMPLATE } from "./csvImport.js";
import { SAMPLE_QUIZZES } from "./sampleQuizzes.js";
import { isSafeImageRef, QUIZ_LIMITS, quizShapeError } from "./validateQuiz.js";

describe("quizShapeError", () => {
  it("accepts the built-in quizzes, CSV template, and trivia JSON packs", () => {
    for (const quiz of [...SAMPLE_QUIZZES, parseQuizCsv(CSV_TEMPLATE)]) {
      expect(quizShapeError(quiz)).toBeNull();
    }
    const triviaDir = path.resolve(process.cwd(), "trivia");
    if (fs.existsSync(triviaDir)) {
      const files = fs.readdirSync(triviaDir).filter((f) => f.endsWith(".galaxybutton.json"));
      for (const file of files) {
        const raw = JSON.parse(fs.readFileSync(path.join(triviaDir, file), "utf-8"));
        expect(quizShapeError(raw), `Pack ${file} should be valid`).toBeNull();
      }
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

  it("enforces size and range bounds", () => {
    const good = SAMPLE_QUIZZES[0];
    expect(quizShapeError({ ...good, title: "a".repeat(QUIZ_LIMITS.maxTitle + 1) })).toMatch(/title/);
    expect(
      quizShapeError({ ...good, tags: Array.from({ length: QUIZ_LIMITS.maxTags + 1 }, (_, i) => `t${i}`) })
    ).toMatch(/tags/);
    expect(
      quizShapeError({ ...good, questions: Array.from({ length: QUIZ_LIMITS.maxQuestions + 1 }, () => good.questions[0]) })
    ).toMatch(/questions/);
    expect(
      quizShapeError({ ...good, questions: [{ ...good.questions[0], timeLimitSec: 1 }] })
    ).toMatch(/timeLimitSec/);
    expect(
      quizShapeError({ ...good, questions: [{ ...good.questions[0], timeLimitSec: 999 }] })
    ).toMatch(/timeLimitSec/);
  });

  it("validates coverImage and imageUrl against safe schemes", () => {
    const good = SAMPLE_QUIZZES[0];
    expect(isSafeImageRef("https://example.com/pic.png")).toBe(true);
    expect(isSafeImageRef("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isSafeImageRef("http://example.com/pic.png")).toBe(false);
    expect(isSafeImageRef("javascript:alert(1)")).toBe(false);
    expect(isSafeImageRef("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")).toBe(false);
    expect(isSafeImageRef({ nested: true })).toBe(false);
    expect(quizShapeError({ ...good, coverImage: "javascript:alert(1)" })).toMatch(/coverImage/);
    expect(
      quizShapeError({ ...good, questions: [{ ...good.questions[0], imageUrl: "http://evil.test/x.png" }] })
    ).toMatch(/imageUrl/);
  });
});
