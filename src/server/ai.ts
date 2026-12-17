import crypto from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import type { FactCheckItem, Question, QuestionType, Quiz } from "../shared/types.js";
import type { FakeFactPrompt, PartyMode, QuipPrompt, SketchPrompt } from "../shared/partyTypes.js";
import { normalizeTextAnswer } from "../shared/scoring.js";
import { DEFAULT_GEMINI_MODEL } from "./security.js";

export interface GenerateQuizInput {
  topic: string;
  difficulty: "easy" | "medium" | "hard";
  count: number;
  questionTypes: QuestionType[];
  authorName?: string;
}

export interface GenerateQuizOutput {
  quiz: Quiz;
  source: "gemini" | "ollama" | "ollama-fallback" | "openai" | "offline-template";
  note?: string;
}

const VALID_TYPES: QuestionType[] = [
  "quiz",
  "true_false",
  "multi_select",
  "type_answer",
  "poll",
];

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
}

async function callGeminiGrounded(
  systemPrompt: string,
  userPrompt: string
): Promise<Record<string, unknown> | null> {
  const client = getGeminiClient();
  if (!client) return null;
  const model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const useSearch = process.env.GEMINI_USE_SEARCH === "true";

  const makeCall = async (withSearch: boolean) =>
    client.interactions.create({
      model,
      system_instruction: systemPrompt,
      input: userPrompt,
      ...(withSearch ? { tools: [{ type: "google_search" as const }] } : {}),
      store: false,
    });

  let interaction;
  if (useSearch) {
    try {
      interaction = await makeCall(true);
    } catch {
      interaction = await makeCall(false);
    }
  } else {
    interaction = await makeCall(false);
  }

  const text = interaction.output_text ?? "";
  return extractJsonObject(text);
}

function deduplicateOptions(
  rawOpts: Array<Record<string, unknown>>,
  isPoll: boolean
): Array<{ id: string; text: string; isCorrect: boolean }> {
  const seen = new Set<string>();
  const deduped: Array<{ id: string; text: string; isCorrect: boolean }> = [];

  for (const o of rawOpts) {
    const text = String(o.text ?? "").trim();
    if (!text) continue;
    const norm = normalizeTextAnswer(text);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const idx = deduped.length;
    deduped.push({
      id: ["a", "b", "c", "d"][idx] ?? `o${idx}`,
      text,
      isCorrect: isPoll ? true : Boolean(o.isCorrect),
    });
    if (deduped.length >= 4) break;
  }

  return deduped;
}

