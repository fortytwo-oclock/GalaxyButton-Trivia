import React, { useEffect, useRef, useState } from "react";
import { Button, Card, Chip, Input, Spinner } from "@heroui/react";
import { Moon, Send, Sparkles, Sun, Trophy } from "lucide-react";
import { usePartySocket } from "../lib/usePartySocket";
import { useCountdown } from "../lib/useRoomSocket";
import { sound } from "../lib/sound";
import { DrawingCanvas } from "./DrawingCanvas";
import type { ThemeMode } from "../lib/useTheme";

const REACTIONS = ["🔥", "😂", "🤯", "👏", "🚀", "🎉"];

interface PartyPlayerViewProps {
  pin: string;
  playerId: string;
  playerToken: string;
  playerName: string;
  playerAvatar: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onExit: () => void;
}

export function PartyPlayerView({
  pin,
  playerId,
  playerToken,
  playerName,
  playerAvatar,
  theme,
  onToggleTheme,
  onExit,
}: PartyPlayerViewProps) {
  const [kickedMsg, setKickedMsg] = useState<string | null>(null);
  const { state, connected, error, send, clockOffsetMs } = usePartySocket({
    pin,
    role: "player",
    token: playerToken,
    playerId,
    onKicked: (reason) => setKickedMsg(reason),
  });

  const [quipInputs, setQuipInputs] = useState<Record<string, string>>({});
  const [textInput, setTextInput] = useState("");
  const prevPhaseKey = useRef("");

  const remainingMs = useCountdown(state?.phaseEndsAt ?? null, clockOffsetMs);
  const remainingSec = Math.ceil(remainingMs / 1000);

  useEffect(() => {
    const key = `${state?.phase}-${state?.round}-${state?.stageMatchupIndex ?? 0}`;
    if (key !== prevPhaseKey.current) {
      prevPhaseKey.current = key;
      setQuipInputs({});
      setTextInput("");
    }
  }, [state?.phase, state?.round, state?.stageMatchupIndex]);

  if (kickedMsg) {
    return (
      <div className="max-w-md mx-auto px-4 py-12 text-center">
        <Card className="p-6">
          <Card.Content className="items-center space-y-4">
            <h2 className="text-xl font-black">Disconnected</h2>
            <p className="text-[var(--muted)]">{kickedMsg}</p>
            <Button variant="primary" onPress={onExit}>
              Back to Home
            </Button>
          </Card.Content>
        </Card>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-3">
        <Spinner size="lg" />
        <p className="text-sm text-[var(--muted)]">Joining Party Room {pin}...</p>
      </div>
    );
  }

  const me = state.players.find((p) => p.id === playerId);
  const myRank = state.leaderboard.find((e) => e.playerId === playerId)?.rank;
  const sendReaction = (emoji: string) => send({ type: "player_reaction", emoji });

  const handleSubmitQuips = (e: React.FormEvent) => {
    e.preventDefault();
    const prompts = state.yourPrompts ?? [];
    const answers = prompts.map((p) => ({
      promptId: p.id,
      text: (quipInputs[p.id] || "").trim(),
    }));
    if (answers.some((a) => !a.text)) return;
    sound.playLockIn();
    send({ type: "player_submit_quips", answers });
  };

  const handleSubmitBluff = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    sound.playLockIn();
    send({ type: "player_submit_bluff", text: textInput.trim() });
  };

  const handleSubmitCaption = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    sound.playLockIn();
    send({ type: "player_submit_caption", text: textInput.trim() });
  };

  const handleVote = (optionId: string) => {
    sound.playLockIn();
    send({ type: "player_vote", optionId });
  };

  return (
    <div className="max-w-lg mx-auto px-3 sm:px-4 py-4 space-y-4">
      {/* Header */}
      <Card>
        <Card.Content className="py-2.5 px-4 flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-extrabold min-w-0">
            <span className="text-xl">{me?.avatar ?? playerAvatar}</span>
            <span className="truncate">{me?.name ?? playerName}</span>
            {!connected && (
              <Chip size="sm" color="danger">
                Offline
              </Chip>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Chip color="accent" variant="soft" className="font-black">
              {(me?.score ?? 0).toLocaleString()} pts
            </Chip>
            <Button isIconOnly size="sm" variant="ghost" onPress={onToggleTheme} aria-label="Toggle theme">
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </Button>
          </div>
        </Card.Content>
      </Card>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-600 dark:text-red-300 text-sm font-semibold">
          {error}
        </div>
      )}

      {/* LOBBY */}
      {state.phase === "lobby" && (
        <Card>
          <Card.Content className="py-10 px-6 text-center items-center space-y-4">
            <div className="text-6xl">{me?.avatar ?? playerAvatar}</div>
            <h1 className="text-2xl font-black">You&apos;re in the Party!</h1>
            <p className="text-sm text-[var(--muted)]">
              Waiting for <strong className="text-[var(--foreground)]">{state.title}</strong> to start...
            </p>
            <Chip color="warning" variant="soft" className="font-bold">
              Room {pin}
            </Chip>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {REACTIONS.map((emoji) => (
                <Button
                  key={emoji}
                  isIconOnly
                  variant="secondary"
                  className="text-2xl w-12 h-12 rounded-full"
                  onPress={() => sendReaction(emoji)}
                >
                  {emoji}
                </Button>
              ))}
            </div>
          </Card.Content>
        </Card>
      )}

      {/* PROMPT INPUT */}
      {state.phase === "prompt_input" && (
        <>
          {state.yourSubmitted ? (
            <Card>
              <Card.Content className="py-12 px-6 text-center items-center space-y-3">
                <Sparkles size={44} className="text-amber-500" />
                <h2 className="text-2xl font-black">Submitted!</h2>
                <p className="text-[var(--muted)]">
                  Waiting for the rest of the galaxy... ({remainingSec}s)
                </p>
              </Card.Content>
            </Card>
          ) : state.mode === "quip_wars" ? (
            <Card>
              <Card.Content className="p-5">
                <form onSubmit={handleSubmitQuips} className="space-y-4">
                  <div className="flex items-center justify-between">
                    <Chip color="warning" variant="soft" className="font-bold">
                      🎭 Quip Wars • Round {state.round}
                    </Chip>
                    <Chip variant="soft" className="font-black">
                      {remainingSec}s
                    </Chip>
                  </div>
                  {(state.yourPrompts ?? []).map((p, idx) => (
                    <div key={p.id} className="space-y-1.5">
                      <label className="text-sm font-bold block">
                        Prompt {idx + 1}: {p.text}
                      </label>
                      <Input
                        fullWidth
                        maxLength={90}
                        placeholder="Type your funniest answer..."
                        value={quipInputs[p.id] ?? ""}
                        onChange={(e) =>
                          setQuipInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                      />
                    </div>
                  ))}
                  <Button type="submit" size="lg" variant="primary" fullWidth className="font-black">
                    <Send size={18} /> Lock In Answers
                  </Button>
                </form>
              </Card.Content>
            </Card>
          ) : state.mode === "fake_fact" ? (
            <Card>
              <Card.Content className="p-5">
                <form onSubmit={handleSubmitBluff} className="space-y-4">
                  <div className="flex items-center justify-between">
                    <Chip color="warning" variant="soft" className="font-bold">
                      🤥 Write a Convincing Lie!
                    </Chip>
                    <Chip variant="soft" className="font-black">
                      {remainingSec}s
                    </Chip>
                  </div>
                  <p className="text-base font-extrabold">{state.stagePrompt}</p>
                  <Input
                    fullWidth
                    maxLength={60}
                    placeholder="Fill in the blank with a believable lie..."
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                  />
                  <Button
                    type="submit"
                    size="lg"
                    variant="primary"
                    fullWidth
                    isDisabled={!textInput.trim()}
                    className="font-black"
                  >
                    <Send size={18} /> Submit Lie
                  </Button>
                </form>
              </Card.Content>
            </Card>
          ) : (
            <Card>
              <Card.Content className="p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <Chip color="warning" variant="soft" className="font-bold">
                    🎨 Draw This!
                  </Chip>
                  <Chip variant="soft" className="font-black">
                    {remainingSec}s
                  </Chip>
                </div>
                <h2 className="text-xl font-black text-[var(--accent)]">
                  {state.yourPrompts?.[0]?.text || "Draw something awesome!"}
                </h2>
                <DrawingCanvas
                  onSubmit={(img) => {
                    sound.playLockIn();
                    send({ type: "player_submit_drawing", imageDataUrl: img });
                  }}
                />
              </Card.Content>
            </Card>
          )}
        </>
      )}

      {/* CAPTION INPUT */}
      {state.phase === "caption_input" && (
        <>
          {state.isCurrentArtist ? (
            <Card>
              <Card.Content className="py-12 px-6 text-center space-y-2">
                <h2 className="text-2xl font-black">🎨 That&apos;s YOUR masterpiece!</h2>
                <p className="text-[var(--muted)]">
                  Everyone else is inventing fake titles... ({remainingSec}s)
                </p>
              </Card.Content>
            </Card>
          ) : state.yourSubmitted ? (
            <Card>
              <Card.Content className="py-12 px-6 text-center items-center space-y-3">
                <Sparkles size={44} className="text-amber-500" />
                <h2 className="text-2xl font-black">Fake Title Locked In!</h2>
                <p className="text-[var(--muted)]">Waiting for other players... ({remainingSec}s)</p>
              </Card.Content>
            </Card>
          ) : (
            <Card>
              <Card.Content className="p-5">
                <form onSubmit={handleSubmitCaption} className="space-y-4">
                  <div className="flex items-center justify-between">
                    <Chip color="warning" variant="soft" className="font-bold">
                      🎨 Invent a Fake Title!
                    </Chip>
                    <Chip variant="soft" className="font-black">
                      {remainingSec}s
                    </Chip>
                  </div>
                  {state.stageImage && (
                    <img
                      src={state.stageImage}
                      alt="Drawing to caption"
                      className="w-full rounded-xl bg-white shadow"
                    />
                  )}
                  <Input
                    fullWidth
                    maxLength={60}
                    placeholder="What is this drawing of?"
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                  />
                  <Button
                    type="submit"
                    size="lg"
                    variant="primary"
                    fullWidth
                    isDisabled={!textInput.trim()}
                    className="font-black"
                  >
                    <Send size={18} /> Submit Fake Title
                  </Button>
                </form>
              </Card.Content>
            </Card>
          )}
        </>
      )}

      {/* VOTING */}
      {state.phase === "voting" && (
        <Card>
          <Card.Content className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <Chip color="warning" variant="soft" className="font-bold">
                🗳️ Vote Now!
              </Chip>
              <Chip variant="soft" className="font-black">
                {remainingSec}s
              </Chip>
            </div>
            {!state.canVote ? (
              <p className="text-center text-[var(--muted)] py-8">
                Sit tight — everyone else is voting on this one!
              </p>
            ) : state.yourVoted ? (
              <div className="text-center py-8 flex flex-col items-center gap-2">
                <Sparkles size={40} className="text-amber-500" />
                <h3 className="text-xl font-black">Vote Locked In!</h3>
              </div>
            ) : (
              <div className="answer-grid">
                {(state.voteOptions ?? []).map((opt, idx) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={opt.isOwn}
                    className={`answer-tile tile-${idx % 4}`}
                    style={{ opacity: opt.isOwn ? 0.35 : 1 }}
                    onClick={() => handleVote(opt.id)}
                  >
                    <span className="tile-shape">{idx + 1}</span>
                    <span>
                      {opt.text}
                      {opt.isOwn ? " (Yours)" : ""}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Card.Content>
        </Card>
      )}

      {/* REVEAL / SCOREBOARD */}
      {(state.phase === "reveal" || state.phase === "scoreboard") && (
        <Card>
          <Card.Content className="py-10 px-6 text-center items-center space-y-3">
            <Trophy size={44} className="text-amber-500" />
            <h2 className="text-2xl font-black">Eyes on the big screen!</h2>
            <p className="text-[var(--muted)]">
              You&apos;re in <strong className="text-[var(--foreground)]">#{myRank ?? "—"}</strong> place with{" "}
              <strong className="text-[var(--foreground)]">
                {(me?.score ?? 0).toLocaleString()} pts
              </strong>
              .
            </p>
          </Card.Content>
        </Card>
      )}

      {/* PODIUM */}
      {state.phase === "podium" && (
        <Card className="shadow-xl">
          <Card.Content className="py-10 px-6 text-center items-center space-y-4">
            <div className="text-6xl">
              {myRank === 1 ? "🥇" : myRank === 2 ? "🥈" : myRank === 3 ? "🥉" : "🎉"}
            </div>
            <h1 className="text-3xl font-black">Finished #{myRank ?? "—"}!</h1>
            <div className="text-2xl font-black text-[var(--accent)]">
              {(me?.score ?? 0).toLocaleString()} pts
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {REACTIONS.map((emoji) => (
                <Button
                  key={emoji}
                  isIconOnly
                  variant="secondary"
                  className="text-2xl w-12 h-12 rounded-full"
                  onPress={() => sendReaction(emoji)}
                >
                  {emoji}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap justify-center gap-2.5">
              <Button size="lg" variant="primary" onPress={onExit} className="font-bold">
                Play Again
              </Button>
              <a
                href="https://buy.stripe.com/14AfZi9H45Sq67R6JXenS03"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 h-12 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-600 dark:text-amber-300 font-bold text-sm no-underline transition-colors"
              >
                ☕ Tip the Creator
              </a>
            </div>
          </Card.Content>
        </Card>
      )}
    </div>
  );
}
