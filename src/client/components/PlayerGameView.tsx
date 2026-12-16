import React, { useEffect, useRef, useState } from "react";
import { Button, Card, Chip, Input, Spinner } from "@heroui/react";
import { Check, Flame, Moon, Send, Sparkles, Sun, Trophy } from "lucide-react";
import { useCountdown, useRoomSocket } from "../lib/useRoomSocket";
import { sound } from "../lib/sound";
import { COSMIC_TEAMS } from "../../shared/types";
import type { ThemeMode } from "../lib/useTheme";

const SHAPES = ["▲", "◆", "●", "■"];
const REACTIONS = ["🔥", "😂", "🤯", "👏", "🚀", "🎉"];

interface PlayerGameViewProps {
  pin: string;
  playerId: string;
  playerToken: string;
  playerName: string;
  playerAvatar: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onExit: () => void;
}

export function PlayerGameView({
  pin,
  playerId,
  playerToken,
  playerName,
  playerAvatar,
  theme,
  onToggleTheme,
  onExit,
}: PlayerGameViewProps) {
  const [kickedMsg, setKickedMsg] = useState<string | null>(null);
  const { state, connected, error, send, clockOffsetMs } = useRoomSocket({
    pin,
    role: "player",
    token: playerToken,
    playerId,
    onKicked: (reason) => setKickedMsg(reason),
  });

  const [selectedMulti, setSelectedMulti] = useState<string[]>([]);
  const [typedAnswer, setTypedAnswer] = useState("");
  const prevQuestionId = useRef<string | null>(null);
  const prevFeedbackId = useRef<string | null>(null);

  const remainingMs = useCountdown(state?.phaseEndsAt ?? null, clockOffsetMs);
  const remainingSec = Math.ceil(remainingMs / 1000);

  useEffect(() => {
    const qId = state?.currentQuestion?.id ?? null;
    if (qId !== prevQuestionId.current) {
      prevQuestionId.current = qId;
      setSelectedMulti([]);
      setTypedAnswer("");
    }
  }, [state?.currentQuestion?.id]);

  useEffect(() => {
    const fb = state?.yourFeedback;
    if (fb && fb.questionId !== prevFeedbackId.current) {
      prevFeedbackId.current = fb.questionId;
      if (fb.isPoll) sound.playResults();
      else if (fb.isCorrect) sound.playCorrect();
      else sound.playWrong();
    }
  }, [state?.yourFeedback]);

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
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <Spinner size="lg" />
        <p className="text-sm text-[var(--muted)]">Joining room {pin}...</p>
        {error && <p className="text-red-500 font-semibold">{error}</p>}
      </div>
    );
  }

  const me = state.players.find((p) => p.id === playerId);
  const myTeam = COSMIC_TEAMS.find((t) => t.id === me?.teamId);
  const myRank = state.leaderboard.find((e) => e.playerId === playerId)?.rank;
  const q = state.currentQuestion;
  const sendReaction = (emoji: string) => send({ type: "player_reaction", emoji });

  const submitSingle = (optionId: string) => {
    if (state.hasAnswered) return;
    sound.playLockIn();
    send({ type: "player_answer", optionIds: [optionId] });
  };

  const toggleMulti = (optionId: string) => {
    if (state.hasAnswered) return;
    setSelectedMulti((prev) =>
      prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId]
    );
  };

  const submitMulti = () => {
    if (state.hasAnswered || selectedMulti.length === 0) return;
    sound.playLockIn();
    send({ type: "player_answer", optionIds: selectedMulti });
  };

  const submitText = (e: React.FormEvent) => {
    e.preventDefault();
    if (state.hasAnswered || !typedAnswer.trim()) return;
    sound.playLockIn();
    send({ type: "player_answer", text: typedAnswer.trim() });
  };

  return (
    <div className="max-w-xl mx-auto px-3 sm:px-4 py-4 space-y-4">
      {/* Status Header */}
      <Card>
        <Card.Content className="py-2.5 px-4 flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-extrabold min-w-0">
            <span className="text-xl">{me?.avatar ?? playerAvatar}</span>
            <span className="truncate">{me?.name ?? playerName}</span>
            {myTeam && (
              <Chip size="sm" style={{ background: myTeam.color, color: "#fff" }}>
                {myTeam.emoji}
              </Chip>
            )}
            {!connected && (
              <Chip size="sm" color="danger">
                Offline
              </Chip>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {me && me.streak >= 2 && (
              <Chip size="sm" color="warning" variant="soft">
                <Flame size={12} /> {me.streak}
              </Chip>
            )}
            <Chip color="accent" variant="soft" className="font-black">
              {(me?.score ?? 0).toLocaleString()} pts
            </Chip>
            <Button isIconOnly size="sm" variant="ghost" onPress={onToggleTheme} aria-label="Toggle theme">
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </Button>
          </div>
        </Card.Content>
      </Card>

      {/* LOBBY */}
      {state.phase === "lobby" && (
        <Card>
          <Card.Content className="py-10 px-6 text-center items-center space-y-4">
            <div className="text-6xl">{me?.avatar ?? playerAvatar}</div>
            <h1 className="text-2xl font-black">You&apos;re in!</h1>
            <p className="text-[var(--muted)] text-sm">
              See your nickname on the host screen? Waiting for{" "}
              <strong className="text-[var(--foreground)]">{state.quizTitle}</strong> to start...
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

      {/* QUESTION INTRO */}
      {state.phase === "question_intro" && q && (
        <Card>
          <Card.Content className="py-12 px-6 text-center items-center space-y-4">
            <Chip color="warning" variant="soft" className="font-bold">
              Question {q.index + 1} of {q.total}
            </Chip>
            <h2 className="text-3xl font-black">Get Ready!</h2>
            <p className="text-[var(--muted)] font-semibold">{q.type.replace("_", " ").toUpperCase()}</p>
            <div className="timer-circle">{Math.max(1, remainingSec)}</div>
          </Card.Content>
        </Card>
      )}

      {/* QUESTION ACTIVE */}
      {state.phase === "question_active" && q && (
        <>
          {state.hasAnswered ? (
            <Card>
              <Card.Content className="py-14 px-6 text-center items-center space-y-3">
                <Sparkles size={46} className="text-amber-500" />
                <h2 className="text-2xl font-black">Answer Locked In!</h2>
                <p className="text-[var(--muted)]">Waiting for other players... ({remainingSec}s)</p>
              </Card.Content>
            </Card>
          ) : (
            <div className="space-y-3.5">
              {!state.settings.bigScreenOnly ? (
                <Card>
                  <Card.Content className="flex-row items-center justify-between gap-3 p-4">
                    <div className="font-extrabold text-base sm:text-lg">{q.prompt}</div>
                    <div
                      className={`timer-circle ${remainingSec <= 5 ? "urgent" : ""}`}
                      style={{ width: 54, height: 54, fontSize: "1.25rem" }}
                    >
                      {remainingSec}
                    </div>
                  </Card.Content>
                </Card>
              ) : (
                <div className="p-3 rounded-xl bg-sky-500/15 border border-sky-500/40 text-center font-bold text-sm">
                  📺 Look at the host screen &amp; tap the matching shape! ({remainingSec}s)
                </div>
              )}

              {!state.settings.bigScreenOnly && q.imageUrl && (
                <img
                  src={q.imageUrl}
                  alt="Question visual"
                  className="max-h-52 rounded-2xl mx-auto shadow-md"
                />
              )}

              {q.type === "type_answer" ? (
                <Card>
                  <Card.Content className="p-5">
                    <form onSubmit={submitText} className="space-y-4">
                      <label className="text-sm font-bold block">Type your answer:</label>
                      <Input
                        fullWidth
                        autoFocus
                        placeholder="Enter answer..."
                        value={typedAnswer}
                        onChange={(e) => setTypedAnswer(e.target.value)}
                      />
                      <Button
                        type="submit"
                        size="lg"
                        variant="primary"
                        fullWidth
                        isDisabled={!typedAnswer.trim()}
                        className="font-black"
                      >
                        <Send size={18} /> Submit Answer
                      </Button>
                    </form>
                  </Card.Content>
                </Card>
              ) : q.type === "multi_select" ? (
                <>
                  <div className="text-center">
                    <Chip color="accent" variant="soft" className="font-bold">
                      Select ALL correct answers, then tap Submit!
                    </Chip>
                  </div>
                  <div className="answer-grid">
                    {q.options.map((opt, idx) => {
                      const picked = selectedMulti.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`answer-tile tile-${idx % 4} ${picked ? "selected" : ""}`}
                          onClick={() => toggleMulti(opt.id)}
                        >
                          <span className="tile-shape">
                            {picked ? <Check size={20} /> : SHAPES[idx % 4]}
                          </span>
                          <span>{state.settings.bigScreenOnly ? `Option ${idx + 1}` : opt.text}</span>
                        </button>
                      );
                    })}
                  </div>
                  <Button
                    size="lg"
                    variant="primary"
                    fullWidth
                    isDisabled={selectedMulti.length === 0}
                    onPress={submitMulti}
                    className="font-black"
                  >
                    <Send size={18} /> Submit ({selectedMulti.length} selected)
                  </Button>
                </>
              ) : (
                <div className="answer-grid">
                  {q.options.map((opt, idx) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`answer-tile tile-${idx % 4}`}
                      onClick={() => submitSingle(opt.id)}
                    >
                      <span className="tile-shape">{SHAPES[idx % 4]}</span>
                      <span>{state.settings.bigScreenOnly ? `Option ${idx + 1}` : opt.text}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* QUESTION RESULTS */}
      {state.phase === "question_results" && state.yourFeedback && (
        <Card
          className={`border-2 ${
            state.yourFeedback.isPoll
              ? "bg-sky-500/15 border-sky-500"
              : state.yourFeedback.isCorrect
                ? "bg-emerald-500/15 border-emerald-500"
                : "bg-rose-500/15 border-rose-500"
          }`}
        >
          <Card.Content className="py-10 px-6 text-center items-center space-y-3">
            <div className="text-6xl">
              {state.yourFeedback.isPoll
                ? "📊"
                : state.yourFeedback.isCorrect
                  ? "🎉"
                  : state.yourFeedback.answered
                    ? "😅"
                    : "⏱️"}
            </div>
            <h1 className="text-3xl font-black">
              {state.yourFeedback.isPoll
                ? "Vote Counted!"
                : state.yourFeedback.isCorrect
                  ? "Correct!"
                  : state.yourFeedback.answered
                    ? "Not quite!"
                    : "Time's up!"}
            </h1>
            {!state.yourFeedback.isPoll && (
              <div className="text-2xl font-black text-[var(--accent)]">
                +{state.yourFeedback.totalEarned.toLocaleString()} pts
              </div>
            )}
            {state.yourFeedback.streakBonus > 0 && (
              <Chip color="warning" variant="soft" className="font-bold">
                🔥 Streak ×{state.yourFeedback.streak} (+{state.yourFeedback.streakBonus} bonus)
              </Chip>
            )}
            <p className="text-[var(--muted)] font-bold">
              You are #{state.yourFeedback.rank} of {state.yourFeedback.totalPlayers}
            </p>
          </Card.Content>
        </Card>
      )}

      {/* LEADERBOARD */}
      {state.phase === "leaderboard" && (
        <Card>
          <Card.Content className="py-10 px-6 text-center items-center space-y-3">
            <Trophy size={46} className="text-amber-500" />
            <h2 className="text-2xl font-black">You&apos;re in #{myRank ?? "—"} place!</h2>
            <p className="text-[var(--muted)]">
              Total Score:{" "}
              <strong className="text-[var(--foreground)]">
                {(me?.score ?? 0).toLocaleString()} pts
              </strong>
            </p>
            <p className="text-xs text-[var(--muted)]">
              Look at the host screen for the next question...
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
            <h1 className="text-3xl font-black">
              {myRank ? `Finished #${myRank}!` : "Game Over!"}
            </h1>
            <div className="text-2xl font-black text-[var(--accent)]">
              {(me?.score ?? 0).toLocaleString()} pts
            </div>
            <p className="text-sm text-[var(--muted)]">
              {me?.correctCount ?? 0} correct • Best streak: {me?.maxStreak ?? 0}
            </p>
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
                Play Another Game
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