export function sanitizeGeneratedQuestions(raw: unknown[], requestedTypes: QuestionType[]): Question[] {
  const result: Question[] = [];
  const seenPrompts = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Record<string, unknown>;
    if (!item || typeof item.prompt !== "string" || !item.prompt.trim()) continue;

    const promptNorm = normalizeTextAnswer(item.prompt);
    if (seenPrompts.has(promptNorm)) continue;
    seenPrompts.add(promptNorm);

    const rawType =
      typeof item.type === "string" && VALID_TYPES.includes(item.type as QuestionType)
        ? (item.type as QuestionType)
        : requestedTypes[i % requestedTypes.length] ?? "quiz";

    const id = `ai-q-${i + 1}-${crypto.randomUUID().slice(0, 6)}`;
    const timeLimitSec =
      typeof item.timeLimitSec === "number" && item.timeLimitSec >= 10 && item.timeLimitSec <= 60
        ? Math.round(item.timeLimitSec)
        : 20;
    const explanation = typeof item.explanation === "string" ? item.explanation.trim() : undefined;

    if (rawType === "type_answer") {
      const seenAns = new Set<string>();
      const accepted = (Array.isArray(item.acceptedAnswers) ? item.acceptedAnswers : [])
        .map((a) => String(a).trim())
        .filter((a) => {
          const n = normalizeTextAnswer(a);
          if (!n || seenAns.has(n)) return false;
          seenAns.add(n);
          return true;
        });
      if (accepted.length === 0) continue;
      result.push({
        id,
        type: "type_answer",
        prompt: item.prompt.trim(),
        timeLimitSec,
        pointsMultiplier: 1,
        options: [],
        acceptedAnswers: accepted,
        explanation,
      });
    } else if (rawType === "true_false") {
      const rawOpts = Array.isArray(item.options) ? (item.options as Array<Record<string, unknown>>) : [];
      const trueCorrect = rawOpts.some(
        (o) => String(o.text ?? "").toLowerCase().includes("true") && Boolean(o.isCorrect)
      );
      result.push({
        id,
        type: "true_false",
        prompt: item.prompt.trim(),
        timeLimitSec: 15,
        pointsMultiplier: 1,
        options: [
          { id: "true", text: "True", isCorrect: trueCorrect },
          { id: "false", text: "False", isCorrect: !trueCorrect },
        ],
        explanation,
      });
    } else {
      const rawOpts = Array.isArray(item.options) ? (item.options as Array<Record<string, unknown>>) : [];
      const opts = deduplicateOptions(rawOpts, rawType === "poll");
      if (opts.length < 2) continue;

      if (rawType === "quiz") {
        // Ensure exactly 1 correct option
        const firstCorrect = opts.findIndex((o) => o.isCorrect);
        opts.forEach((o, idx) => {
          o.isCorrect = idx === (firstCorrect >= 0 ? firstCorrect : 0);
        });
      } else if (rawType === "multi_select" && !opts.some((o) => o.isCorrect)) {
        opts[0].isCorrect = true;
      }

      result.push({
        id,
        type: rawType,
        prompt: item.prompt.trim(),
        timeLimitSec,
        pointsMultiplier: rawType === "poll" ? 0 : 1,
        options: opts,
        explanation,
      });
    }
  }
  return result;
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function callOllama(
  baseUrl: string,
  apiKey: string | undefined,
  model: string,
  systemPrompt: string,
  userPrompt: string
): Promise<Record<string, unknown> | null> {
  const url = `${baseUrl.replace(/\/$/, "")}/api/chat`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "GalaxyButton/2.0",
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const payload: Record<string, unknown> = {
    model,
    stream: false,
    format: "json",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
  };

  if (model.toLowerCase().startsWith("qwen3")) {
    payload.think = false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { message?: { content?: string }; response?: string };
    const content = data.message?.content ?? data.response ?? "";
    return extractJsonObject(content);
  } finally {
    clearTimeout(timeout);
  }
}

function buildOfflineFallbackQuiz(input: GenerateQuizInput): Quiz {
  const now = Date.now();
  const topic = input.topic.trim();
  const types = input.questionTypes.length > 0 ? input.questionTypes : (["quiz", "true_false"] as QuestionType[]);
  const questions: Question[] = [];

  for (let i = 0; i < input.count; i++) {
    const qType = types[i % types.length];
    const id = `tpl-q-${i + 1}`;
    if (qType === "true_false") {
      questions.push({
        id,
        type: "true_false",
        prompt: `True or False: ${topic} question #${i + 1} (edit me in the quiz editor!)`,
        timeLimitSec: 15,
        pointsMultiplier: 1,
        options: [
          { id: "true", text: "True", isCorrect: true },
          { id: "false", text: "False", isCorrect: false },
        ],
      });
    } else if (qType === "multi_select") {
      questions.push({
        id,
        type: "multi_select",
        prompt: `Which of the following relate to ${topic}? (Select all that apply)`,
        timeLimitSec: 25,
        pointsMultiplier: 1,
        options: [
          { id: "a", text: `${topic} Key Fact A`, isCorrect: true },
          { id: "b", text: `${topic} Key Fact B`, isCorrect: true },
          { id: "c", text: "Distractor Option C", isCorrect: false },
          { id: "d", text: "Distractor Option D", isCorrect: false },
        ],
      });
    } else if (qType === "type_answer") {
      questions.push({
        id,
        type: "type_answer",
        prompt: `Name a famous milestone or term from ${topic} (question #${i + 1}):`,
        timeLimitSec: 20,
        pointsMultiplier: 1,
        options: [],
        acceptedAnswers: [topic],
      });
    } else if (qType === "poll") {
      questions.push({
        id,
        type: "poll",
        prompt: `Poll: What's your favorite part of ${topic}?`,
        timeLimitSec: 15,
        pointsMultiplier: 0,
        options: [
          { id: "a", text: "The classics", isCorrect: true },
          { id: "b", text: "Modern twists", isCorrect: true },
          { id: "c", text: "Hidden gems", isCorrect: true },
          { id: "d", text: "All of it!", isCorrect: true },
        ],
      });
    } else {
      questions.push({
        id,
        type: "quiz",
        prompt: `${topic} Trivia #${i + 1} (${input.difficulty} — customize prompt & answers)`,
        timeLimitSec: 20,
        pointsMultiplier: 1,
        options: [
          { id: "a", text: "Correct Answer", isCorrect: true },
          { id: "b", text: "Plausible Distractor 1", isCorrect: false },
          { id: "c", text: "Plausible Distractor 2", isCorrect: false },
          { id: "d", text: "Plausible Distractor 3", isCorrect: false },
        ],
      });
    }
  }

  return {
    id: crypto.randomUUID().slice(0, 12),
    title: `${topic} Trivia`,
    description: `A ${input.difficulty} ${input.count}-question quiz about ${topic}.`,
    category: "General Knowledge",
    tags: [topic.toLowerCase().slice(0, 20), input.difficulty],
    isPublic: true,
    authorName: input.authorName?.trim() || "Galaxy Button AI",
    createdAt: now,
    updatedAt: now,
    playCount: 0,
    questions,
  };
}

