import crypto from "node:crypto";
import type { WebSocket } from "ws";
import {
  COSMIC_TEAMS,
  type ClientMessage,
  type GamePhase,
  type GameStateSnapshot,
  type LeaderboardEntry,
  type Player,
  type PlayerFeedback,
  type PublicQuestion,
  type Question,
  type QuestionResultSummary,
  type Quiz,
  type RoomSettings,
  type ServerMessage,
  type TeamLeaderboardEntry,
} from "../shared/types.js";
import { gradeAnswer, normalizeTextAnswer } from "../shared/scoring.js";
import { containsProfanity, generateSafeName } from "./rateLimit.js";
import { HttpError, safeEqual } from "./security.js";

const MAX_PLAYERS_PER_ROOM = Math.max(2, Number(process.env.MAX_PLAYERS_PER_ROOM || 100));
const WS_MSG_WINDOW_MS = 10_000;
const WS_MSG_MAX_PER_WINDOW = 60;

const AVATARS = [
  "🦊", "🐼", "🦁", "🐸", "🐙", "🦄", "🦖", "🐝",
  "🐧", "🦉", "🐢", "🐬", "🚀", "⚡", "🍕", "🎮",
];

const ALLOWED_REACTIONS = new Set(["🔥", "😂", "🤯", "👏", "🚀", "🎉", "🪐", "❤️"]);
const INTRO_DURATION_MS = 3500;
const ROOM_IDLE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

interface RoomPlayer extends Player {
  token: string;
}

interface AnswerRecord {
  optionIds?: string[];
  text?: string;
  answeredAt: number;
  isCorrect: boolean;
  isPoll: boolean;
  basePoints: number;
  streakBonus: number;
  totalEarned: number;
}

