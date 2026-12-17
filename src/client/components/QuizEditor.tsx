import React, { useEffect, useState } from "react";
import { Button, Card, Chip, Input, Spinner, Switch, TextArea } from "@heroui/react";
import {
  Plus,
  Trash2,
  Save,
  Play,
  ArrowUp,
  ArrowDown,
  Image as ImageIcon,
  CheckCircle2,
  Circle,
  ShieldCheck,
  AlertTriangle,
  Wand2,
} from "lucide-react";
import type { FactCheckItem, Question, QuestionType, Quiz } from "../../shared/types";
import { normalizeTextAnswer } from "../../shared/scoring";
import { compressImageFile, createRoom, factCheckQuiz, getQuiz, saveQuiz } from "../lib/api";
import { TurnstileWidget, useTurnstileEnabled } from "./TurnstileWidget";

const CATEGORIES = [
  "General Knowledge",
  "Pop Culture",
  "Science",
  "History",
  "Sports",
  "Geography",
  "Food & Drink",
  "Music",
  "Tech",
];

function createBlankQuestion(type: QuestionType = "quiz"): Question {
  const id = `q-${crypto.randomUUID().slice(0, 8)}`;
  if (type === "true_false") {
    return {
      id,
      type,
      prompt: "",
      timeLimitSec: 15,
      pointsMultiplier: 1,
      options: [
        { id: "true", text: "True", isCorrect: true },
        { id: "false", text: "False", isCorrect: false },
      ],
    };
  }
  if (type === "type_answer") {
    return {
      id,
      type,
      prompt: "",
      timeLimitSec: 20,
      pointsMultiplier: 1,
      options: [],
      acceptedAnswers: [""],
    };
  }
  return {
    id,
    type,
    prompt: "",
    timeLimitSec: 20,
    pointsMultiplier: type === "poll" ? 0 : 1,
    options: [
      { id: "a", text: "", isCorrect: true },
      { id: "b", text: "", isCorrect: type === "poll" },
      { id: "c", text: "", isCorrect: type === "poll" },
      { id: "d", text: "", isCorrect: type === "poll" },
    ],
  };
}

function createBlankQuiz(): Quiz {
  const now = Date.now();
  return {
    id: "",
    title: "",
    description: "",
    category: "General Knowledge",
    tags: [],
    isPublic: true,
    authorName: "Host",
    createdAt: now,
    updatedAt: now,
    playCount: 0,
    questions: [createBlankQuestion("quiz")],
  };
}

interface QuizEditorProps {
  quizId?: string;
  initialQuiz?: Quiz;
  initialNotice?: string;
  onSaved: (quiz: Quiz) => void;
  onHostCreated: (pin: string, hostToken: string) => void;
  onCancel: () => void;
}