function toQuizObject(
  parsed: Record<string, unknown>,
  questions: Question[],
  input: GenerateQuizInput
): Quiz {
  const now = Date.now();
  return {
    id: crypto.randomUUID().slice(0, 12),
    title: String(parsed.title || `${input.topic} Trivia`).trim(),
    description: String(
      parsed.description || `AI-generated ${input.difficulty} quiz about ${input.topic}.`
    ).trim(),
    category: String(parsed.category || "General Knowledge").trim(),
    tags: Array.isArray(parsed.tags)
      ? parsed.tags.map(String).slice(0, 5)
      : [input.topic.toLowerCase()],
    isPublic: true,
    authorName: input.authorName?.trim() || "Galaxy Button AI",
    createdAt: now,
    updatedAt: now,
    playCount: 0,
    questions,
  };
}

export async function generateQuizWithAI(input: GenerateQuizInput): Promise<GenerateQuizOutput> {
  const count = Math.min(15, Math.max(3, Math.round(input.count || 5)));
  const types = input.questionTypes.length > 0 ? input.questionTypes : (["quiz", "true_false"] as QuestionType[]);

  const systemPrompt = `You are a meticulous, fact-checked trivia game designer for Galaxy Button.
Verify every single factual claim, location, university, landmark, river, and date carefully before writing a question. Never guess or hallucinate local facts — only include facts you are 100% certain about!
Return ONLY valid JSON matching this exact schema (no markdown, no commentary):
{
  "title": "Catchy Quiz Title",
  "description": "1-sentence description",
  "category": "One of: General Knowledge, Science, History, Pop Culture, Sports, Geography, Food & Drink, Music, Tech",
  "tags": ["tag1", "tag2"],
  "questions": [
    {
      "type": "quiz" | "true_false" | "multi_select" | "type_answer" | "poll",
      "prompt": "Question text",
      "timeLimitSec": 20,
      "options": [{"text": "Option", "isCorrect": true}],
      "acceptedAnswers": ["only for type_answer"],
      "explanation": "Short verified fact"
    }
  ]
}
Strict Rules:
- Generate exactly ${count} accurate, unambiguous, fact-checked questions about "${input.topic}" at ${input.difficulty} difficulty.
- NEVER repeat or duplicate any option text within the same question (all 4 options MUST be 4 completely distinct items).
- For "quiz": 4 distinct options, EXACTLY 1 isCorrect: true.
- For "true_false": 2 options ("True", "False"), EXACTLY 1 isCorrect: true.
- For "multi_select": 4 distinct options, 2 or 3 isCorrect: true — verify EVERY option marked true actually belongs to the prompt!
- For "type_answer": options is [], acceptedAnswers has 1-3 short accepted spellings.
- For "poll": 4 distinct fun opinion options, all isCorrect: true.
- Use only these question types: ${types.join(", ")}.`;

  const userPrompt = `Create a strictly fact-checked ${count}-question ${input.difficulty} trivia quiz about: ${input.topic}. Return ONLY the JSON object.`;

  // 1. Primary: Gemini 4 Hydrogen with Google Search Grounding
  if (process.env.GEMINI_API_KEY) {
    try {
      const parsed = await callGeminiGrounded(systemPrompt, userPrompt);
      if (parsed && Array.isArray(parsed.questions)) {
        const questions = sanitizeGeneratedQuestions(parsed.questions, types);
        if (questions.length > 0) {
          return { source: "gemini", quiz: toQuizObject(parsed, questions, input) };
        }
      }
    } catch (err) {
      console.error("Gemini quiz generation error:", err);
    }
  }

  // 2. Fallback: Primary Ollama (ms-ollama-0 via Pangolin)
  const ollamaUrl = process.env.OLLAMA_BASE_URL;
  const ollamaKey = process.env.OLLAMA_API_KEY;
  const ollamaModel = process.env.OLLAMA_MODEL || "qwen3:14b";

  if (ollamaUrl) {
    try {
      const parsed = await callOllama(ollamaUrl, ollamaKey, ollamaModel, systemPrompt, userPrompt);
      if (parsed && Array.isArray(parsed.questions)) {
        const questions = sanitizeGeneratedQuestions(parsed.questions, types);
        if (questions.length > 0) {
          return { source: "ollama", quiz: toQuizObject(parsed, questions, input) };
        }
      }
    } catch {
      // fall through
    }
  }

  // 3. Fallback: Secondary Ollama
  const ollamaFallback = process.env.OLLAMA_FALLBACK_URL;
  if (ollamaFallback) {
    try {
      const parsed = await callOllama(
        ollamaFallback,
        process.env.OLLAMA_FALLBACK_API_KEY || ollamaKey,
        ollamaModel,
        systemPrompt,
        userPrompt
      );
      if (parsed && Array.isArray(parsed.questions)) {
        const questions = sanitizeGeneratedQuestions(parsed.questions, types);
        if (questions.length > 0) {
          return { source: "ollama-fallback", quiz: toQuizObject(parsed, questions, input) };
        }
      }
    } catch {
      // fall through
    }
  }

  // 4. Offline / starter template fallback
  return {
    source: "offline-template",
    note: "Generated a ready-to-edit starter template (AI backend unreachable or unconfigured).",
    quiz: buildOfflineFallbackQuiz({ ...input, count, questionTypes: types }),
  };
}

