import type { Question, QuestionType, Quiz } from "./types.js";

export const CSV_TEMPLATE = `Type,Prompt,Option1,Option2,Option3,Option4,Correct,Time,Points,Explanation
quiz,"Which planet is known as the Red Planet?",Mercury,Venus,Mars,Jupiter,3,20,1,"Mars gets its red color from iron oxide dust."
true_false,"Light travels faster than sound.",True,False,,,1,15,1,"Light travels at ~300,000 km/s vs sound at ~343 m/s."
multi_select,"Select ALL primary additive (RGB) colors:",Red,Green,Yellow,Blue,"1,2,4",25,1,"Screens mix Red, Green, and Blue light."
type_answer,"What is the chemical symbol for Water?",,,,,"H2O|h2o",20,2,"Two hydrogen atoms bonded to one oxygen atom."
poll,"Best movie genre for game night?",Sci-Fi,Comedy,Action,Mystery,,15,0,"No wrong answers!"
`;

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

export function parseQuizCsv(csvText: string, title = "Imported CSV Quiz"): Quiz {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new Error("CSV must include a header row and at least one question row.");
  }

  const questions: Question[] = [];
  const validTypes: QuestionType[] = ["quiz", "true_false", "multi_select", "type_answer", "poll"];

  for (let r = 1; r < lines.length; r++) {
    const cols = parseCsvLine(lines[r]);
    if (cols.length < 2 || !cols[1]) continue;

    const rawType = (cols[0] || "quiz").toLowerCase().replace(/\s+/g, "_") as QuestionType;
    const type: QuestionType = validTypes.includes(rawType) ? rawType : "quiz";
    const prompt = cols[1];
    const optTexts = [cols[2], cols[3], cols[4], cols[5]].filter((v) => Boolean(v));
    const correctRaw = cols[6] || "1";
    const timeLimitSec = Math.min(60, Math.max(10, Number(cols[7]) || 20));
    const rawPts = Number(cols[8]);
    const pointsMultiplier: 0 | 1 | 2 =
      type === "poll" ? 0 : rawPts === 2 ? 2 : rawPts === 0 ? 0 : 1;
    const explanation = cols[9] || undefined;

    const id = `csv-q-${r}`;

    if (type === "type_answer") {
      const acceptedAnswers = correctRaw
        .split(/[|;,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (acceptedAnswers.length === 0) continue;
      questions.push({
        id,
        type,
        prompt,
        timeLimitSec,
        pointsMultiplier,
        options: [],
        acceptedAnswers,
        explanation,
      });
    } else if (type === "true_false") {
      const isTrue = /^(1|true|t|yes)$/i.test(correctRaw);
      questions.push({
        id,
        type,
        prompt,
        timeLimitSec,
        pointsMultiplier,
        options: [
          { id: "true", text: "True", isCorrect: isTrue },
          { id: "false", text: "False", isCorrect: !isTrue },
        ],
        explanation,
      });
    } else {
      const correctIndices = new Set(
        correctRaw
          .split(/[|;,\s]+/)
          .map((n) => Number(n) - 1)
          .filter((n) => Number.isFinite(n) && n >= 0)
      );
      if (optTexts.length < 2) continue;
      const options = optTexts.map((text, idx) => ({
        id: ["a", "b", "c", "d"][idx] ?? `o${idx}`,
        text,
        isCorrect: type === "poll" ? true : correctIndices.has(idx),
      }));
      if (type !== "poll" && !options.some((o) => o.isCorrect)) {
        options[0].isCorrect = true;
      }
      questions.push({
        id,
        type,
        prompt,
        timeLimitSec,
        pointsMultiplier,
        options,
        explanation,
      });
    }
  }

  if (questions.length === 0) {
    throw new Error("No valid questions found in the CSV file.");
  }

  const now = Date.now();
  return {
    id: "",
    title,
    description: `Imported ${questions.length} questions from CSV.`,
    category: "General Knowledge",
    tags: ["imported", "csv"],
    isPublic: true,
    authorName: "Host",
    createdAt: now,
    updatedAt: now,
    playCount: 0,
    questions,
  };
}