export function QuizEditor({
  quizId,
  initialQuiz,
  initialNotice,
  onSaved,
  onHostCreated,
  onCancel,
}: QuizEditorProps) {
  const [quiz, setQuiz] = useState<Quiz>(initialQuiz ?? createBlankQuiz());
  const [activeIdx, setActiveIdx] = useState(0);
  const [loading, setLoading] = useState(Boolean(quizId && !initialQuiz));
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [factChecks, setFactChecks] = useState<Record<string, FactCheckItem>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const turnstileEnabled = useTurnstileEnabled();
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileKey, setTurnstileKey] = useState(0);

  useEffect(() => {
    if (!quizId || initialQuiz) return;
    setLoading(true);
    getQuiz(quizId)
      .then((q) => {
        setQuiz(q);
        setActiveIdx(0);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load quiz"))
      .finally(() => setLoading(false));
  }, [quizId, initialQuiz]);

  const currentQ = quiz.questions[activeIdx] ?? quiz.questions[0];

  const updateQuestion = (idx: number, patch: Partial<Question>) => {
    setQuiz((prev) => ({
      ...prev,
      questions: prev.questions.map((q, i) => (i === idx ? { ...q, ...patch } : q)),
    }));
  };

  const changeQuestionType = (idx: number, newType: QuestionType) => {
    const old = quiz.questions[idx];
    const template = createBlankQuestion(newType);
    updateQuestion(idx, {
      ...template,
      id: old.id,
      prompt: old.prompt,
      imageUrl: old.imageUrl,
      explanation: old.explanation,
    });
  };

  const moveQuestion = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= quiz.questions.length) return;
    setQuiz((prev) => {
      const next = [...prev.questions];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, questions: next };
    });
    setActiveIdx(target);
  };

  const removeQuestion = (idx: number) => {
    if (quiz.questions.length <= 1) return;
    setQuiz((prev) => ({
      ...prev,
      questions: prev.questions.filter((_, i) => i !== idx),
    }));
    setActiveIdx(Math.max(0, idx - 1));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      updateQuestion(activeIdx, { imageUrl: dataUrl });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image upload failed");
    } finally {
      e.target.value = "";
    }
  };

  const handleFactCheck = async () => {
    setError(null);
    setNotice(null);
    if (turnstileEnabled && !turnstileToken) {
      setError("Please complete the verification check before fact-checking.");
      return;
    }
    setChecking(true);
    try {
      const report = await factCheckQuiz(quiz.questions, turnstileToken || undefined);
      const map: Record<string, FactCheckItem> = {};
      let flaggedCount = 0;
      let verifiedCount = 0;
      for (const item of report.results) {
        map[item.questionId] = item;
        if (item.status === "flagged") flaggedCount++;
        if (item.status === "verified") verifiedCount++;
      }
      setFactChecks(map);
      if (flaggedCount === 0) {
        setNotice(`✅ All ${verifiedCount} questions passed Google-grounded fact-check (${report.source})!`);
      } else {
        setNotice(
          `Fact-check complete (${report.source}): ${verifiedCount} verified, ${flaggedCount} flagged — review and click Apply Fix.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fact-check failed.");
    } finally {
      setChecking(false);
      setTurnstileToken("");
      setTurnstileKey((k) => k + 1);
    }
  };

  const applyFix = (questionId: string) => {
    const fc = factChecks[questionId];
    if (!fc?.suggestedFix) return;
    setQuiz((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => {
        if (q.id !== questionId) return q;
        return {
          ...q,
          prompt: fc.suggestedFix?.prompt ?? q.prompt,
          options: fc.suggestedFix?.options ?? q.options,
          acceptedAnswers: fc.suggestedFix?.acceptedAnswers ?? q.acceptedAnswers,
          explanation: fc.suggestedFix?.explanation ?? q.explanation,
        };
      }),
    }));
    setFactChecks((prev) => ({
      ...prev,
      [questionId]: { questionId, status: "verified" },
    }));
  };

  const applyAllFixes = () => {
    for (const fc of Object.values(factChecks)) {
      if (fc.status === "flagged" && fc.suggestedFix) {
        applyFix(fc.questionId);
      }
    }
    setNotice("✅ Applied all suggested fixes!");
  };

  const validateQuiz = (): string | null => {
    if (!quiz.title.trim()) return "Please enter a quiz title.";
    if (quiz.questions.length === 0) return "Add at least one question.";
    for (let i = 0; i < quiz.questions.length; i++) {
      const q = quiz.questions[i];
      if (!q.prompt.trim()) return `Question ${i + 1} is missing its prompt.`;
      if (q.type === "type_answer") {
        const validAns = (q.acceptedAnswers ?? []).map((a) => a.trim()).filter(Boolean);
        if (validAns.length === 0) return `Question ${i + 1} needs at least one accepted answer.`;
      } else {
        const filled = q.options.filter((o) => o.text.trim());
        if (filled.length < 2) return `Question ${i + 1} needs at least 2 answer options.`;
        const seen = new Set<string>();
        for (const o of filled) {
          const norm = normalizeTextAnswer(o.text);
          if (seen.has(norm)) {
            return `Question ${i + 1} has a duplicate answer option: "${o.text.trim()}".`;
          }
          seen.add(norm);
        }
        if (q.type !== "poll" && !filled.some((o) => o.isCorrect)) {
          return `Question ${i + 1} must have at least one correct answer marked.`;
        }
      }
    }
    return null;
  };

  const cleanQuizForSave = (): Quiz => ({
    ...quiz,
    questions: quiz.questions.map((q) => ({
      ...q,
      options: q.options.filter((o) => o.text.trim()),
      acceptedAnswers: (q.acceptedAnswers ?? []).map((a) => a.trim()).filter(Boolean),
    })),
  });

  const handleSave = async (andHost = false) => {
    setError(null);
    setNotice(null);
    const errMsg = validateQuiz();
    if (errMsg) {
      setError(errMsg);
      return;
    }
    setSaving(true);
    try {
      const saved = await saveQuiz(cleanQuizForSave());
      setQuiz(saved);
      if (andHost) {
        const room = await createRoom(saved.id);
        onHostCreated(room.pin, room.hostToken);
      } else {
        setNotice("Quiz saved!");
        onSaved(saved);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save quiz.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3">
        <Spinner size="lg" />
        <span className="text-sm text-[var(--muted)]">Loading quiz editor...</span>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
          {quiz.id ? "Edit Quiz" : "Create New Quiz"}
        </h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onPress={onCancel}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            isDisabled={checking || saving || (turnstileEnabled && !turnstileToken)}
            onPress={handleFactCheck}
            className="font-bold"
          >
            <ShieldCheck size={16} /> {checking ? "Fact-Checking..." : "Fact-Check"}
          </Button>
          {Object.values(factChecks).some((f) => f.status === "flagged" && f.suggestedFix) && (
            <Button variant="secondary" onPress={applyAllFixes} className="font-bold">
              <Wand2 size={16} /> Apply All Fixes
            </Button>
          )}
          <Button variant="secondary" isDisabled={saving} onPress={() => handleSave(false)}>
            <Save size={16} /> {saving ? "Saving..." : "Save"}
          </Button>
          <Button variant="primary" isDisabled={saving} onPress={() => handleSave(true)} className="font-black">
            <Play size={16} /> Save &amp; Host Live
          </Button>
        </div>
      </div>

      {turnstileEnabled && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="text-xs text-[var(--muted)]">Complete check to enable AI Fact-Check</span>
          <TurnstileWidget key={turnstileKey} onToken={setTurnstileToken} />
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-600 dark:text-red-300 text-sm font-semibold">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sky-700 dark:text-sky-300 text-sm font-semibold">
          {notice}
        </div>
      )}

      {/* Metadata */}
      <Card>
        <Card.Content className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6 space-y-1">
              <label className="text-xs font-bold uppercase text-[var(--muted)]">Quiz Title *</label>
              <Input
                fullWidth
                placeholder="e.g. Friday Night Family Trivia"
                value={quiz.title}
                onChange={(e) => setQuiz({ ...quiz, title: e.target.value })}
              />
            </div>
            <div className="md:col-span-3 space-y-1">
              <label className="text-xs font-bold uppercase text-[var(--muted)]">Category</label>
              <select
                className="gb-select w-full"
                value={quiz.category}
                onChange={(e) => setQuiz({ ...quiz, category: e.target.value })}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3 space-y-1">
              <label className="text-xs font-bold uppercase text-[var(--muted)]">Author</label>
              <Input
                fullWidth
                value={quiz.authorName}
                onChange={(e) => setQuiz({ ...quiz, authorName: e.target.value })}
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
            <Input
              fullWidth
              placeholder="Short description (optional)"
              value={quiz.description}
              onChange={(e) => setQuiz({ ...quiz, description: e.target.value })}
              className="flex-1"
            />
            <Switch
              isSelected={quiz.isPublic}
              onChange={(v) => setQuiz({ ...quiz, isPublic: v })}
            >
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
              <Switch.Content className="text-sm font-semibold">Public in Library</Switch.Content>
            </Switch>
          </div>
        </Card.Content>
      </Card>

      {/* Questions Sidebar + Active Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Card className="lg:col-span-3">
          <Card.Content className="space-y-3">
            <div className="flex items-center justify-between">
              <strong className="text-sm">Questions ({quiz.questions.length})</strong>
              <Button
                size="sm"
                variant="primary"
                onPress={() => {
                  setQuiz((prev) => ({
                    ...prev,
                    questions: [...prev.questions, createBlankQuestion("quiz")],
                  }));
                  setActiveIdx(quiz.questions.length);
                }}
              >
                <Plus size={14} /> Add
              </Button>
            </div>

            <div className="flex lg:flex-col gap-2 overflow-x-auto pb-1 lg:pb-0">
              {quiz.questions.map((q, idx) => (
                <div
                  key={q.id}
                  onClick={() => setActiveIdx(idx)}
                  className={`min-w-[165px] lg:min-w-0 p-2.5 rounded-xl border cursor-pointer flex items-center justify-between gap-2 transition-colors ${
                    idx === activeIdx
                      ? "bg-[var(--accent)]/15 border-[var(--accent)]"
                      : "bg-[var(--surface-secondary)] border-transparent"
                  }`}
                >
                  <div className="overflow-hidden">
                    <div className="text-xs font-extrabold text-[var(--accent)] flex items-center gap-1">
                      <span>Q{idx + 1} • {q.type.replace("_", " ")}</span>
                      {factChecks[q.id]?.status === "verified" && <span title="Verified">✅</span>}
                      {factChecks[q.id]?.status === "flagged" && <span title="Needs fix">⚠️</span>}
                    </div>
                    <div className="text-xs text-[var(--muted)] truncate">
                      {q.prompt || "(Untitled question)"}
                    </div>
                  </div>
                  <div className="flex flex-col">
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      isDisabled={idx === 0}
                      className="w-6 h-6 min-w-0"
                      onPress={() => moveQuestion(idx, -1)}
                    >
                      <ArrowUp size={12} />
                    </Button>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      isDisabled={idx === quiz.questions.length - 1}
                      className="w-6 h-6 min-w-0"
                      onPress={() => moveQuestion(idx, 1)}
                    >
                      <ArrowDown size={12} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card.Content>
        </Card>

        {currentQ && (
          <Card className="lg:col-span-9">
            <Card.Content className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  <select
                    className="gb-select"
                    value={currentQ.type}
                    onChange={(e) => changeQuestionType(activeIdx, e.target.value as QuestionType)}
                  >
                    <option value="quiz">4-Choice Quiz</option>
                    <option value="true_false">True / False</option>
                    <option value="multi_select">Multi-Select</option>
                    <option value="type_answer">Type Answer</option>
                    <option value="poll">Poll (No Points)</option>
                  </select>

                  <select
                    className="gb-select"
                    value={currentQ.timeLimitSec}
                    onChange={(e) =>
                      updateQuestion(activeIdx, { timeLimitSec: Number(e.target.value) })
                    }
                  >
                    {[10, 15, 20, 30, 45, 60].map((s) => (
                      <option key={s} value={s}>
                        {s}s
                      </option>
                    ))}
                  </select>

                  {currentQ.type !== "poll" && (
                    <select
                      className="gb-select"
                      value={currentQ.pointsMultiplier}
                      onChange={(e) =>
                        updateQuestion(activeIdx, {
                          pointsMultiplier: Number(e.target.value) as 0 | 1 | 2,
                        })
                      }
                    >
                      <option value={1}>Standard (1×)</option>
                      <option value={2}>Double (2×)</option>
                      <option value={0}>No Points (0×)</option>
                    </select>
                  )}
                </div>

                <Button
                  size="sm"
                  variant="danger-soft"
                  isDisabled={quiz.questions.length <= 1}
                  onPress={() => removeQuestion(activeIdx)}
                >
                  <Trash2 size={15} /> Delete Q{activeIdx + 1}
                </Button>
              </div>

              {factChecks[currentQ.id]?.status === "flagged" && (
                <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/50 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2 text-sm font-semibold">
                    <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" />
                    <span>{factChecks[currentQ.id].issue || "Potential factual issue detected."}</span>
                  </div>
                  {factChecks[currentQ.id].suggestedFix && (
                    <Button size="sm" variant="primary" onPress={() => applyFix(currentQ.id)}>
                      <Wand2 size={14} /> Apply Fix
                    </Button>
                  )}
                </div>
              )}

              {factChecks[currentQ.id]?.status === "verified" && (
                <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs font-bold flex items-center gap-2">
                  <ShieldCheck size={16} className="text-emerald-500" />
                  Fact-check verified!
                </div>
              )}

              <div className="space-y-1">
                <label className="text-sm font-bold block">Question Prompt *</label>
                <TextArea
                  fullWidth
                  rows={2}
                  placeholder="Ask your trivia question..."
                  value={currentQ.prompt}
                  onChange={(e) => updateQuestion(activeIdx, { prompt: e.target.value })}
                />
              </div>

              {/* Image */}
              <div className="space-y-2">
                <label className="text-sm font-bold block">Question Image (URL or Upload)</label>
                <div className="flex flex-wrap gap-2 items-center">
                  <Input
                    placeholder="https://..."
                    value={
                      currentQ.imageUrl?.startsWith("data:")
                        ? "(Uploaded image attached)"
                        : currentQ.imageUrl ?? ""
                    }
                    onChange={(e) =>
                      updateQuestion(activeIdx, { imageUrl: e.target.value || undefined })
                    }
                    className="flex-1"
                  />
                  <label className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-full bg-[var(--surface-secondary)] text-sm font-semibold cursor-pointer">
                    <ImageIcon size={16} /> Upload
                    <input type="file" accept="image/*" hidden onChange={handleImageUpload} />
                  </label>
                  {currentQ.imageUrl && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => updateQuestion(activeIdx, { imageUrl: undefined })}
                    >
                      Clear
                    </Button>
                  )}
                </div>
                {currentQ.imageUrl && (
                  <img
                    src={currentQ.imageUrl}
                    alt="Preview"
                    className="max-h-40 rounded-xl mx-auto shadow-md"
                  />
                )}
              </div>

              {/* Answers */}
              {currentQ.type === "type_answer" ? (
                <div className="space-y-1">
                  <label className="text-sm font-bold block">
                    Accepted Answers (comma-separated, case-insensitive) *
                  </label>
                  <Input
                    fullWidth
                    placeholder="e.g. Au, Gold"
                    value={(currentQ.acceptedAnswers ?? []).join(", ")}
                    onChange={(e) =>
                      updateQuestion(activeIdx, { acceptedAnswers: e.target.value.split(",") })
                    }
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold">
                      {currentQ.type === "poll"
                        ? "Poll Options"
                        : currentQ.type === "multi_select"
                          ? "Options (mark ALL correct)"
                          : "Options (mark the correct answer)"}
                    </span>
                    <Chip size="sm" variant="soft">
                      Click checkmark to toggle
                    </Chip>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {currentQ.options.map((opt, oIdx) => {
                      const accent = [
                        "border-rose-500/60 bg-rose-500/10",
                        "border-blue-500/60 bg-blue-500/10",
                        "border-amber-500/60 bg-amber-500/10",
                        "border-emerald-500/60 bg-emerald-500/10",
                      ][oIdx % 4];
                      return (
                        <div
                          key={opt.id}
                          className={`flex items-center gap-2 p-2.5 rounded-xl border-2 ${accent}`}
                        >
                          {currentQ.type !== "poll" && (
                            <Button
                              isIconOnly
                              size="sm"
                              variant="ghost"
                              aria-label="Mark correct"
                              className={opt.isCorrect ? "text-emerald-500" : "opacity-50"}
                              onPress={() => {
                                const updated = currentQ.options.map((o, i) => {
                                  if (currentQ.type === "multi_select") {
                                    return i === oIdx ? { ...o, isCorrect: !o.isCorrect } : o;
                                  }
                                  return { ...o, isCorrect: i === oIdx };
                                });
                                updateQuestion(activeIdx, { options: updated });
                              }}
                            >
                              {opt.isCorrect ? <CheckCircle2 size={22} /> : <Circle size={22} />}
                            </Button>
                          )}
                          <Input
                            fullWidth
                            placeholder={`Option ${oIdx + 1}`}
                            disabled={currentQ.type === "true_false"}
                            value={opt.text}
                            onChange={(e) => {
                              const updated = currentQ.options.map((o, i) =>
                                i === oIdx ? { ...o, text: e.target.value } : o
                              );
                              updateQuestion(activeIdx, { options: updated });
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-sm font-bold block">Fun Fact / Explanation (optional)</label>
                <Input
                  fullWidth
                  placeholder="Shown on screen after the timer ends..."
                  value={currentQ.explanation ?? ""}
                  onChange={(e) =>
                    updateQuestion(activeIdx, { explanation: e.target.value || undefined })
                  }
                />
              </div>
            </Card.Content>
          </Card>
        )}
      </div>
    </div>
  );
}