export async function factCheckQuizWithAI(
  questions: Question[]
): Promise<{ results: FactCheckItem[]; source: "gemini" | "ollama" | "local" }> {
  const localChecks = new Map<string, string>();
  for (const q of questions) {
    if (q.type === "poll") continue;
    const seen = new Set<string>();
    for (const opt of q.options) {
      const n = normalizeTextAnswer(opt.text);
      if (n && seen.has(n)) {
        localChecks.set(q.id, `Duplicate answer option detected: "${opt.text.trim()}"`);
        break;
      }
      if (n) seen.add(n);
    }
  }

  const checkable = questions.filter((q) => q.type !== "poll");
  if (checkable.length === 0) {
    return {
      source: "local",
      results: questions.map((q) => ({ questionId: q.id, status: "skipped" })),
    };
  }

  const systemPrompt = `You are a strict trivia fact-checker.
Carefully verify EVERY question, EVERY answer option, EVERY isCorrect flag, and check for duplicate options or factual inaccuracies (geography, landmarks, rivers, universities, dates, sports, science, history).
Return ONLY valid JSON:
{
  "results": [
    {
      "questionId": "exact question id",
      "status": "verified" | "flagged",
      "issue": "Clear 1-sentence explanation ONLY if flagged",
      "suggestedFix": {
        "prompt": "corrected prompt if needed",
        "options": [{"id": "a", "text": "distinct option", "isCorrect": true}],
        "acceptedAnswers": ["only for type_answer"],
        "explanation": "accurate short explanation"
      }
    }
  ]
}
Rules:
- Flag ANY question with a wrong answer, misleading/ambiguous wording, wrong isCorrect flag, or duplicate answer options.
- Whenever status is "flagged", ALWAYS provide a complete, accurate "suggestedFix" with 4 distinct options (for quiz/multi_select) or 2 options (for true_false) or acceptedAnswers (for type_answer).`;

  const userPrompt = `Strictly fact-check these trivia questions and return ONLY the JSON object:\n${JSON.stringify(
    checkable.map((q) => ({
      questionId: q.id,
      type: q.type,
      prompt: q.prompt,
      options: q.options,
      acceptedAnswers: q.acceptedAnswers,
      explanation: q.explanation,
    }))
  )}`;

  let parsed: Record<string, unknown> | null = null;
  let source: "gemini" | "ollama" | "local" = "local";

  if (process.env.GEMINI_API_KEY) {
    try {
      parsed = await callGeminiGrounded(systemPrompt, userPrompt);
      if (parsed) source = "gemini";
    } catch (err) {
      console.error("Gemini fact-check error:", err);
    }
  }

  if (!parsed && process.env.OLLAMA_BASE_URL) {
    try {
      parsed = await callOllama(
        process.env.OLLAMA_BASE_URL,
        process.env.OLLAMA_API_KEY,
        process.env.OLLAMA_MODEL || "qwen3:14b",
        systemPrompt,
        userPrompt
      );
      if (parsed) source = "ollama";
    } catch {
      // fall back to local duplicate checks
    }
  }

  const aiById = new Map<string, FactCheckItem>();
  if (parsed && Array.isArray(parsed.results)) {
    for (const raw of parsed.results as Array<Record<string, unknown>>) {
      const qid = String(raw.questionId ?? "");
      if (!qid) continue;
      const status = raw.status === "flagged" ? "flagged" : "verified";
      const fixRaw = raw.suggestedFix as Record<string, unknown> | undefined;
      const origQ = questions.find((q) => q.id === qid);

      let suggestedFix: FactCheckItem["suggestedFix"];
      if (status === "flagged" && fixRaw && origQ) {
        const fixedOpts = Array.isArray(fixRaw.options)
          ? deduplicateOptions(fixRaw.options as Array<Record<string, unknown>>, false)
          : undefined;
        suggestedFix = {
          prompt: typeof fixRaw.prompt === "string" && fixRaw.prompt.trim() ? fixRaw.prompt.trim() : origQ.prompt,
          options: fixedOpts && fixedOpts.length >= 2 ? fixedOpts : undefined,
          acceptedAnswers: Array.isArray(fixRaw.acceptedAnswers)
            ? fixRaw.acceptedAnswers.map((a) => String(a).trim()).filter(Boolean)
            : undefined,
          explanation:
            typeof fixRaw.explanation === "string" && fixRaw.explanation.trim()
              ? fixRaw.explanation.trim()
              : origQ.explanation,
        };
      }

      aiById.set(qid, {
        questionId: qid,
        status,
        issue: typeof raw.issue === "string" ? raw.issue.trim() : undefined,
        suggestedFix,
      });
    }
  }

  const results: FactCheckItem[] = questions.map((q) => {
    if (q.type === "poll") return { questionId: q.id, status: "skipped" };
    const localDup = localChecks.get(q.id);
    const ai = aiById.get(q.id);
    if (ai) {
      if (localDup && ai.status !== "flagged") {
        return { questionId: q.id, status: "flagged", issue: localDup };
      }
      return ai;
    }
    if (localDup) {
      return { questionId: q.id, status: "flagged", issue: localDup };
    }
    return { questionId: q.id, status: "verified" };
  });

  return { results, source };
}

