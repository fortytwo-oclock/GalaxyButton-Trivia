import React, { useState } from "react";
import { Button, Card, Chip, Input } from "@heroui/react";
import { Sparkles, ArrowLeft } from "lucide-react";
import type { QuestionType, Quiz } from "../../shared/types";
import { generateAIQuiz } from "../lib/api";
import { TurnstileWidget, useTurnstileEnabled } from "./TurnstileWidget";

const ALL_TYPES: Array<{ id: QuestionType; label: string }> = [
  { id: "quiz", label: "4-Choice" },
  { id: "true_false", label: "True / False" },
  { id: "multi_select", label: "Multi-Select" },
  { id: "type_answer", label: "Type Answer" },
  { id: "poll", label: "Fun Poll" },
];

interface AIGeneratorPageProps {
  onGenerated: (quiz: Quiz, note?: string) => void;
  onBack: () => void;
}

export function AIGeneratorPage({ onGenerated, onBack }: AIGeneratorPageProps) {
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [count, setCount] = useState(6);
  const [types, setTypes] = useState<QuestionType[]>(["quiz", "true_false", "multi_select"]);
  const [authorName, setAuthorName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turnstileEnabled = useTurnstileEnabled();
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileKey, setTurnstileKey] = useState(0);

  const toggleType = (t: QuestionType) => {
    setTypes((prev) => {
      if (prev.includes(t)) return prev.length > 1 ? prev.filter((x) => x !== t) : prev;
      return [...prev, t];
    });
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) {
      setError("Enter a topic, theme, or event name.");
      return;
    }
    if (turnstileEnabled && !turnstileToken) {
      setError("Please complete the verification check first.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await generateAIQuiz({
        topic: topic.trim(),
        difficulty,
        count,
        questionTypes: types,
        authorName: authorName.trim() || undefined,
        turnstileToken: turnstileToken || undefined,
      });
      onGenerated(res.quiz, res.note);
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI generation failed.");
    } finally {
      setLoading(false);
      setTurnstileToken("");
      setTurnstileKey((k) => k + 1);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 sm:py-10 space-y-4">
      <Button variant="ghost" onPress={onBack}>
        <ArrowLeft size={16} /> Back to Home
      </Button>

      <Card className="shadow-xl">
        <Card.Header className="flex-col items-start gap-2">
          <Chip color="warning" variant="soft" className="font-bold">
            🪐 Powered by Galaxy Button AI
          </Chip>
          <Card.Title className="text-2xl sm:text-3xl font-black">✨ AI Quiz Studio</Card.Title>
          <Card.Description>
            Describe any topic and we&apos;ll draft a complete trivia game you can edit and host immediately.
          </Card.Description>
        </Card.Header>

        <Card.Content>
          <form onSubmit={handleGenerate} className="space-y-5">
            {error && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-600 dark:text-red-300 text-sm font-semibold">
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-sm font-bold block">Topic or Theme *</label>
              <Input
                fullWidth
                placeholder="e.g. 90s Cartoons, Michigan Upper Peninsula, Space Exploration..."
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
              <div className="space-y-1">
                <label className="text-sm font-bold block">Difficulty</label>
                <select
                  className="gb-select w-full"
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as "easy" | "medium" | "hard")}
                >
                  <option value="easy">Easy (Family)</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard (Trivia Buffs)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-sm font-bold block">Questions: {count}</label>
                <input
                  type="range"
                  min={3}
                  max={15}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  className="w-full accent-[var(--accent)]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-sm font-bold block">Your Name</label>
                <Input
                  fullWidth
                  placeholder="Optional"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-sm font-bold block">Question Types</span>
              <div className="flex flex-wrap gap-2">
                {ALL_TYPES.map((t) => {
                  const active = types.includes(t.id);
                  return (
                    <Button
                      key={t.id}
                      size="sm"
                      variant={active ? "primary" : "secondary"}
                      onPress={() => toggleType(t.id)}
                      className="font-semibold"
                    >
                      {t.label}
                    </Button>
                  );
                })}
              </div>
            </div>

            <TurnstileWidget
              key={turnstileKey}
              onToken={setTurnstileToken}
              className="flex justify-center"
            />

            <Button
              type="submit"
              size="lg"
              variant="primary"
              fullWidth
              isDisabled={loading || (turnstileEnabled && !turnstileToken)}
              className="font-black text-base"
            >
              <Sparkles size={20} /> {loading ? "Generating your quiz..." : "Generate Quiz"}
            </Button>
          </form>
        </Card.Content>
      </Card>
    </div>
  );
}
