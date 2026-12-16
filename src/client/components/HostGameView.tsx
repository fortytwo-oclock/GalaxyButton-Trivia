import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button, Card, Chip, Spinner } from "@heroui/react";
import {
  Lock,
  Unlock,
  Volume2,
  VolumeX,
  Play,
  SkipForward,
  ArrowRight,
  Trophy,
  Users,
  X,
  Flame,
  Home,
  Sun,
  Moon,
  Copy,
} from "lucide-react";
import { useCountdown, useRoomSocket } from "../lib/useRoomSocket";
import { sound } from "../lib/sound";
import { ConfettiCanvas } from "./ConfettiCanvas";
import { COSMIC_TEAMS } from "../../shared/types";
import type { ThemeMode } from "../lib/useTheme";
import { CastButton } from "./CastButton";

const SHAPES = ["▲", "◆", "●", "■"];
const TILE_COLORS = ["var(--tile-red)", "var(--tile-blue)", "var(--tile-yellow)", "var(--tile-green)"];

interface HostGameViewProps {
  pin: string;
  hostToken: string;
  displayMode?: "host" | "tv";
  theme: ThemeMode;
  onToggleTheme: () => void;
  onExit: () => void;
}

export function HostGameView({
  pin,
  hostToken,
  displayMode = "host",
  theme,
  onToggleTheme,
  onExit,
}: HostGameViewProps) {
  const isTv = displayMode === "tv";
  const [reactions, setReactions] = useState<
    Array<{ id: string; emoji: string; playerName: string; leftPct: number }>
  >([]);

  const { state, connected, error, send, clockOffsetMs } = useRoomSocket({
    pin,
    role: isTv ? "screen" : "host",
    token: isTv ? "" : hostToken,
    onReaction: (r) => {
      const leftPct = 10 + Math.floor(Math.random() * 76);
      setReactions((prev) => [...prev.slice(-18), { ...r, leftPct }]);
      window.setTimeout(() => {
        setReactions((prev) => prev.filter((item) => item.id !== r.id));
      }, 2700);
    },
  });

  const [muted, setMuted] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const prevPlayerCount = useRef(0);
  const prevPhase = useRef<string | null>(null);
  const lastSecondRef = useRef<number | null>(null);

  const remainingMs = useCountdown(state?.phaseEndsAt ?? null, clockOffsetMs);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const joinUrl = `${window.location.origin}/join/${pin}`;

  useEffect(() => {
    QRCode.toDataURL(joinUrl, {
      width: 170,
      margin: 1,
      color: { dark: "#161129", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [joinUrl]);

  useEffect(() => {
    if (!state) return;
    if (state.players.length > prevPlayerCount.current) sound.playJoin();
    prevPlayerCount.current = state.players.length;

    if (state.phase !== prevPhase.current) {
      prevPhase.current = state.phase;
      if (state.phase === "lobby") sound.startLobbyMusic();
      else if (state.phase === "question_intro") {
        sound.stopMusic();
        sound.playTick(false);
      } else if (state.phase === "question_active") sound.startQuestionMusic();
      else if (state.phase === "question_results") {
        sound.stopMusic();
        sound.playResults();
      } else if (state.phase === "podium") {
        sound.stopMusic();
        sound.playPodium();
      } else sound.stopMusic();
    }
  }, [state]);

  useEffect(() => {
    if (state?.phase !== "question_active") {
      lastSecondRef.current = null;
      return;
    }
    if (remainingSec > 0 && remainingSec <= 5 && remainingSec !== lastSecondRef.current) {
      lastSecondRef.current = remainingSec;
      sound.playTick(true);
    }
  }, [remainingSec, state?.phase]);

  useEffect(() => () => sound.stopMusic(), []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    sound.setMuted(next);
    if (!next && state?.phase === "lobby") sound.startLobbyMusic();
    if (!next && state?.phase === "question_active") sound.startQuestionMusic();
  };

  if (!state) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <Spinner size="lg" />
        <p className="text-sm text-[var(--muted)]">Connecting to room {pin}...</p>
        {error && <p className="text-red-500 font-semibold">{error}</p>}
      </div>
    );
  }

  const q = state.currentQuestion;
  const connectedCount = state.players.filter((p) => p.connected).length;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-5">
      {state.phase === "podium" && <ConfettiCanvas />}
      {reactions.length > 0 && (
        <div className="reaction-stage" aria-hidden="true">
          {reactions.map((r) => (
            <div key={r.id} className="floating-reaction" style={{ left: `${r.leftPct}%` }}>
              <span>{r.emoji}</span>
              <span className="r-name">{r.playerName}</span>
            </div>
          ))}
        </div>
      )}

      {/* Host Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Chip color="warning" variant="soft" className="font-black text-sm">
            PIN: {pin}
          </Chip>
          <Chip variant="soft" className="font-bold">
            {state.quizTitle}
          </Chip>
          {!connected && (
            <Chip color="danger" variant="primary" size="sm">
              Reconnecting...
            </Chip>
          )}
        </div>

        {!isTv && (
          <div className="flex flex-wrap items-center gap-1.5">
            <CastButton pin={pin} kind="trivia" />
            <Button size="sm" variant="secondary" isIconOnly onPress={onToggleTheme} aria-label="Toggle theme">
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </Button>
            <Button size="sm" variant="secondary" onPress={toggleMute}>
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              {muted ? "Muted" : "Sound"}
            </Button>
            {state.phase === "lobby" && (
              <Button
                size="sm"
                variant={state.settings.locked ? "danger-soft" : "secondary"}
                onPress={() => send({ type: "host_toggle_lock", locked: !state.settings.locked })}
              >
                {state.settings.locked ? <Lock size={16} /> : <Unlock size={16} />}
                {state.settings.locked ? "Locked" : "Open"}
              </Button>
            )}
            <Button size="sm" variant="ghost" onPress={onExit}>
              <Home size={16} /> Exit
            </Button>
          </div>
        )}
      </div>

      {/* LOBBY */}
      {state.phase === "lobby" && (
        <div className="space-y-5">
          <Card className="shadow-xl bg-gradient-to-br from-violet-500/15 via-transparent to-sky-500/10">
            <Card.Content className="p-6 sm:p-8 flex flex-col md:flex-row items-center justify-between gap-6">
              <div className="text-center md:text-left space-y-3">
                <p className="text-sm sm:text-base font-semibold text-[var(--muted)]">
                  Join at <strong className="text-[var(--foreground)]">{window.location.host}/join</strong> with Game PIN:
                </p>
                <div className="text-5xl sm:text-7xl font-black tracking-[0.14em] text-[var(--accent)]">
                  {pin.slice(0, 3)} {pin.slice(3)}
                </div>
                {!isTv && (
                  <div className="flex flex-wrap justify-center md:justify-start gap-2.5 pt-2">
                    <Button
                      size="lg"
                      variant="primary"
                      isDisabled={state.players.length === 0}
                      onPress={() => send({ type: "host_start_game" })}
                      className="font-black"
                    >
                      <Play size={20} /> Start Game ({state.players.length}{" "}
                      {state.players.length === 1 ? "Player" : "Players"})
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      onPress={() => navigator.clipboard?.writeText(joinUrl)}
                      className="font-bold"
                    >
                      <Copy size={17} /> Copy Join Link
                    </Button>
                  </div>
                )}
              </div>

              {qrDataUrl && (
                <div className="bg-white p-3 rounded-2xl shadow-md flex flex-col items-center gap-1 text-slate-900 font-extrabold text-xs">
                  <img src={qrDataUrl} alt={`QR code to join room ${pin}`} width={156} height={156} />
                  <span>Scan to Join</span>
                </div>
              )}
            </Card.Content>
          </Card>

          <Card className="min-h-[200px]">
            <Card.Content className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-black flex items-center gap-2">
                  <Users size={20} className="text-[var(--accent)]" /> Players in Lobby ({connectedCount} online)
                </h3>
                <Chip variant="soft" size="sm">
                  {state.totalQuestions} questions ready
                </Chip>
              </div>

              {state.players.length === 0 ? (
                <p className="text-center text-[var(--muted)] py-10">
                  Waiting for players to join... Scan the QR code or enter PIN {pin} on a phone!
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {state.players.map((p) => (
                    <Chip
                      key={p.id}
                      size="lg"
                      variant="soft"
                      className={`font-bold gap-1.5 ${p.connected ? "" : "opacity-50"}`}
                    >
                      <span>{p.avatar}</span>
                      <span>{p.name}</span>
                      {!isTv && (
                        <button
                          type="button"
                          onClick={() => send({ type: "host_kick_player", playerId: p.id })}
                          className="p-0.5 rounded-full hover:bg-black/15 cursor-pointer bg-transparent border-0"
                          title={`Remove ${p.name}`}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </Chip>
                  ))}
                </div>
              )}
            </Card.Content>
          </Card>
        </div>
      )}

      {/* QUESTION INTRO */}
      {state.phase === "question_intro" && q && (
        <Card className="shadow-xl">
          <Card.Content className="py-14 px-6 text-center items-center space-y-5">
            <div className="flex flex-wrap justify-center gap-2">
              <Chip color="warning" variant="soft" className="font-bold">
                Question {q.index + 1} of {q.total}
              </Chip>
              <Chip variant="soft">{q.type.replace("_", " ").toUpperCase()}</Chip>
              {q.pointsMultiplier === 2 && (
                <Chip color="accent" variant="primary" className="font-bold">
                  2× DOUBLE POINTS
                </Chip>
              )}
            </div>
            <h1 className="text-3xl sm:text-5xl font-black max-w-3xl leading-tight">{q.prompt}</h1>
            <div className="timer-circle">{Math.max(1, remainingSec)}</div>
          </Card.Content>
        </Card>
      )}

      {/* QUESTION ACTIVE */}
      {state.phase === "question_active" && q && (
        <div className="space-y-4">
          <Card>
            <Card.Content className="p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
                <div className={`timer-circle mx-auto sm:mx-0 ${remainingSec <= 5 ? "urgent" : ""}`}>
                  {remainingSec}
                </div>

                <div className="flex-1 text-center space-y-2">
                  <div className="flex flex-wrap justify-center gap-1.5">
                    <Chip size="sm" variant="soft">
                      Q{q.index + 1}/{q.total}
                    </Chip>
                    <Chip size="sm" variant="soft">
                      {q.type.replace("_", " ").toUpperCase()}
                    </Chip>
                    {q.pointsMultiplier === 2 && (
                      <Chip size="sm" color="warning" variant="primary" className="font-bold">
                        2× POINTS
                      </Chip>
                    )}
                  </div>
                  <h2 className="text-xl sm:text-3xl font-black leading-snug">{q.prompt}</h2>
                </div>

                <div className="flex flex-col items-center min-w-[92px] mx-auto sm:mx-0">
                  <div className="text-3xl font-black text-[var(--accent)]">
                    {state.answeredPlayerIds.length}
                  </div>
                  <div className="text-xs font-bold text-[var(--muted)]">
                    of {Math.max(1, connectedCount)} answered
                  </div>
                  {!isTv && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-2"
                      onPress={() => send({ type: "host_skip_timer" })}
                    >
                      <SkipForward size={14} /> Skip
                    </Button>
                  )}
                </div>
              </div>

              {q.imageUrl && (
                <img
                  src={q.imageUrl}
                  alt="Question visual"
                  className="max-h-60 rounded-2xl mx-auto shadow-md object-contain"
                />
              )}
            </Card.Content>
          </Card>

          {q.type === "type_answer" ? (
            <Card className="p-8 text-center">
              <h3 className="text-xl font-black text-[var(--accent)]">
                Players are typing their answers on their phones...
              </h3>
            </Card>
          ) : (
            <div className="answer-grid">
              {q.options.map((opt, idx) => (
                <div key={opt.id} className={`answer-tile tile-${idx % 4}`}>
                  <span className="tile-shape">{SHAPES[idx % 4]}</span>
                  <span>{opt.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* QUESTION RESULTS */}
      {state.phase === "question_results" && q && state.lastResult && (
        <Card>
          <Card.Content className="p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Chip color="warning" variant="soft" size="sm" className="font-bold mb-1">
                  Question {q.index + 1} Results
                </Chip>
                <h2 className="text-xl sm:text-2xl font-black">{q.prompt}</h2>
              </div>
              {!isTv && (
                <Button
                  size="lg"
                  variant="primary"
                  onPress={() => send({ type: "host_next" })}
                  className="font-bold"
                >
                  {q.index + 1 >= q.total ? "Final Podium" : "Leaderboard"} <ArrowRight size={20} />
                </Button>
              )}
            </div>

            {q.type === "type_answer" ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-sm font-semibold">
                  Accepted answers:{" "}
                  <strong>{state.lastResult.acceptedAnswers.join(" / ")}</strong> —{" "}
                  {state.lastResult.correctCount} of {state.lastResult.totalAnswered} players got it!
                </div>
                <div className="flex flex-wrap gap-2">
                  {state.lastResult.textAnswerCounts.map((item) => (
                    <Chip
                      key={item.text}
                      color={item.isCorrect ? "success" : "danger"}
                      variant="soft"
                      className="font-bold"
                    >
                      {item.isCorrect ? "✓ " : "✗ "}
                      {item.text} ({item.count})
                    </Chip>
                  ))}
                </div>
              </div>
            ) : (
              <div className="chart-bars">
                {q.options.map((opt, idx) => {
                  const count = state.lastResult!.distribution[opt.id] ?? 0;
                  const maxCount = Math.max(1, ...Object.values(state.lastResult!.distribution));
                  const pct = Math.round((count / maxCount) * 100);
                  const isCorrect = state.lastResult!.correctOptionIds.includes(opt.id);
                  return (
                    <div key={opt.id} className="chart-col">
                      <div className="font-black text-lg">
                        {count} {isCorrect && q.type !== "poll" ? "✓" : ""}
                      </div>
                      <div className="chart-bar-wrap">
                        <div
                          className="chart-bar"
                          style={{
                            height: `${Math.max(10, pct)}%`,
                            background: TILE_COLORS[idx % 4],
                            opacity: isCorrect || q.type === "poll" ? 1 : 0.35,
                          }}
                        />
                      </div>
                      <div className="text-xs sm:text-sm font-bold text-center">
                        {SHAPES[idx % 4]} {opt.text}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {state.lastResult.explanation && (
              <div className="p-3.5 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sm font-semibold">
                💡 {state.lastResult.explanation}
              </div>
            )}
          </Card.Content>
        </Card>
      )}

      {/* LEADERBOARD */}
      {state.phase === "leaderboard" && (
        <Card>
          <Card.Content className="p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl font-black flex items-center gap-2">
                <Trophy size={24} className="text-amber-500" /> Scoreboard
              </h2>
              {!isTv && (
                <Button
                  size="lg"
                  variant="primary"
                  onPress={() => send({ type: "host_next" })}
                  className="font-bold"
                >
                  Next Question <ArrowRight size={20} />
                </Button>
              )}
            </div>

            {state.settings.teamMode && state.teamLeaderboard.length > 0 && (
              <div className="space-y-2 max-w-2xl mx-auto w-full">
                <h3 className="text-xs font-extrabold uppercase text-[var(--muted)]">
                  🚀 Team Standings (Avg Score)
                </h3>
                {state.teamLeaderboard.map((t) => (
                  <div
                    key={t.teamId}
                    className="flex items-center justify-between p-3.5 rounded-xl bg-[var(--surface-secondary)] border-l-4 font-bold"
                    style={{ borderLeftColor: t.color }}
                  >
                    <div className="flex items-center gap-2.5">
                      <span>#{t.rank}</span>
                      <span className="text-xl">{t.emoji}</span>
                      <span>{t.name}</span>
                      <Chip size="sm" variant="soft">
                        {t.memberCount} players
                      </Chip>
                    </div>
                    <span className="text-lg font-black">{t.score.toLocaleString()} pts</span>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 max-w-2xl mx-auto w-full">
              {state.leaderboard.slice(0, 8).map((entry) => {
                const team = COSMIC_TEAMS.find((t) => t.id === entry.teamId);
                return (
                  <div
                    key={entry.playerId}
                    className={`flex items-center justify-between p-3.5 rounded-xl font-bold border ${
                      entry.rank === 1
                        ? "bg-amber-500/15 border-amber-500"
                        : "bg-[var(--surface-secondary)] border-[var(--border)]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 text-amber-500 font-black">#{entry.rank}</span>
                      <span className="text-xl">{entry.avatar}</span>
                      <span>{entry.name}</span>
                      {team && (
                        <Chip size="sm" style={{ background: team.color, color: "#fff" }}>
                          {team.emoji}
                        </Chip>
                      )}
                      {entry.streak >= 2 && (
                        <Chip size="sm" color="warning" variant="soft">
                          <Flame size={12} /> {entry.streak}
                        </Chip>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {entry.rankDelta > 0 && (
                        <span className="text-emerald-500 text-xs font-extrabold">↑{entry.rankDelta}</span>
                      )}
                      <span className="text-lg font-black">{entry.score.toLocaleString()}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card.Content>
        </Card>
      )}

      {/* PODIUM */}
      {state.phase === "podium" && (
        <Card className="shadow-xl">
          <Card.Content className="p-6 sm:p-8 text-center space-y-4">
            <h1 className="text-3xl sm:text-4xl font-black">🏆 Final Podium</h1>
            <p className="text-[var(--muted)]">{state.quizTitle}</p>

            {state.settings.teamMode && state.teamLeaderboard[0] && (
              <Chip color="warning" variant="soft" size="lg" className="mx-auto font-bold">
                Winning Squad: {state.teamLeaderboard[0].emoji} {state.teamLeaderboard[0].name} (
                {state.teamLeaderboard[0].score.toLocaleString()} avg pts)
              </Chip>
            )}

            <div className="podium-stage">
              {[1, 0, 2].map((idx) => {
                const entry = state.leaderboard[idx];
                if (!entry) return null;
                const place = idx + 1;
                return (
                  <div key={entry.playerId} className={`podium-place podium-${place}`}>
                    <div className="text-4xl mb-1">{entry.avatar}</div>
                    <div className="font-black text-base sm:text-lg mb-2 truncate max-w-full">
                      {entry.name}
                    </div>
                    <div className="podium-block">
                      <div className="text-3xl">
                        {place === 1 ? "🥇" : place === 2 ? "🥈" : "🥉"}
                      </div>
                      <div className="text-lg sm:text-xl mt-1">
                        {entry.score.toLocaleString()} pts
                      </div>
                      <div className="text-xs opacity-80">{entry.correctCount} correct</div>
                    </div>
                  </div>
                );
              })}
            </div>

            {!isTv && (
              <div className="pt-2 flex flex-wrap justify-center gap-3">
                <Button size="lg" variant="primary" onPress={onExit} className="font-bold">
                  Back to Galaxy Button
                </Button>
                <a
                  href="https://buy.stripe.com/14AfZi9H45Sq67R6JXenS03"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-5 h-12 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-600 dark:text-amber-300 font-bold no-underline transition-colors"
                >
                  ☕ Had fun? Support Galaxy Button
                </a>
              </div>
            )}
          </Card.Content>
        </Card>
      )}
    </div>
  );
}