export async function generatePartyDeckWithAI(
  mode: PartyMode,
  theme: string,
  count = 10
): Promise<{
  quips?: QuipPrompt[];
  fakeFacts?: FakeFactPrompt[];
  sketches?: SketchPrompt[];
  source: "gemini" | "ollama" | "fallback";
}> {
  if (!theme.trim()) return { source: "fallback" };

  let systemPrompt = "";
  let userPrompt = "";

  if (mode === "quip_wars") {
    systemPrompt = `You write hilarious, family-friendly Quiplash-style party game prompts.
Return ONLY valid JSON: { "prompts": ["prompt 1", "prompt 2", ...] }
Rules:
- Exactly ${count} short, punchy, open-ended comedy prompts inspired by "${theme}".
- Keep every prompt PG / family-friendly and under 90 characters.`;
    userPrompt = `Write ${count} funny Quiplash prompts about: ${theme}`;
  } else if (mode === "fake_fact") {
    systemPrompt = `You write weird-but-TRUE Fibbage-style fill-in-the-blank trivia facts.
Only include 100% real, verified facts!
Return ONLY valid JSON: { "facts": [{ "fact": "Sentence with _____ for the blank.", "truth": "short 1-3 word real answer" }] }
Rules:
- Exactly ${count} real, verified, surprising facts related to "${theme}".
- Every "fact" MUST contain "_____" exactly once where the truth goes.`;
    userPrompt = `Write ${count} real, weird-but-true Fibbage facts about: ${theme}. Return ONLY JSON.`;
  } else {
    systemPrompt = `You write silly, visual Drawful-style drawing prompts that are funny to sketch on a phone.
Return ONLY valid JSON: { "prompts": ["funny visual phrase 1", ...] }
Rules:
- Exactly ${count} short, concrete, absurd visual prompts (3-7 words each) inspired by "${theme}".
- Family-friendly and fun to draw badly!`;
    userPrompt = `Write ${count} silly drawing prompts about: ${theme}`;
  }

  let parsed: Record<string, unknown> | null = null;
  let source: "gemini" | "ollama" | "fallback" = "fallback";

  if (process.env.GEMINI_API_KEY) {
    try {
      parsed = await callGeminiGrounded(systemPrompt, userPrompt);
      if (parsed) source = "gemini";
    } catch {
      // fall through to Ollama
    }
  }

  if (!parsed && process.env.OLLAMA_BASE_URL) {
    try {
      parsed = await callOllama(
        process.env.OLLAMA_BASE_URL,
        process.env.OLLAMA_API_KEY,
        process.env.OLLAMA_MODEL || "qwen3:14b",
        systemPrompt,
        userPrompt
      );
      if (parsed) source = "ollama";
    } catch {
      // fall through
    }
  }

  if (!parsed) return { source: "fallback" };

  if (mode === "quip_wars" && Array.isArray(parsed.prompts)) {
    const quips = parsed.prompts
      .map((p, i) => ({ id: `ai-qp-${i}`, prompt: String(p).trim() }))
      .filter((p) => p.prompt.length > 5);
    if (quips.length >= 3) return { quips, source };
  }

  if (mode === "fake_fact" && Array.isArray(parsed.facts)) {
    const fakeFacts = (parsed.facts as Array<Record<string, unknown>>)
      .map((f, i) => ({
        id: `ai-ff-${i}`,
        fact: String(f.fact ?? "").trim(),
        truth: String(f.truth ?? "").trim(),
      }))
      .filter((f) => f.fact.includes("_____") && f.truth.length > 0);
    if (fakeFacts.length >= 2) return { fakeFacts, source };
  }

  if (mode === "sketch_signal" && Array.isArray(parsed.prompts)) {
    const sketches = parsed.prompts
      .map((p, i) => ({ id: `ai-sk-${i}`, prompt: String(p).trim() }))
      .filter((p) => p.prompt.length > 3);
    if (sketches.length >= 2) return { sketches, source };
  }

  return { source: "fallback" };
}
