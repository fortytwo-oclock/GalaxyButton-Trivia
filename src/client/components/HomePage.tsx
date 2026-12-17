import React, { useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  Chip,
  Input,
  Modal,
  Separator,
  Spinner,
  Switch,
} from "@heroui/react";
import {
  Play,
  Plus,
  Sparkles,
  Search,
  Copy,
  Edit3,
  Trash2,
  Upload,
  Download,
  Users,
  Zap,
  FileSpreadsheet,
  Settings2,
} from "lucide-react";
import type { Quiz, QuizSummary, RoomSettings } from "../../shared/types";
import type { PartyMode } from "../../shared/partyTypes";
import { CSV_TEMPLATE, parseQuizCsv } from "../../shared/csvImport";
import { createPartyRoom, createRoom, deleteQuiz, getQuiz, listQuizzes, saveQuiz } from "../lib/api";
import { TurnstileWidget, useTurnstileEnabled } from "./TurnstileWidget";

type LengthFilter = "all" | "quick" | "full";
type SortMode = "newest" | "popular" | "az" | "shortest" | "longest";

const PARTY_MODES: Array<{
  mode: PartyMode;
  emoji: string;
  name: string;
  inspiredBy: string;
  description: string;
  defaultRounds: number;
  gradient: string;
}> = [
  {
    mode: "quip_wars",
    emoji: "🎭",
    name: "Quip Wars",
    inspiredBy: "Quiplash-style",
    description:
      "Answer hilarious prompts on your phone, go head-to-head on the big screen, and vote for the funniest quip!",
    defaultRounds: 2,
    gradient: "from-violet-500/15 via-fuchsia-500/10 to-transparent",
  },
  {
    mode: "fake_fact",
    emoji: "🤥",
    name: "Fake Fact",
    inspiredBy: "Fibbage-style",
    description:
      "Invent convincing lies to fill in bizarre true trivia facts. Score for spotting the truth AND fooling friends!",
    defaultRounds: 4,
    gradient: "from-sky-500/15 via-cyan-500/10 to-transparent",
  },
  {
    mode: "sketch_signal",
    emoji: "🎨",
    name: "Sketch Signal",
    inspiredBy: "Drawful-style",
    description:
      "Finger-draw absurd prompts on your phone, invent fake titles for everyone's art, and guess the real prompt!",
    defaultRounds: 1,
    gradient: "from-amber-500/15 via-rose-500/10 to-transparent",
  },
];

interface HomePageProps {
  onJoinPin: (pin: string) => void;
  onHostCreated: (pin: string, hostToken: string) => void;
  onPartyHostCreated: (pin: string, hostToken: string) => void;
  onEditQuiz: (quizId?: string) => void;
  onOpenAI: () => void;
}