interface SocketMeta {
  ws: WebSocket;
  role: "host" | "player" | "screen";
  playerId?: string;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export class GameRoom {
  readonly pin: string;
  readonly hostToken: string;
  readonly quizId: string;
  readonly quizTitle: string;
  private questions: Question[];
  phase: GamePhase = "lobby";
  private questionIndex = -1;
  private phaseStartedAt = Date.now();
  private phaseEndsAt: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  lastActivityAt = Date.now();

  settings: RoomSettings;
  private players = new Map<string, RoomPlayer>();
  private answers = new Map<string, AnswerRecord>();
  private lastResult: QuestionResultSummary | null = null;
  private lastFeedbackByPlayer = new Map<string, PlayerFeedback>();
  private sockets = new Set<SocketMeta>();

  constructor(pin: string, quiz: Quiz, settings?: Partial<RoomSettings>) {
    this.pin = pin;
    this.hostToken = crypto.randomUUID();
    this.quizId = quiz.id;
    this.quizTitle = quiz.title;

    this.settings = {
      locked: false,
      randomizeOrder: Boolean(settings?.randomizeOrder),
      randomizeAnswers: Boolean(settings?.randomizeAnswers),
      showLeaderboard: settings?.showLeaderboard ?? true,
      autoAdvanceOnAllAnswered: settings?.autoAdvanceOnAllAnswered ?? true,
      teamMode: Boolean(settings?.teamMode),
      teamCount: (settings?.teamCount === 2 || settings?.teamCount === 3 || settings?.teamCount === 4
        ? settings.teamCount
        : 2),
      bigScreenOnly: Boolean(settings?.bigScreenOnly),
      safeNamesOnly: Boolean(settings?.safeNamesOnly),
    };

    let qs = quiz.questions.map((q) => ({
      ...q,
      options: q.options.map((o) => ({ ...o })),
    }));
    if (this.settings.randomizeOrder) {
      qs = shuffleArray(qs);
    }
    if (this.settings.randomizeAnswers) {
      qs = qs.map((q) =>
        q.type === "quiz" || q.type === "multi_select" || q.type === "poll"
          ? { ...q, options: shuffleArray(q.options) }
          : q
      );
    }
    this.questions = qs;
  }

  getMeta() {
    return {
      exists: true,
      pin: this.pin,
      phase: this.phase,
      quizTitle: this.quizTitle,
      locked: this.settings.locked,
      playerCount: this.players.size,
      teamMode: this.settings.teamMode,
      teamCount: this.settings.teamCount,
      safeNamesOnly: this.settings.safeNamesOnly,
    };
  }

  joinPlayer(
    rawName: string,
    preferredAvatar?: string,
    preferredTeamId?: string
  ): { playerId: string; playerToken: string; name: string; avatar: string; teamId?: string } {
    this.lastActivityAt = Date.now();
    if (this.settings.locked) {
      throw new HttpError(403, "This room is locked by the host.");
    }
    if (this.phase === "podium") {
      throw new HttpError(400, "This game has already finished.");
    }
    if (this.players.size >= MAX_PLAYERS_PER_ROOM) {
      throw new HttpError(400, "This room is full.");
    }

    let name = this.settings.safeNamesOnly
      ? generateSafeName()
      : rawName.trim().slice(0, 20);

    if (!name) {
      name = generateSafeName();
    } else if (containsProfanity(name)) {
      throw new HttpError(400, "Please choose a family-friendly nickname.");
    }

    const existingNames = new Set(Array.from(this.players.values()).map((p) => p.name.toLowerCase()));
    let finalName = name;
    let suffix = 2;
    while (existingNames.has(finalName.toLowerCase())) {
      finalName = `${name.slice(0, 17)} ${suffix++}`;
    }

    const playerId = crypto.randomUUID().slice(0, 12);
    const playerToken = crypto.randomUUID();
    const avatar =
      preferredAvatar && AVATARS.includes(preferredAvatar)
        ? preferredAvatar
        : AVATARS[this.players.size % AVATARS.length];

    let teamId: string | undefined;
    if (this.settings.teamMode) {
      const activeTeams = COSMIC_TEAMS.slice(0, this.settings.teamCount);
      const validPreferred = activeTeams.find((t) => t.id === preferredTeamId);
      if (validPreferred) {
        teamId = validPreferred.id;
      } else {
        // Auto-balance into team with fewest players
        const counts = new Map(activeTeams.map((t) => [t.id, 0]));
        for (const p of this.players.values()) {
          if (p.teamId && counts.has(p.teamId)) {
            counts.set(p.teamId, (counts.get(p.teamId) ?? 0) + 1);
          }
        }
        teamId = activeTeams.sort((a, b) => (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0))[0].id;
      }
    }

    this.players.set(playerId, {
      id: playerId,
      name: finalName,
      avatar,
      teamId,
      score: 0,
      streak: 0,
      maxStreak: 0,
      correctCount: 0,
      totalAnswered: 0,
      connected: true,
      lastRank: this.players.size + 1,
      joinedAt: Date.now(),
      token: playerToken,
    });

    this.broadcastState();
    return { playerId, playerToken, name: finalName, avatar, teamId };
  }

  attachSocket(ws: WebSocket, role: "host" | "player" | "screen", token: string, playerId?: string): boolean {
    this.lastActivityAt = Date.now();
    if (role === "host") {
      if (!safeEqual(token, this.hostToken)) return false;
    } else if (role === "player" && playerId) {
      const player = this.players.get(playerId);
      if (!player || !safeEqual(player.token, token)) return false;
      player.connected = true;
    } else if (role === "screen") {
      // Read-only big-screen / Chromecast display: no secret token required, cannot mutate state
      playerId = undefined;
    } else {
      return false;
    }

    const meta: SocketMeta = { ws, role, playerId };
    this.sockets.add(meta);

    this.sendTo(ws, { type: "state", state: this.buildSnapshot(playerId) });
    if (role === "player") {
      this.broadcastState();
    }

    let msgWindowStart = Date.now();
    let msgCount = 0;

    ws.on("message", (data) => {
      const now = Date.now();
      if (now - msgWindowStart > WS_MSG_WINDOW_MS) {
        msgWindowStart = now;
        msgCount = 0;
      }
      if (++msgCount > WS_MSG_MAX_PER_WINDOW) {
        this.sendTo(ws, { type: "error", message: "Too many messages. Slow down." });
        return;
      }
      this.lastActivityAt = now;
      // A malformed message (bad JSON, "null", wrong field types) must not crash the server
      try {
        const msg = JSON.parse(String(data)) as ClientMessage;
        if (msg.type === "ping") {
          this.sendTo(ws, { type: "pong", serverTime: Date.now() });
          return;
        }
        if (meta.role === "host") {
          this.handleHostMessage(msg);
        } else if (meta.playerId) {
          this.handlePlayerMessage(meta.playerId, msg, ws);
        }
      } catch {
        this.sendTo(ws, { type: "error", message: "Invalid message" });
      }
    });

    ws.on("close", () => {
      this.sockets.delete(meta);
      if (meta.role === "player" && meta.playerId) {
        const stillOpen = Array.from(this.sockets).some(
          (s) => s.role === "player" && s.playerId === meta.playerId
        );
        if (!stillOpen) {
          const p = this.players.get(meta.playerId);
          if (p) {
            p.connected = false;
            this.broadcastState();
          }
        }
      }
    });

    return true;
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private handleHostMessage(msg: ClientMessage): void {
    switch (msg.type) {
      case "host_toggle_lock":
        this.settings.locked = Boolean(msg.locked);
        this.broadcastState();
        break;
      case "host_kick_player": {
        if (!this.players.has(msg.playerId)) return;
        this.players.delete(msg.playerId);
        this.answers.delete(msg.playerId);
        for (const s of this.sockets) {
          if (s.role === "player" && s.playerId === msg.playerId) {
            this.sendTo(s.ws, { type: "kicked", reason: "Removed by host" });
            try {
              s.ws.close(4001, "Kicked by host");
            } catch {
              // ignore
            }
          }
        }
        this.broadcastState();
        break;
      }
      case "host_start_game":
        if (this.phase !== "lobby" || this.questions.length === 0) return;
        this.questionIndex = 0;
        this.enterQuestionIntro();
        break;
      case "host_skip_timer":
        if (this.phase === "question_intro") this.startActiveQuestion();
        else if (this.phase === "question_active") this.finishQuestion();
        break;
      case "host_next":
        if (this.phase === "question_results") {
          const isLast = this.questionIndex >= this.questions.length - 1;
          if (isLast) {
            this.phase = "podium";
            this.phaseStartedAt = Date.now();
            this.phaseEndsAt = null;
            this.broadcastState();
          } else if (this.settings.showLeaderboard) {
            this.phase = "leaderboard";
            this.phaseStartedAt = Date.now();
            this.phaseEndsAt = null;
            this.broadcastState();
          } else {
            this.questionIndex += 1;
            this.enterQuestionIntro();
          }
        } else if (this.phase === "leaderboard") {
          if (this.questionIndex + 1 < this.questions.length) {
            this.questionIndex += 1;
            this.enterQuestionIntro();
          } else {
            this.phase = "podium";
            this.phaseStartedAt = Date.now();
            this.phaseEndsAt = null;
            this.broadcastState();
          }
        }
        break;
      case "host_end_game":
        this.clearTimer();
        this.phase = "podium";
        this.phaseStartedAt = Date.now();
        this.phaseEndsAt = null;
        this.broadcastState();
        break;
    }
  }

  private handlePlayerMessage(playerId: string, msg: ClientMessage, ws: WebSocket): void {
    const player = this.players.get(playerId);
    if (!player) return;

    if (msg.type === "player_reaction") {
      if ((this.phase === "lobby" || this.phase === "podium") && ALLOWED_REACTIONS.has(msg.emoji)) {
        const reaction: ServerMessage = {
          type: "reaction",
          id: crypto.randomUUID().slice(0, 8),
          emoji: msg.emoji,
          playerName: player.name,
        };
        for (const s of this.sockets) {
          this.sendTo(s.ws, reaction);
        }
      }
      return;
    }

    if (msg.type !== "player_answer") return;
    if (this.phase !== "question_active") return;
    if (this.answers.has(playerId)) {
      this.sendTo(ws, { type: "error", message: "Answer already submitted" });
      return;
    }

    const question = this.questions[this.questionIndex];
    if (!question) return;

    const now = Date.now();
    const elapsedMs = Math.max(0, now - this.phaseStartedAt);
    // Stored answers are read again when the question ends, so keep only well-formed values
    const submission = {
      optionIds: Array.isArray(msg.optionIds)
        ? msg.optionIds.filter((id) => typeof id === "string")
        : undefined,
      text: typeof msg.text === "string" ? msg.text : undefined,
    };
    const grade = gradeAnswer(question, submission, elapsedMs, player.streak);

    this.answers.set(playerId, {
      ...submission,
      answeredAt: now,
      ...grade,
    });

    this.broadcastState();

    if (this.settings.autoAdvanceOnAllAnswered) {
      const connected = Array.from(this.players.values()).filter((p) => p.connected);
      if (connected.length > 0 && connected.every((p) => this.answers.has(p.id))) {
        this.finishQuestion();
      }
    }
  }

  private enterQuestionIntro(): void {
    this.clearTimer();
    const now = Date.now();
    this.phase = "question_intro";
    this.phaseStartedAt = now;
    this.phaseEndsAt = now + INTRO_DURATION_MS;
    this.answers.clear();
    this.lastResult = null;
    this.lastFeedbackByPlayer.clear();
    this.broadcastState();
    this.timer = setTimeout(() => this.startActiveQuestion(), INTRO_DURATION_MS);
  }

  private startActiveQuestion(): void {
    this.clearTimer();
    const question = this.questions[this.questionIndex];
    if (!question) return;
    const now = Date.now();
    const durationMs = Math.max(5, question.timeLimitSec) * 1000;
    this.phase = "question_active";
    this.phaseStartedAt = now;
    this.phaseEndsAt = now + durationMs;
    this.broadcastState();
    this.timer = setTimeout(() => this.finishQuestion(), durationMs);
  }

  private finishQuestion(): void {
    if (this.phase !== "question_active") return;
    this.clearTimer();

    const question = this.questions[this.questionIndex];
    if (!question) return;

    const prevOrder = Array.from(this.players.values()).sort(
      (a, b) => b.score - a.score || a.joinedAt - b.joinedAt
    );
    prevOrder.forEach((p, idx) => {
      p.lastRank = idx + 1;
    });

    const distribution: Record<string, number> = {};
    for (const opt of question.options) distribution[opt.id] = 0;

    const textCountsMap = new Map<string, { display: string; count: number; isCorrect: boolean }>();
    let totalAnswered = 0;
    let correctCount = 0;

    for (const player of this.players.values()) {
      const ans = this.answers.get(player.id);
      if (ans) {
        totalAnswered++;
        player.totalAnswered += 1;
        if (ans.optionIds) {
          for (const oid of ans.optionIds) {
            distribution[oid] = (distribution[oid] ?? 0) + 1;
          }
        }
        if (question.type === "type_answer" && ans.text) {
          const norm = normalizeTextAnswer(ans.text);
          const existing = textCountsMap.get(norm);
          if (existing) existing.count += 1;
          else textCountsMap.set(norm, { display: ans.text.trim(), count: 1, isCorrect: ans.isCorrect });
        }
        if (!ans.isPoll) {
          if (ans.isCorrect) {
            correctCount++;
            player.score += ans.totalEarned;
            player.streak += 1;
            player.maxStreak = Math.max(player.maxStreak, player.streak);
            player.correctCount += 1;
          } else {
            player.streak = 0;
          }
        }
      } else if (question.type !== "poll") {
        player.streak = 0;
      }
    }

    const sortedPlayers = Array.from(this.players.values()).sort(
      (a, b) => b.score - a.score || b.correctCount - a.correctCount || a.joinedAt - b.joinedAt
    );
    const rankById = new Map<string, number>();
    sortedPlayers.forEach((p, idx) => rankById.set(p.id, idx + 1));

    this.lastFeedbackByPlayer.clear();
    for (const player of sortedPlayers) {
      const ans = this.answers.get(player.id);
      this.lastFeedbackByPlayer.set(player.id, {
        questionId: question.id,
        answered: Boolean(ans),
        isCorrect: ans ? ans.isCorrect : false,
        isPoll: question.type === "poll",
        basePoints: ans ? ans.basePoints : 0,
        streakBonus: ans ? ans.streakBonus : 0,
        totalEarned: ans ? ans.totalEarned : 0,
        newScore: player.score,
        streak: player.streak,
        rank: rankById.get(player.id) ?? 1,
        totalPlayers: sortedPlayers.length,
      });
    }

    this.lastResult = {
      questionId: question.id,
      type: question.type,
      correctOptionIds: question.options.filter((o) => o.isCorrect).map((o) => o.id),
      acceptedAnswers: question.acceptedAnswers ?? [],
      distribution,
      textAnswerCounts: Array.from(textCountsMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 8)
        .map((item) => ({ text: item.display, count: item.count, isCorrect: item.isCorrect })),
      totalAnswered,
      correctCount,
      explanation: question.explanation,
    };

    this.phase = "question_results";
    this.phaseStartedAt = Date.now();
    this.phaseEndsAt = null;
    this.broadcastState();
  }

  private buildLeaderboard(): LeaderboardEntry[] {
    const sorted = Array.from(this.players.values()).sort(
      (a, b) => b.score - a.score || b.correctCount - a.correctCount || a.joinedAt - b.joinedAt
    );
    return sorted.map((p, idx) => {
      const rank = idx + 1;
      return {
        playerId: p.id,
        name: p.name,
        avatar: p.avatar,
        teamId: p.teamId,
        score: p.score,
        streak: p.streak,
        rank,
        rankDelta: p.lastRank - rank,
        correctCount: p.correctCount,
      };
    });
  }

  private buildTeamLeaderboard(): TeamLeaderboardEntry[] {
    if (!this.settings.teamMode) return [];
    const activeTeams = COSMIC_TEAMS.slice(0, this.settings.teamCount);
    const totals = activeTeams.map((t) => {
      const members = Array.from(this.players.values()).filter((p) => p.teamId === t.id);
      const sum = members.reduce((acc, p) => acc + p.score, 0);
      // Average score per member so uneven team sizes stay fair
      const avgScore = members.length > 0 ? Math.round(sum / members.length) : 0;
      return {
        teamId: t.id,
        name: t.name,
        emoji: t.emoji,
        color: t.color,
        score: avgScore,
        memberCount: members.length,
        rank: 1,
      };
    });
    totals.sort((a, b) => b.score - a.score);
    totals.forEach((t, idx) => {
      t.rank = idx + 1;
    });
    return totals;
  }

  private buildPublicQuestion(): PublicQuestion | null {
    const q = this.questions[this.questionIndex];
    if (!q) return null;
    return {
      id: q.id,
      index: this.questionIndex,
      total: this.questions.length,
      type: q.type,
      prompt: q.prompt,
      imageUrl: q.imageUrl,
      timeLimitSec: q.timeLimitSec,
      pointsMultiplier: q.pointsMultiplier,
      options: q.options.map((o) => ({ id: o.id, text: o.text })),
    };
  }

  private buildSnapshot(forPlayerId?: string): GameStateSnapshot {
    const players: Player[] = Array.from(this.players.values()).map(({ token: _t, ...rest }) => rest);
    return {
      pin: this.pin,
      quizTitle: this.quizTitle,
      quizId: this.quizId,
      phase: this.phase,
      questionIndex: this.questionIndex,
      totalQuestions: this.questions.length,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      serverTime: Date.now(),
      settings: this.settings,
      players,
      answeredPlayerIds: Array.from(this.answers.keys()),
      currentQuestion: this.buildPublicQuestion(),
      lastResult: this.phase === "question_results" ? this.lastResult : null,
      leaderboard: this.buildLeaderboard(),
      teamLeaderboard: this.buildTeamLeaderboard(),
      yourPlayerId: forPlayerId,
      yourFeedback:
        forPlayerId && this.phase === "question_results"
          ? (this.lastFeedbackByPlayer.get(forPlayerId) ?? null)
          : null,
      hasAnswered: forPlayerId ? this.answers.has(forPlayerId) : undefined,
    };
  }

  private sendTo(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcastState(): void {
    const hostSnapshot = this.buildSnapshot(undefined);
    for (const s of this.sockets) {
      if (s.role === "player" && s.playerId) {
        this.sendTo(s.ws, { type: "state", state: this.buildSnapshot(s.playerId) });
      } else {
        this.sendTo(s.ws, { type: "state", state: hostSnapshot });
      }
    }
  }

  dispose(): void {
    this.clearTimer();
    for (const s of this.sockets) {
      try {
        s.ws.close(1001, "Room expired");
      } catch {
        // ignore
      }
    }
    this.sockets.clear();
  }
}

export class RoomManager {
  private rooms = new Map<string, GameRoom>();

  constructor() {
    setInterval(() => {
      const cutoff = Date.now() - ROOM_IDLE_TTL_MS;
      for (const [pin, room] of this.rooms) {
        if (room.lastActivityAt < cutoff) {
          room.dispose();
          this.rooms.delete(pin);
        }
      }
    }, 15 * 60 * 1000).unref();
  }

  createRoom(quiz: Quiz, settings?: Partial<RoomSettings>): GameRoom {
    for (let attempt = 0; attempt < 20; attempt++) {
      const pin = String(crypto.randomInt(100000, 1000000));
      const existing = this.rooms.get(pin);
      if (!existing || existing.phase === "podium") {
        existing?.dispose();
        const room = new GameRoom(pin, quiz, settings);
        this.rooms.set(pin, room);
        return room;
      }
    }
    throw new Error("Could not allocate a unique room PIN.");
  }

  getRoom(pin: string): GameRoom | undefined {
    return this.rooms.get(pin);
  }

  activeRoomCount(): number {
    return this.rooms.size;
  }
}
