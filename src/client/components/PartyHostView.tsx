import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button, Card, Chip, Spinner } from "@heroui/react";
import {
  ArrowRight,
  Copy,
  Home,
  Lock,
  Moon,
  Play,
  SkipForward,
  Sun,
  Trophy,
  Unlock,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { usePartySocket } from "../lib/usePartySocket";
import { useCountdown } from "../lib/useRoomSocket";
import { sound } from "../lib/sound";
import { ConfettiCanvas } from "./ConfettiCanvas";
import type { ThemeMode } from "../lib/useTheme";
import { CastButton } from "./CastButton";

interface PartyHostViewProps {
  pin: string;
  hostToken: string;
  displayMode?: "host" | "tv";
  theme: ThemeMode;
  onToggleTheme: () => void;
  onExit: () => void;
}

export function PartyHostView({
  pin,
  hostToken,
  displayMode = "host",
  theme,
  onToggleTheme,
  onExit,
}: PartyHostViewProps) {
  const isTv = displayMode === "tv";
  const [reactions, setReactions] = useState<
    Array<{ id: string; emoji: string; playerName: string; leftPct: number }>
  >([]);
  const { state, connected, error, send, clockOffsetMs } = usePartySocket({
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
  const [qrDataUrl, setQrDataUrl] = useState("");
  const prevPlayerCount = useRef(0);
  const prevPhase = useRef<string | null>(null);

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
      else if (state.phase === "prompt_input" || state.phase === "caption_input")
        sound.startQuestionMusic();
      else if (state.phase === "reveal") {
        sound.stopMusic();
        sound.playResults();
      } else if (state.phase === "podium") {
        sound.stopMusic();
        sound.playPodium();
      } else sound.stopMusic();
    }
  }, [state]);

  useEffect(() => () => sound.stopMusic(), []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    sound.setMuted(next);
    if (!next && state?.phase === "lobby") sound.startLobbyMusic();
  };

  if (!state) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <Spinner size="lg" />
        <p className="text-sm text-[var(--muted)]">Connecting to Party Room {pin}...</p>
        {error && <p className="text-red-500 font-semibold">{error}</p>}
      </div>
    );
  }

  const modeEmoji = state.mode === "quip_wars" ? "🎭" : state.mode === "fake_fact" ? "🤥" : "🎨";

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

      {/* Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Chip color="warning" variant="soft" className="font-black text-sm">
            PIN: {pin}
          </Chip>
          <Chip variant="soft" className="font-bold">
            {modeEmoji} {state.title}
          </Chip>
          {!connected && (
            <Chip color="danger" size="sm">
              Reconnecting...
            </Chip>
          )}
        </div>

        {!isTv && (
          <div className="flex flex-wrap items-center gap-1.5">
            <CastButton pin={pin} kind="party" />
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
                variant={state.locked ? "danger-soft" : "secondary"}
                onPress={() => send({ type: "host_toggle_lock", locked: !state.locked })}
              >
                {state.locked ? <Lock size={16} /> : <Unlock size={16} />}
                {state.locked ? "Locked" : "Open"}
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
          <Card className="shadow-xl bg-gradient-to-br from-violet-500/15 via-transparent to-amber-500/10">
            <Card.Content className="p-6 sm:p-8 flex flex-col md:flex-row items-center justify-between gap-6">
              <div className="text-center md:text-left space-y-3">
                <p className="text-sm sm:text-base font-semibold text-[var(--muted)]">
                  Join at <strong className="text-[var(--foreground)]">{window.location.host}/join</strong> with PIN:
                </p>
                <div className="text-5xl sm:text-7xl font-black tracking-[0.14em] text-[var(--accent)]">
                  {pin.slice(0, 3)} {pin.slice(3)}
                </div>
                {!isTv && (
                  <div className="flex flex-wrap justify-center md:justify-start gap-2.5 pt-2">
                    <Button
                      size="lg"
                      variant="primary"
                      isDisabled={state.players.length < 2}
                      onPress={() => send({ type: "host_start" })}
                      className="font-black"
                    >
                      <Play size={20} /> Start Party ({state.players.length} Players — need 2+)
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
                  <img src={qrDataUrl} alt={`QR code for room ${pin}`} width={156} height={156} />
                  <span>Scan to Join</span>
                </div>
              )}
            </Card.Content>
          </Card>

          <Card className="min-h-[180px]">
            <Card.Content className="p-5 sm:p-6 space-y-4">
              <h3 className="text-lg font-black flex items-center gap-2">
                <Users size={20} className="text-[var(--accent)]" /> Players in Lobby ({state.players.length})
              </h3>
              {state.players.length === 0 ? (
                <p className="text-center text-[var(--muted)] py-8">
                  Scan the QR code or enter PIN {pin} on at least 2 phones to begin!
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

      {/* PROMPT INPUT */}
      {state.phase === "prompt_input" && (
        <Card>
          <Card.Content className="p-6 sm:p-8 text-center space-y-6">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
              <div className={`timer-circle mx-auto sm:mx-0 ${remainingSec <= 10 ? "urgent" : ""}`}>
                {remainingSec}
              </div>
              <div className="flex-1 space-y-2">
                <Chip color="warning" variant="soft" className="font-bold">
                  Round {state.round} of {state.totalRounds}
                </Chip>
                <h1 className="text-2xl sm:text-4xl font-black leading-tight">
                  {state.mode === "quip_wars" && "Write your funniest answers on your phones!"}
                  {state.mode === "fake_fact" && (state.stagePrompt || "Write a convincing lie!")}
                  {state.mode === "sketch_signal" && "Draw your secret prompt on your phone! 🎨"}
                </h1>
              </div>
              {!isTv && (
                <Button
                  variant="secondary"
                  onPress={() => send({ type: "host_skip_timer" })}
                  className="mx-auto sm:mx-0"
                >
                  <SkipForward size={16} /> Skip
                </Button>
              )}
            </div>

            <div className="flex flex-wrap justify-center gap-2">
              {state.players.map((p) => {
                const done = state.submittedPlayerIds.includes(p.id);
                return (
                  <Chip
                    key={p.id}
                    size="lg"
                    color={done ? "success" : "default"}
                    variant="soft"
                    className="font-bold"
                  >
                    {p.avatar} {p.name} {done ? "✓" : "…"}
                  </Chip>
                );
              })}
            </div>
          </Card.Content>
        </Card>
      )}

      {/* CAPTION INPUT */}
      {state.phase === "caption_input" && (
        <Card>
          <Card.Content className="p-6 text-center space-y-5">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
              <div className={`timer-circle mx-auto sm:mx-0 ${remainingSec <= 8 ? "urgent" : ""}`}>
                {remainingSec}
              </div>
              <div className="flex-1 space-y-1">
                <Chip color="warning" variant="soft" className="font-bold">
                  Drawing {(state.stageMatchupIndex ?? 0) + 1} of {state.stageMatchupTotal ?? 1}
                </Chip>
                <h2 className="text-xl sm:text-3xl font-black">
                  What did {state.stageArtistName} draw? Type a fake title!
                </h2>
              </div>
              {!isTv && (
                <Button
                  variant="secondary"
                  onPress={() => send({ type: "host_skip_timer" })}
                  className="mx-auto sm:mx-0"
                >
                  <SkipForward size={16} /> Skip
                </Button>
              )}
            </div>
            {state.stageImage && (
              <img
                src={state.stageImage}
                alt="Player drawing"
                className="max-w-md w-full mx-auto rounded-2xl bg-white shadow-lg"
              />
            )}
          </Card.Content>
        </Card>
      )}

      {/* VOTING */}
      {state.phase === "voting" && (
        <Card>
          <Card.Content className="p-6 text-center space-y-5">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
              <div className={`timer-circle mx-auto sm:mx-0 ${remainingSec <= 5 ? "urgent" : ""}`}>
                {remainingSec}
              </div>
              <div className="flex-1 space-y-1">
                <Chip color="warning" variant="soft" className="font-bold">
                  {state.mode === "quip_wars"
                    ? `Matchup ${(state.stageMatchupIndex ?? 0) + 1} of ${state.stageMatchupTotal ?? 1}`
                    : state.mode === "fake_fact"
                      ? "Spot the REAL Truth!"
                      : "Vote for the REAL Prompt!"}
                </Chip>
                {state.stagePrompt && (
                  <h2 className="text-xl sm:text-3xl font-black">{state.stagePrompt}</h2>
                )}
              </div>
              {!isTv && (
                <Button
                  variant="secondary"
                  onPress={() => send({ type: "host_skip_timer" })}
                  className="mx-auto sm:mx-0"
                >
                  <SkipForward size={16} /> Reveal
                </Button>
              )}
            </div>

            {state.stageImage && (
              <img
                src={state.stageImage}
                alt="Player drawing"
                className="max-w-sm w-full mx-auto rounded-2xl bg-white shadow-md"
              />
            )}

            <div className="answer-grid">
              {(state.voteOptions ?? []).map((opt, idx) => (
                <div key={opt.id} className={`answer-tile tile-${idx % 4}`}>
                  <span className="tile-shape">{idx + 1}</span>
                  <span>{opt.text}</span>
                </div>
              ))}
            </div>

            <p className="text-sm font-bold text-[var(--muted)]">
              {state.votedPlayerIds.length} votes locked in...
            </p>
          </Card.Content>
        </Card>
      )}

      {/* REVEAL */}
      {state.phase === "reveal" && (
        <Card>
          <Card.Content className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Chip color="warning" variant="soft" size="sm" className="font-bold mb-1">
                  Results Reveal
                </Chip>
                <h2 className="text-xl sm:text-2xl font-black">
                  {state.stagePrompt || `Drawing by ${state.stageArtistName}`}
                </h2>
              </div>
              {!isTv && (
                <Button
                  size="lg"
                  variant="primary"
                  onPress={() => send({ type: "host_next" })}
                  className="font-bold"
                >
                  Continue <ArrowRight size={20} />
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(state.revealEntries ?? []).map((entry) => (
                <Card
                  key={entry.id}
                  className={`border-2 ${
                    entry.isTruth
                      ? "bg-emerald-500/15 border-emerald-500"
                      : entry.isSweep
                        ? "bg-amber-500/15 border-amber-500"
                        : "border-[var(--border)]"
                  }`}
                >
                  <Card.Content className="p-5 space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      <Chip size="sm" color="accent" variant="soft" className="font-bold">
                        {entry.authorAvatar ? `${entry.authorAvatar} ` : ""}
                        {entry.authorName}
                      </Chip>
                      {entry.isTruth && (
                        <Chip size="sm" color="success" variant="primary" className="font-bold">
                          ✓ TRUTH
                        </Chip>
                      )}
                      {entry.isSweep && (
                        <Chip size="sm" color="warning" variant="primary" className="font-bold">
                          🌟 GALAXY SWEEP!
                        </Chip>
                      )}
                    </div>
                    <div className="text-xl font-black">“{entry.text}”</div>
                    <div className="text-sm font-extrabold text-[var(--accent)]">
                      +{entry.pointsAwarded.toLocaleString()} pts • {entry.voters.length}{" "}
                      {entry.voters.length === 1 ? "vote" : "votes"}
                    </div>
                    {entry.voters.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {entry.voters.map((v, i) => (
                          <Chip key={i} size="sm" variant="soft">
                            {v.avatar} {v.name}
                          </Chip>
                        ))}
                      </div>
                    )}
                  </Card.Content>
                </Card>
              ))}
            </div>
          </Card.Content>
        </Card>
      )}

      {/* SCOREBOARD */}
      {state.phase === "scoreboard" && (
        <Card>
          <Card.Content className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl font-black flex items-center gap-2">
                <Trophy size={24} className="text-amber-500" /> Round {state.round} Scoreboard
              </h2>
              {!isTv && (
                <Button
                  size="lg"
                  variant="primary"
                  onPress={() => send({ type: "host_next" })}
                  className="font-bold"
                >
                  {state.round < state.totalRounds ? `Start Round ${state.round + 1}` : "Final Podium"}{" "}
                  <ArrowRight size={20} />
                </Button>
              )}
            </div>
            <div className="space-y-2 max-w-2xl mx-auto w-full">
              {state.leaderboard.map((e) => (
                <div
                  key={e.playerId}
                  className={`flex items-center justify-between p-3.5 rounded-xl font-bold border ${
                    e.rank === 1
                      ? "bg-amber-500/15 border-amber-500"
                      : "bg-[var(--surface-secondary)] border-[var(--border)]"
                  }`}
                >
                  <span>
                    #{e.rank} {e.avatar} {e.name}
                  </span>
                  <span className="text-[var(--accent)] font-black">
                    {e.score.toLocaleString()} pts
                  </span>
                </div>
              ))}
            </div>
          </Card.Content>
        </Card>
      )}

      {/* PODIUM */}
      {state.phase === "podium" && (
        <Card className="shadow-xl">
          <Card.Content className="p-6 sm:p-8 text-center space-y-4">
            <h1 className="text-3xl sm:text-4xl font-black">🏆 Party Champions</h1>
            <p className="text-[var(--muted)]">{state.title}</p>
            <div className="podium-stage">
              {[1, 0, 2].map((idx) => {
                const entry = state.leaderboard[idx];
                if (!entry) return null;
                const place = idx + 1;
                return (
                  <div key={entry.playerId} className={`podium-place podium-${place}`}>
                    <div className="text-4xl mb-1">{entry.avatar}</div>
                    <div className="font-black text-base mb-2 truncate max-w-full">{entry.name}</div>
                    <div className="podium-block">
                      <div className="text-3xl">
                        {place === 1 ? "🥇" : place === 2 ? "🥈" : "🥉"}
                      </div>
                      <div className="text-lg mt-1">{entry.score.toLocaleString()} pts</div>
                    </div>
                  </div>
                );
              })}
            </div>
            {!isTv && (
              <div className="flex flex-wrap justify-center gap-3 pt-2">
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