export function HomePage({
  onJoinPin,
  onHostCreated,
  onPartyHostCreated,
  onEditQuiz,
  onOpenAI,
}: HomePageProps) {
  const [pinInput, setPinInput] = useState("");
  const [allQuizzes, setAllQuizzes] = useState<QuizSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>("all");
  const [sortBy, setSortBy] = useState<SortMode>("newest");
  const [error, setError] = useState<string | null>(null);
  const [hostingId, setHostingId] = useState<string | null>(null);
  const [hostModalQuiz, setHostModalQuiz] = useState<QuizSummary | null>(null);
  const [partyModalMode, setPartyModalMode] = useState<(typeof PARTY_MODES)[number] | null>(null);
  const [partyTheme, setPartyTheme] = useState("");
  const [partyRounds, setPartyRounds] = useState(2);
  const [launchingParty, setLaunchingParty] = useState(false);
  const [partyError, setPartyError] = useState<string | null>(null);
  const turnstileEnabled = useTurnstileEnabled();
  const [partyTurnstileToken, setPartyTurnstileToken] = useState("");
  const [partyTurnstileKey, setPartyTurnstileKey] = useState(0);

  const [hostSettings, setHostSettings] = useState<Partial<RoomSettings>>({
    teamMode: false,
    teamCount: 2,
    randomizeOrder: false,
    randomizeAnswers: false,
    bigScreenOnly: false,
    safeNamesOnly: false,
    autoAdvanceOnAllAnswered: true,
  });

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listQuizzes();
      setAllQuizzes(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quizzes");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of allQuizzes) {
      const cat = (q.category || "General Knowledge").trim() || "General Knowledge";
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return [["All", allQuizzes.length] as [string, number], ...sorted];
  }, [allQuizzes]);

  const quizzes = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = allQuizzes.filter((q) => {
      if (category !== "All" && (q.category || "").toLowerCase() !== category.toLowerCase()) {
        return false;
      }
      if (lengthFilter === "quick" && q.questionCount > 10) return false;
      if (lengthFilter === "full" && q.questionCount < 15) return false;
      if (needle) {
        const hay = `${q.title} ${q.description} ${q.category} ${q.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === "popular") return b.playCount - a.playCount || b.updatedAt - a.updatedAt;
      if (sortBy === "az") return a.title.localeCompare(b.title);
      if (sortBy === "shortest") return a.questionCount - b.questionCount || a.title.localeCompare(b.title);
      if (sortBy === "longest") return b.questionCount - a.questionCount || a.title.localeCompare(b.title);
      return b.updatedAt - a.updatedAt;
    });
  }, [allQuizzes, search, category, lengthFilter, sortBy]);

  const hasActiveFilter = Boolean(search.trim()) || category !== "All" || lengthFilter !== "all";

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinInput.replace(/\D/g, "").slice(0, 6);
    if (cleaned.length !== 6) {
      setError("Please enter a 6-digit Game PIN.");
      return;
    }
    onJoinPin(cleaned);
  };

  const hasPartyTheme = partyTheme.trim().length > 0;
  const partyNeedsTurnstile = hasPartyTheme && turnstileEnabled;

  const closePartyModal = () => {
    setPartyModalMode(null);
    setPartyError(null);
    setPartyTurnstileToken("");
    setPartyTurnstileKey((k) => k + 1);
  };

  const handleLaunchParty = async () => {
    if (!partyModalMode) return;
    const trimmedTheme = partyTheme.trim();
    if (trimmedTheme && turnstileEnabled && !partyTurnstileToken) {
      setPartyError("Please complete the verification check first.");
      return;
    }
    setLaunchingParty(true);
    setError(null);
    setPartyError(null);
    try {
      const res = await createPartyRoom({
        mode: partyModalMode.mode,
        totalRounds: partyRounds,
        theme: trimmedTheme || undefined,
        turnstileToken: trimmedTheme && partyTurnstileToken ? partyTurnstileToken : undefined,
      });
      setPartyModalMode(null);
      setPartyTheme("");
      onPartyHostCreated(res.pin, res.hostToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not start party room";
      setError(msg);
      setPartyError(msg);
    } finally {
      setLaunchingParty(false);
      if (trimmedTheme) {
        setPartyTurnstileToken("");
        setPartyTurnstileKey((k) => k + 1);
      }
    }
  };

  const handleHostLaunch = async (quizId: string, settings?: Partial<RoomSettings>) => {
    setHostingId(quizId);
    setError(null);
    try {
      const res = await createRoom(quizId, settings);
      setHostModalQuiz(null);
      onHostCreated(res.pin, res.hostToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start room");
    } finally {
      setHostingId(null);
    }
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const baseTitle =
        file.name.replace(/\.csv$/i, "").replace(/[-_]+/g, " ").trim() || "Imported CSV Quiz";
      const parsed = parseQuizCsv(text, baseTitle);
      const saved = await saveQuiz(parsed);
      onEditQuiz(saved.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV import failed");
    } finally {
      e.target.value = "";
    }
  };

  const handleDownloadCsvTemplate = () => {
    const blob = new Blob([CSV_TEMPLATE], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "galaxybutton-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDuplicate = async (quizId: string) => {
    try {
      const full = await getQuiz(quizId);
      const copy: Quiz = { ...full, id: "", title: `${full.title} (Remix)`, authorName: "Me" };
      const saved = await saveQuiz(copy);
      onEditQuiz(saved.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to duplicate quiz");
    }
  };

  const handleDelete = async (quizId: string, title: string) => {
    if (!window.confirm(`Delete "${title}"?`)) return;
    try {
      await deleteQuiz(quizId);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete quiz");
    }
  };

  const handleExport = async (quizId: string) => {
    try {
      const full = await getQuiz(quizId);
      const blob = new Blob([JSON.stringify(full, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${full.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.galaxybutton.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Quiz;
      if (!parsed.title || !Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        throw new Error("Invalid quiz JSON file.");
      }
      const saved = await saveQuiz({ ...parsed, id: "" });
      onEditQuiz(saved.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      e.target.value = "";
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-10">
      {/* Hero + Quick Join */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
        <div className="lg:col-span-7 space-y-5 order-2 lg:order-1">
          <div className="flex flex-wrap gap-2">
            <a
              href="https://github.com/fortytwo-oclock/GalaxyButton-Trivia"
              target="_blank"
              rel="noopener noreferrer"
              className="no-underline"
            >
              <Chip color="warning" variant="soft" className="font-bold cursor-pointer hover:opacity-85">
                🪐 Galaxy Button • Open-Source on GitHub ↗
              </Chip>
            </a>
            <Chip color="accent" variant="soft" className="font-semibold">
              Free • No Accounts Needed
            </Chip>
          </div>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-[1.06]">
            Ask anything in the galaxy.{" "}
            <span className="bg-gradient-to-r from-amber-500 via-rose-500 to-violet-500 bg-clip-text text-transparent">
              Share the button press.
            </span>
          </h1>
          <p className="text-[var(--muted)] text-base sm:text-lg leading-relaxed max-w-2xl">
            Host live Kahoot-style trivia and Jackbox-style party games from across the universe.
            Scan to join on any phone, race the clock, and generate custom decks with AI.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Button
              size="lg"
              variant="primary"
              onPress={onOpenAI}
              className="font-bold flex-1 sm:flex-none"
            >
              <Sparkles size={20} /> Generate with AI
            </Button>
            <Button
              size="lg"
              variant="outline"
              onPress={() => onEditQuiz(undefined)}
              className="font-bold flex-1 sm:flex-none"
            >
              <Plus size={20} /> Create Quiz
            </Button>
          </div>
        </div>

        <Card className="lg:col-span-5 order-1 lg:order-2 shadow-xl">
          <Card.Header className="flex-col items-start gap-1">
            <Card.Title className="text-2xl font-black">Press the Button</Card.Title>
            <Card.Description>
              Enter the 6-digit Game PIN from the host screen to jump in.
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <form onSubmit={handleJoinSubmit} className="space-y-4">
              <Input
                fullWidth
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                aria-label="6-digit Game PIN"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="text-center text-2xl font-black tracking-[0.25em] h-14"
              />
              <Button
                type="submit"
                size="lg"
                variant="primary"
                fullWidth
                className="font-black text-base"
              >
                <Zap size={20} /> Join Game
              </Button>
            </form>
          </Card.Content>
        </Card>
      </section>

      {error && (
        <div className="p-3.5 rounded-2xl bg-red-500/15 border border-red-500/40 text-red-600 dark:text-red-300 text-sm font-semibold">
          {error}
        </div>
      )}

      {/* Party Modes (Jackbox-Style) */}
      <section className="space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight">🎉 Party Modes</h2>
            <Chip size="sm" color="accent" variant="soft" className="font-bold">
              2+ Players
            </Chip>
          </div>
          <p className="text-sm text-[var(--muted)] mt-1">
            Jackbox-style phone-controller games — play built-in decks or type any custom AI theme!
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {PARTY_MODES.map((pm) => (
            <Card key={pm.mode} className={`bg-gradient-to-br ${pm.gradient}`}>
              <Card.Header className="flex-row items-center justify-between">
                <span className="text-3xl">{pm.emoji}</span>
                <Chip size="sm" color="warning" variant="soft" className="font-bold">
                  {pm.inspiredBy}
                </Chip>
              </Card.Header>
              <Card.Content className="space-y-1.5">
                <Card.Title className="text-xl font-black">{pm.name}</Card.Title>
                <p className="text-sm text-[var(--muted)] leading-relaxed">{pm.description}</p>
              </Card.Content>
              <Card.Footer>
                <Button
                  variant="primary"
                  fullWidth
                  className="font-bold"
                  onPress={() => {
                    setPartyModalMode(pm);
                    setPartyRounds(pm.defaultRounds);
                    setPartyTheme("");
                    setPartyError(null);
                    setPartyTurnstileToken("");
                    setPartyTurnstileKey((k) => k + 1);
                  }}
                >
                  <Play size={16} /> Host {pm.name}
                </Button>
              </Card.Footer>
            </Card>
          ))}
        </div>
      </section>

      <Separator />

      {/* Trivia Quiz Library */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight">🧠 Trivia Library</h2>
            {!loading && (
              <Chip size="sm" variant="soft" className="font-bold">
                {quizzes.length === allQuizzes.length
                  ? `${allQuizzes.length} games`
                  : `${quizzes.length} of ${allQuizzes.length}`}
              </Chip>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)] pointer-events-none"
              />
              <Input
                fullWidth
                placeholder="Search title, topic, tag..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <select
              aria-label="Filter by quiz length"
              className="gb-select w-[calc(50%-0.25rem)] sm:w-36"
              value={lengthFilter}
              onChange={(e) => setLengthFilter(e.target.value as LengthFilter)}
            >
              <option value="all">Any Length</option>
              <option value="quick">Quick (≤ 10 Qs)</option>
              <option value="full">Full (15+ Qs)</option>
            </select>
            <select
              aria-label="Sort quizzes"
              className="gb-select w-[calc(50%-0.25rem)] sm:w-36"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMode)}
            >
              <option value="newest">Sort: Newest</option>
              <option value="popular">Most Played</option>
              <option value="az">A → Z</option>
              <option value="shortest">Shortest First</option>
              <option value="longest">Longest First</option>
            </select>
            <label className="inline-flex items-center gap-1.5 px-3 h-9 rounded-full bg-[var(--surface-secondary)] hover:opacity-90 text-sm font-semibold cursor-pointer">
              <Upload size={15} /> JSON
              <input type="file" accept=".json,application/json" hidden onChange={handleImport} />
            </label>
            <label className="inline-flex items-center gap-1.5 px-3 h-9 rounded-full bg-[var(--surface-secondary)] hover:opacity-90 text-sm font-semibold cursor-pointer">
              <FileSpreadsheet size={15} /> CSV
              <input type="file" accept=".csv,text/csv" hidden onChange={handleImportCsv} />
            </label>
            <Button size="sm" variant="ghost" onPress={handleDownloadCsvTemplate}>
              CSV Template
            </Button>
          </div>
        </div>

        {/* Dynamic Category Pills */}
        {!loading && categoryCounts.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by category">
            {categoryCounts.map(([cat, count]) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs sm:text-sm font-bold transition-all cursor-pointer border ${
                    active
                      ? "bg-[var(--accent)] text-[var(--accent-foreground)] border-transparent shadow-sm"
                      : "bg-[var(--surface-secondary)] text-[var(--foreground)] border-[var(--border)] hover:border-[var(--accent)]/60"
                  }`}
                >
                  <span>{cat}</span>
                  <span
                    className={`text-[11px] px-1.5 py-0.2 rounded-full ${
                      active ? "bg-black/20" : "bg-black/10 dark:bg-white/10 text-[var(--muted)]"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setCategory("All");
                  setLengthFilter("all");
                }}
                className="px-2.5 py-1.5 rounded-full text-xs font-bold text-[var(--muted)] hover:text-[var(--foreground)] bg-transparent border-0 cursor-pointer underline"
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {loading ? (
          <Card className="p-10 items-center justify-center">
            <div className="flex flex-col items-center gap-3">
              <Spinner size="lg" />
              <span className="text-sm text-[var(--muted)]">Loading quizzes...</span>
            </div>
          </Card>
        ) : quizzes.length === 0 ? (
          <Card className="p-10 text-center">
            <Card.Content className="items-center gap-4">
              <p className="text-[var(--muted)]">No quizzes match your filter yet.</p>
              <Button variant="primary" onPress={onOpenAI}>
                <Sparkles size={17} /> Generate one with AI
              </Button>
            </Card.Content>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {quizzes.map((quiz) => (
              <Card key={quiz.id}>
                <Card.Header className="flex-row items-center justify-between">
                  <Chip size="sm" color="accent" variant="soft" className="font-bold">
                    {quiz.category}
                  </Chip>
                  <Chip size="sm" variant="soft">
                    <Users size={12} /> {quiz.playCount} plays
                  </Chip>
                </Card.Header>
                <Card.Content className="space-y-2">
                  <Card.Title className="text-lg font-black">{quiz.title}</Card.Title>
                  <p className="text-sm text-[var(--muted)] line-clamp-2">
                    {quiz.description || "Ready to play live!"}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Chip size="sm" variant="secondary">
                      {quiz.questionCount} Qs
                    </Chip>
                    {quiz.questionTypes.map((t) => (
                      <Chip key={t} size="sm" variant="soft">
                        {t.replace("_", " ")}
                      </Chip>
                    ))}
                  </div>
                </Card.Content>
                <Card.Footer className="gap-2">
                  <Button
                    variant="primary"
                    className="flex-1 font-black"
                    isDisabled={hostingId === quiz.id}
                    onPress={() => setHostModalQuiz(quiz)}
                  >
                    <Play size={16} /> {hostingId === quiz.id ? "Starting..." : "Host Live"}
                  </Button>
                  {quiz.isOwner ? (
                    <Button
                      isIconOnly
                      variant="secondary"
                      aria-label="Edit quiz"
                      onPress={() => onEditQuiz(quiz.id)}
                    >
                      <Edit3 size={16} />
                    </Button>
                  ) : (
                    <Button
                      isIconOnly
                      variant="secondary"
                      aria-label="Remix quiz"
                      onPress={() => handleDuplicate(quiz.id)}
                    >
                      <Copy size={16} />
                    </Button>
                  )}
                  {quiz.canDelete && (
                    <Button
                      isIconOnly
                      variant="danger-soft"
                      aria-label="Delete quiz"
                      onPress={() => handleDelete(quiz.id, quiz.title)}
                    >
                      <Trash2 size={16} />
                    </Button>
                  )}
                  <Button
                    isIconOnly
                    variant="secondary"
                    aria-label="Export JSON"
                    onPress={() => handleExport(quiz.id)}
                  >
                    <Download size={16} />
                  </Button>
                </Card.Footer>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Party Launch Modal */}
      <Modal.Backdrop
        isOpen={Boolean(partyModalMode)}
        onOpenChange={(open) => !open && !launchingParty && closePartyModal()}
        variant="blur"
      >
        <Modal.Container>
          <Modal.Dialog className="sm:max-w-md">
            {partyModalMode && (
              <>
                <Modal.Header>
                  <Modal.Heading className="text-xl font-black flex items-center gap-2">
                    <span>{partyModalMode.emoji}</span>
                    <span>Host {partyModalMode.name}</span>
                  </Modal.Heading>
                </Modal.Header>
                <Modal.Body className="space-y-4">
                  <p className="text-sm text-[var(--muted)]">{partyModalMode.description}</p>
                  {partyModalMode.mode !== "sketch_signal" && (
                    <div className="space-y-1">
                      <label className="text-sm font-bold block">Rounds: {partyRounds}</label>
                      <input
                        type="range"
                        min={1}
                        max={6}
                        value={partyRounds}
                        onChange={(e) => setPartyRounds(Number(e.target.value))}
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <label className="text-sm font-bold block">✨ Custom AI Theme (Optional)</label>
                    <Input
                      fullWidth
                      placeholder="Leave blank for classic deck, or e.g. '90s Movies'..."
                      value={partyTheme}
                      onChange={(e) => {
                        const next = e.target.value;
                        setPartyTheme(next);
                        if (!next.trim()) {
                          setPartyTurnstileToken("");
                        }
                      }}
                    />
                    <p className="text-xs text-[var(--muted)]">
                      Uses Galaxy Button AI to generate a custom prompt pack (~15s).
                    </p>
                  </div>
                  {hasPartyTheme && (
                    <TurnstileWidget
                      key={partyTurnstileKey}
                      onToken={setPartyTurnstileToken}
                      className="flex justify-center pt-1"
                    />
                  )}
                  {partyError && (
                    <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-500/40 text-red-600 dark:text-red-300 text-xs font-semibold">
                      {partyError}
                    </div>
                  )}
                </Modal.Body>
                <Modal.Footer className="gap-2">
                  <Button
                    variant="secondary"
                    isDisabled={launchingParty}
                    onPress={closePartyModal}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    isDisabled={launchingParty || (partyNeedsTurnstile && !partyTurnstileToken)}
                    onPress={handleLaunchParty}
                    className="font-bold"
                  >
                    <Play size={16} /> {launchingParty ? "Generating Party..." : "Open Party Lobby"}
                  </Button>
                </Modal.Footer>
              </>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {/* Trivia Host Settings Modal */}
      <Modal.Backdrop
        isOpen={Boolean(hostModalQuiz)}
        onOpenChange={(open) => !open && setHostModalQuiz(null)}
        variant="blur"
      >
        <Modal.Container>
          <Modal.Dialog className="sm:max-w-md">
            {hostModalQuiz && (
              <>
                <Modal.Header>
                  <Modal.Heading className="text-xl font-black flex items-center gap-2">
                    <Settings2 size={20} className="text-[var(--accent)]" />
                    <span>Host Game Settings</span>
                  </Modal.Heading>
                </Modal.Header>
                <Modal.Body className="space-y-3">
                  <p className="text-sm text-[var(--muted)]">
                    {hostModalQuiz.title} ({hostModalQuiz.questionCount} questions)
                  </p>

                  {[
                    {
                      label: "🚀 Team Mode (Cosmic squads)",
                      checked: Boolean(hostSettings.teamMode),
                      onChange: (v: boolean) => setHostSettings({ ...hostSettings, teamMode: v }),
                    },
                    {
                      label: "🔀 Shuffle Questions",
                      checked: Boolean(hostSettings.randomizeOrder),
                      onChange: (v: boolean) => setHostSettings({ ...hostSettings, randomizeOrder: v }),
                    },
                    {
                      label: "🎲 Shuffle Answers",
                      checked: Boolean(hostSettings.randomizeAnswers),
                      onChange: (v: boolean) => setHostSettings({ ...hostSettings, randomizeAnswers: v }),
                    },
                    {
                      label: "📺 Classic Big-Screen Mode",
                      checked: Boolean(hostSettings.bigScreenOnly),
                      onChange: (v: boolean) => setHostSettings({ ...hostSettings, bigScreenOnly: v }),
                    },
                    {
                      label: "🛡️ Safe Names Only",
                      checked: Boolean(hostSettings.safeNamesOnly),
                      onChange: (v: boolean) => setHostSettings({ ...hostSettings, safeNamesOnly: v }),
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-secondary)]"
                    >
                      <span className="font-semibold text-sm">{item.label}</span>
                      <Switch isSelected={item.checked} onChange={item.onChange}>
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                      </Switch>
                    </div>
                  ))}

                  {hostSettings.teamMode && (
                    <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-secondary)]">
                      <span className="font-semibold text-sm">Number of Teams</span>
                      <select
                        className="gb-select"
                        value={hostSettings.teamCount ?? 2}
                        onChange={(e) =>
                          setHostSettings({
                            ...hostSettings,
                            teamCount: Number(e.target.value) as 2 | 3 | 4,
                          })
                        }
                      >
                        <option value={2}>2 Teams</option>
                        <option value={3}>3 Teams</option>
                        <option value={4}>4 Teams</option>
                      </select>
                    </div>
                  )}
                </Modal.Body>
                <Modal.Footer className="gap-2">
                  <Button variant="secondary" onPress={() => setHostModalQuiz(null)}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    isDisabled={hostingId === hostModalQuiz.id}
                    onPress={() => handleHostLaunch(hostModalQuiz.id, hostSettings)}
                    className="font-black"
                  >
                    <Play size={16} /> Open Lobby
                  </Button>
                </Modal.Footer>
              </>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
