import crypto from "node:crypto";
import type { WebSocket } from "ws";
import type {
  FakeFactPrompt,
  PartyClientMessage,
  PartyLeaderboardEntry,
  PartyMode,
  PartyPhase,
  PartyPlayer,
  PartyRevealEntry,
  PartyServerMessage,
  PartyStateSnapshot,
  PartyVoteOption,
  QuipPrompt,
  SketchPrompt,
} from "../shared/partyTypes.js";
import { FAKE_FACT_PROMPTS, QUIP_PROMPTS, SKETCH_PROMPTS } from "../shared/partyDecks.js";
import { normalizeTextAnswer } from "../shared/scoring.js";
import { containsProfanity, generateSafeName } from "./rateLimit.js";
import { HttpError, safeEqual } from "./security.js";

const MAX_PARTY_PLAYERS = Math.max(2, Number(process.env.MAX_PARTY_PLAYERS || 24));
const WS_MSG_WINDOW_MS = 10_000;
const WS_MSG_MAX_PER_WINDOW = 60;
const SAFE_SKETCH_DATA_URL = /^data:image\/(png|jpeg|jpg|webp);base64,/;

const AVATARS = [
  "🦊", "🐼", "🦁", "🐸", "🐙", "🦄", "🦖", "🐝",
  "🐧", "🦉", "🐢", "🐬", "🚀", "⚡", "🍕", "🎮",
];
const ALLOWED_REACTIONS = new Set(["🔥", "😂", "🤯", "👏", "🚀", "🎉", "🪐", "❤️"]);

const MODE_TITLES: Record<PartyMode, string> = {
  quip_wars: "Quip Wars",
  fake_fact: "Fake Fact",
  sketch_signal: "Sketch Signal",
};

interface InternalPartyPlayer extends PartyPlayer {
  token: string;
}

interface SocketMeta {
  ws: WebSocket;
  role: "host" | "player" | "screen";
  playerId?: string;
}

interface QuipMatchup {
  id: string;
  prompt: string;
  playerIds: string[];
  answers: Map<string, string>; // playerId -> text
  votes: Map<string, string>; // voterId -> targetPlayerId
}

interface SketchSubmission {
  artistId: string;
  prompt: string;
  imageDataUrl: string;
  captions: Map<string, string>; // playerId -> fake title
  votes: Map<string, string>; // voterId -> optionId ("TRUTH" or captionPlayerId)
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export class PartyRoom {
  readonly kind = "party" as const;
  readonly pin: string;
  readonly hostToken: string;
  readonly mode: PartyMode;
  readonly title: string;
  readonly theme?: string;

  phase: PartyPhase = "lobby";
  round = 0;
  totalRounds: number;
  locked = false;
  lastActivityAt = Date.now();

  private phaseStartedAt = Date.now();
  private phaseEndsAt: number | null = null;
  private timer: NodeJS.Timeout | null = null;

  private players = new Map<string, InternalPartyPlayer>();
  private sockets = new Set<SocketMeta>();

  // Decks
  private quipDeck: QuipPrompt[];
  private fakeFactDeck: FakeFactPrompt[];
  private sketchDeck: SketchPrompt[];
  private deckCursor = 0;

  // Quip Wars state
  private quipMatchups: QuipMatchup[] = [];
  private matchupIdx = 0;
  private quipSubmittedPlayers = new Set<string>();

  // Fake Fact state
  private currentFact: FakeFactPrompt | null = null;
  private bluffs = new Map<string, string>(); // playerId -> lie text
  private bluffVotes = new Map<string, string>(); // voterId -> optionId ("TRUTH" or authorId)

  // Sketch Signal state
  private sketchAssignments = new Map<string, string>(); // playerId -> prompt
  private sketchSubmissions: SketchSubmission[] = [];
  private sketchIdx = 0;

  // Shared voting/reveal snapshot cache
  private activeVoteOptions: Array<{ id: string; text: string; authorId?: string; isTruth?: boolean }> = [];
  private lastRevealEntries: PartyRevealEntry[] = [];
  private lastRevealTruth?: string;

  constructor(
    pin: string,
    mode: PartyMode,
    opts?: {
      totalRounds?: number;
      theme?: string;
      customQuips?: QuipPrompt[];
      customFakeFacts?: FakeFactPrompt[];
      customSketches?: SketchPrompt[];
    }
  ) {
    this.pin = pin;
    this.hostToken = crypto.randomUUID();
    this.mode = mode;
    this.theme = opts?.theme?.trim() || undefined;
    this.title = this.theme ? `${MODE_TITLES[mode]}: ${this.theme}` : MODE_TITLES[mode];
    this.totalRounds =
      mode === "sketch_signal"
        ? 1
        : Math.min(8, Math.max(1, opts?.totalRounds ?? (mode === "quip_wars" ? 2 : 4)));

    this.quipDeck = shuffle(opts?.customQuips?.length ? opts.customQuips : QUIP_PROMPTS);
    this.fakeFactDeck = shuffle(opts?.customFakeFacts?.length ? opts.customFakeFacts : FAKE_FACT_PROMPTS);
    this.sketchDeck = shuffle(opts?.customSketches?.length ? opts.customSketches : SKETCH_PROMPTS);
  }

  getMeta() {
    return {
      exists: true,
      kind: "party" as const,
      mode: this.mode,
      pin: this.pin,
      phase: this.phase,
      quizTitle: this.title,
      locked: this.locked,
      playerCount: this.players.size,
      teamMode: false,
      safeNamesOnly: false,
    };
  }

  joinPlayer(rawName: string, preferredAvatar?: string) {
    this.lastActivityAt = Date.now();
    if (this.locked) throw new HttpError(403, "This party room is locked by the host.");
    if (this.phase !== "lobby") throw new HttpError(400, "This party game has already started.");
    if (this.players.size >= MAX_PARTY_PLAYERS) throw new HttpError(400, "This party room is full.");

    let name = rawName.trim().slice(0, 20) || generateSafeName();
    if (containsProfanity(name)) {
      throw new HttpError(400, "Please choose a family-friendly nickname.");
    }

    const existing = new Set(Array.from(this.players.values()).map((p) => p.name.toLowerCase()));
    let finalName = name;
    let suffix = 2;
    while (existing.has(finalName.toLowerCase())) {
      finalName = `${name.slice(0, 17)} ${suffix++}`;
    }

    const playerId = crypto.randomUUID().slice(0, 12);
    const playerToken = crypto.randomUUID();
    const avatar =
      preferredAvatar && AVATARS.includes(preferredAvatar)
        ? preferredAvatar
        : AVATARS[this.players.size % AVATARS.length];

    this.players.set(playerId, {
      id: playerId,
      name: finalName,
      avatar,
      score: 0,
      connected: true,
      joinedAt: Date.now(),
      token: playerToken,
    });

    this.broadcastState();
    return { kind: "party" as const, mode: this.mode, playerId, playerToken, name: finalName, avatar };
  }

  attachSocket(ws: WebSocket, role: "host" | "player" | "screen", token: string, playerId?: string): boolean {
    this.lastActivityAt = Date.now();
    if (role === "host") {
      if (!safeEqual(token, this.hostToken)) return false;
    } else if (role === "player" && playerId) {
      const p = this.players.get(playerId);
      if (!p || !safeEqual(p.token, token)) return false;
      p.connected = true;
    } else if (role === "screen") {
      // Read-only big-screen / Chromecast display: no secret token required, cannot mutate state
      playerId = undefined;
    } else {
      return false;
    }

    const meta: SocketMeta = { ws, role, playerId };
    this.sockets.add(meta);
    this.sendTo(ws, { type: "party_state", state: this.buildSnapshot(playerId) });
    if (role === "player") this.broadcastState();

    let msgWindowStart = Date.now();
    let msgCount = 0;

    ws.on("message", (data) => {
      const now = Date.now();
      if (now - msgWindowStart > WS_MSG_WINDOW_MS) {
        msgWindowStart = now;
        msgCount = 0;
      }
      if (++msgCount > WS_MSG_MAX_PER_WINDOW) {
        return;
      }
      this.lastActivityAt = now;
      // A malformed message (bad JSON, "null", wrong field types) must not crash the server
      try {
        const msg = JSON.parse(String(data)) as PartyClientMessage;
        if (msg.type === "ping") {
          this.sendTo(ws, { type: "pong", serverTime: Date.now() });
          return;
        }
        if (meta.role === "host") this.handleHostMessage(msg);
        else if (meta.playerId) this.handlePlayerMessage(meta.playerId, msg, ws);
      } catch {
        // ignore the message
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

  private clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private setPhaseTimer(durationMs: number, onExpire: () => void) {
    this.clearTimer();
    const now = Date.now();
    this.phaseStartedAt = now;
    this.phaseEndsAt = now + durationMs;
    this.timer = setTimeout(onExpire, durationMs);
  }

  private handleHostMessage(msg: PartyClientMessage) {
    switch (msg.type) {
      case "host_toggle_lock":
        this.locked = Boolean(msg.locked);
        this.broadcastState();
        break;
      case "host_kick_player":
        if (!this.players.has(msg.playerId)) return;
        this.players.delete(msg.playerId);
        for (const s of this.sockets) {
          if (s.role === "player" && s.playerId === msg.playerId) {
            this.sendTo(s.ws, { type: "kicked", reason: "Removed by host" });
            try {
              s.ws.close(4001, "Kicked");
            } catch {
              // ignore
            }
          }
        }
        this.broadcastState();
        break;
      case "host_start":
        if (this.phase !== "lobby" || this.players.size < 2) return;
        this.round = 1;
        this.startRound();
        break;
      case "host_skip_timer":
        this.advanceFromTimedPhase();
        break;
      case "host_next":
        this.advanceFromHostClick();
        break;
    }
  }

  private handlePlayerMessage(playerId: string, msg: PartyClientMessage, ws: WebSocket) {
    const player = this.players.get(playerId);
    if (!player) return;

    if (msg.type === "player_reaction") {
      if ((this.phase === "lobby" || this.phase === "podium") && ALLOWED_REACTIONS.has(msg.emoji)) {
        const r: PartyServerMessage = {
          type: "reaction",
          id: crypto.randomUUID().slice(0, 8),
          emoji: msg.emoji,
          playerName: player.name,
        };
        for (const s of this.sockets) this.sendTo(s.ws, r);
      }
      return;
    }

    if (this.mode === "quip_wars") {
      if (msg.type === "player_submit_quips" && this.phase === "prompt_input") {
        for (const ans of msg.answers ?? []) {
          const m = this.quipMatchups.find((x) => x.id === ans.promptId && x.playerIds.includes(playerId));
          if (m) {
            const clean = String(ans.text || "").trim().slice(0, 90);
            if (clean) m.answers.set(playerId, clean);
          }
        }
        this.quipSubmittedPlayers.add(playerId);
        this.broadcastState();
        if (this.allConnectedSubmitted(this.quipSubmittedPlayers)) {
          this.beginQuipVoting(0);
        }
      } else if (msg.type === "player_vote" && this.phase === "voting") {
        const m = this.quipMatchups[this.matchupIdx];
        if (!m) return;
        // In 3+ player games, authors can't vote on their own matchup
        if (this.players.size >= 3 && m.playerIds.includes(playerId)) return;
        if (!this.activeVoteOptions.some((o) => o.id === msg.optionId)) return;
        m.votes.set(playerId, msg.optionId);
        this.broadcastState();
        const eligible = this.getEligibleVoters();
        if (eligible.length > 0 && eligible.every((id) => m.votes.has(id))) {
          this.revealQuipMatchup();
        }
      }
    } else if (this.mode === "fake_fact") {
      if (msg.type === "player_submit_bluff" && this.phase === "prompt_input" && this.currentFact) {
        const clean = String(msg.text || "").trim().slice(0, 60);
        if (!clean) return;
        if (normalizeTextAnswer(clean) === normalizeTextAnswer(this.currentFact.truth)) {
          this.sendTo(ws, {
            type: "error",
            message: "Whoa — you guessed the REAL truth! Type a fake lie instead!",
          });
          return;
        }
        this.bluffs.set(playerId, clean);
        this.broadcastState();
        if (this.allConnectedSubmitted(new Set(this.bluffs.keys()))) {
          this.beginFakeFactVoting();
        }
      } else if (msg.type === "player_vote" && this.phase === "voting") {
        const opt = this.activeVoteOptions.find((o) => o.id === msg.optionId);
        if (!opt || opt.authorId === playerId) return;
        this.bluffVotes.set(playerId, opt.id);
        this.broadcastState();
        const connected = this.getConnectedIds();
        if (connected.length > 0 && connected.every((id) => this.bluffVotes.has(id))) {
          this.revealFakeFact();
        }
      }
    } else if (this.mode === "sketch_signal") {
      if (msg.type === "player_submit_drawing" && this.phase === "prompt_input") {
        const prompt = this.sketchAssignments.get(playerId);
        if (!prompt) return;
        const img = String(msg.imageDataUrl || "");
        if (!SAFE_SKETCH_DATA_URL.test(img)) return;
        if (!this.sketchSubmissions.some((s) => s.artistId === playerId)) {
          this.sketchSubmissions.push({
            artistId: playerId,
            prompt,
            imageDataUrl: img.slice(0, 350_000),
            captions: new Map(),
            votes: new Map(),
          });
        }
        this.broadcastState();
        const submitted = new Set(this.sketchSubmissions.map((s) => s.artistId));
        if (this.allConnectedSubmitted(submitted)) {
          this.beginSketchCaptioning(0);
        }
      } else if (msg.type === "player_submit_caption" && this.phase === "caption_input") {
        const sub = this.sketchSubmissions[this.sketchIdx];
        if (!sub || sub.artistId === playerId) return;
        const clean = String(msg.text || "").trim().slice(0, 60);
        if (!clean) return;
        if (normalizeTextAnswer(clean) === normalizeTextAnswer(sub.prompt)) {
          this.sendTo(ws, {
            type: "error",
            message: "You guessed the real prompt! Type a funny fake title instead!",
          });
          return;
        }
        sub.captions.set(playerId, clean);
        this.broadcastState();
        const needed = this.getConnectedIds().filter((id) => id !== sub.artistId);
        if (needed.length > 0 && needed.every((id) => sub.captions.has(id))) {
          this.beginSketchVoting();
        }
      } else if (msg.type === "player_vote" && this.phase === "voting") {
        const sub = this.sketchSubmissions[this.sketchIdx];
        if (!sub || sub.artistId === playerId) return;
        const opt = this.activeVoteOptions.find((o) => o.id === msg.optionId);
        if (!opt || opt.authorId === playerId) return;
        sub.votes.set(playerId, opt.id);
        this.broadcastState();
        const eligible = this.getConnectedIds().filter((id) => id !== sub.artistId);
        if (eligible.length > 0 && eligible.every((id) => sub.votes.has(id))) {
          this.revealSketch();
        }
      }
    }
  }

  private getConnectedIds(): string[] {
    return Array.from(this.players.values())
      .filter((p) => p.connected)
      .map((p) => p.id);
  }

  private allConnectedSubmitted(submitted: Set<string>): boolean {
    const connected = this.getConnectedIds();
    return connected.length > 0 && connected.every((id) => submitted.has(id));
  }

  private getEligibleVoters(): string[] {
    const connected = this.getConnectedIds();
    if (this.mode === "quip_wars") {
      const m = this.quipMatchups[this.matchupIdx];
      if (!m) return [];
      if (this.players.size < 3) return connected;
      return connected.filter((id) => !m.playerIds.includes(id));
    }
    if (this.mode === "sketch_signal") {
      const sub = this.sketchSubmissions[this.sketchIdx];
      return sub ? connected.filter((id) => id !== sub.artistId) : [];
    }
    return connected;
  }

  private startRound() {
    this.lastRevealEntries = [];
    this.lastRevealTruth = undefined;
    this.activeVoteOptions = [];

    if (this.mode === "quip_wars") {
      const ids = shuffle(Array.from(this.players.keys()));
      this.quipMatchups = [];
      this.quipSubmittedPlayers.clear();

      if (ids.length === 2) {
        // 2-player mode: both players duel on 2 prompts
        for (let k = 0; k < 2; k++) {
          const p = this.quipDeck[this.deckCursor++ % this.quipDeck.length];
          this.quipMatchups.push({
            id: `m-${this.round}-${k}`,
            prompt: p.prompt,
            playerIds: [ids[0], ids[1]],
            answers: new Map(),
            votes: new Map(),
          });
        }
      } else {
        // N players: each player paired with next player in circle (so everyone gets 2 prompts!)
        for (let i = 0; i < ids.length; i++) {
          const p = this.quipDeck[this.deckCursor++ % this.quipDeck.length];
          const a = ids[i];
          const b = ids[(i + 1) % ids.length];
          this.quipMatchups.push({
            id: `m-${this.round}-${i}`,
            prompt: p.prompt,
            playerIds: [a, b],
            answers: new Map(),
            votes: new Map(),
          });
        }
      }

      this.phase = "prompt_input";
      this.setPhaseTimer(65_000, () => this.beginQuipVoting(0));
      this.broadcastState();
    } else if (this.mode === "fake_fact") {
      this.currentFact = this.fakeFactDeck[this.deckCursor++ % this.fakeFactDeck.length];
      this.bluffs.clear();
      this.bluffVotes.clear();
      this.phase = "prompt_input";
      this.setPhaseTimer(50_000, () => this.beginFakeFactVoting());
      this.broadcastState();
    } else if (this.mode === "sketch_signal") {
      this.sketchAssignments.clear();
      this.sketchSubmissions = [];
      this.sketchIdx = 0;
      for (const pid of this.players.keys()) {
        const p = this.sketchDeck[this.deckCursor++ % this.sketchDeck.length];
        this.sketchAssignments.set(pid, p.prompt);
      }
      this.phase = "prompt_input";
      this.setPhaseTimer(70_000, () => this.beginSketchCaptioning(0));
      this.broadcastState();
    }
  }

  // --- QUIP WARS FLOW ---
  private beginQuipVoting(idx: number) {
    if (idx >= this.quipMatchups.length) {
      this.enterScoreboard();
      return;
    }
    this.matchupIdx = idx;
    const m = this.quipMatchups[idx];
    this.activeVoteOptions = shuffle(
      m.playerIds.map((pid) => ({
        id: pid,
        text: m.answers.get(pid) || "(Too slow to answer!)",
        authorId: pid,
      }))
    );
    this.phase = "voting";
    this.setPhaseTimer(25_000, () => this.revealQuipMatchup());
    this.broadcastState();
  }

  private revealQuipMatchup() {
    this.clearTimer();
    const m = this.quipMatchups[this.matchupIdx];
    if (!m) return;

    const totalVotes = m.votes.size;
    const roundMult = this.round >= 2 ? 2 : 1;
    const entries: PartyRevealEntry[] = [];

    for (const pid of m.playerIds) {
      const author = this.players.get(pid);
      const voters = Array.from(m.votes.entries())
        .filter(([, target]) => target === pid)
        .map(([vid]) => {
          const vp = this.players.get(vid);
          return { name: vp?.name ?? "Player", avatar: vp?.avatar ?? "🦊" };
        });

      const share = totalVotes > 0 ? voters.length / totalVotes : 0;
      const isSweep = totalVotes >= 2 && voters.length === totalVotes;
      const pts = Math.round(500 * share * roundMult) + (isSweep ? 300 * roundMult : 0);
      if (author) author.score += pts;

      entries.push({
        id: pid,
        text: m.answers.get(pid) || "(No answer)",
        authorName: author?.name ?? "Player",
        authorAvatar: author?.avatar,
        voters,
        pointsAwarded: pts,
        isSweep,
      });
    }

    this.lastRevealEntries = entries;
    this.phase = "reveal";
    this.phaseEndsAt = null;
    this.broadcastState();
  }

  // --- FAKE FACT FLOW ---
  private beginFakeFactVoting() {
    if (!this.currentFact) return;
    const opts: Array<{ id: string; text: string; authorId?: string; isTruth?: boolean }> = [
      { id: "TRUTH", text: this.currentFact.truth, isTruth: true },
    ];
    for (const [pid, lie] of this.bluffs.entries()) {
      opts.push({ id: pid, text: lie, authorId: pid });
    }
    this.activeVoteOptions = shuffle(opts);
    this.phase = "voting";
    this.setPhaseTimer(25_000, () => this.revealFakeFact());
    this.broadcastState();
  }

  private revealFakeFact() {
    this.clearTimer();
    if (!this.currentFact) return;

    const entries: PartyRevealEntry[] = [];
    for (const opt of this.activeVoteOptions) {
      const voters = Array.from(this.bluffVotes.entries())
        .filter(([, chosen]) => chosen === opt.id)
        .map(([vid]) => {
          const vp = this.players.get(vid);
          return { name: vp?.name ?? "Player", avatar: vp?.avatar ?? "🦊" };
        });

      if (opt.isTruth) {
        for (const [vid, chosen] of this.bluffVotes.entries()) {
          if (chosen === "TRUTH") {
            const p = this.players.get(vid);
            if (p) p.score += 1000;
          }
        }
        entries.push({
          id: "TRUTH",
          text: opt.text,
          authorName: "THE TRUTH",
          isTruth: true,
          voters,
          pointsAwarded: 1000,
        });
      } else if (opt.authorId) {
        const author = this.players.get(opt.authorId);
        const fooledPts = voters.length * 500;
        if (author) author.score += fooledPts;
        entries.push({
          id: opt.id,
          text: opt.text,
          authorName: author?.name ?? "Player",
          authorAvatar: author?.avatar,
          isTruth: false,
          voters,
          pointsAwarded: fooledPts,
        });
      }
    }

    // Put Truth at top for dramatic clarity
    entries.sort((a, b) => Number(Boolean(b.isTruth)) - Number(Boolean(a.isTruth)));
    this.lastRevealEntries = entries;
    this.lastRevealTruth = this.currentFact.truth;
    this.phase = "reveal";
    this.phaseEndsAt = null;
    this.broadcastState();
  }

  // --- SKETCH SIGNAL FLOW ---
  private beginSketchCaptioning(idx: number) {
    if (idx >= this.sketchSubmissions.length) {
      this.enterPodium();
      return;
    }
    this.sketchIdx = idx;
    this.phase = "caption_input";
    this.setPhaseTimer(40_000, () => this.beginSketchVoting());
    this.broadcastState();
  }

  private beginSketchVoting() {
    const sub = this.sketchSubmissions[this.sketchIdx];
    if (!sub) {
      this.enterPodium();
      return;
    }
    const opts: Array<{ id: string; text: string; authorId?: string; isTruth?: boolean }> = [
      { id: "TRUTH", text: sub.prompt, isTruth: true },
    ];
    for (const [pid, cap] of sub.captions.entries()) {
      opts.push({ id: pid, text: cap, authorId: pid });
    }
    this.activeVoteOptions = shuffle(opts);
    this.phase = "voting";
    this.setPhaseTimer(25_000, () => this.revealSketch());
    this.broadcastState();
  }

  private revealSketch() {
    this.clearTimer();
    const sub = this.sketchSubmissions[this.sketchIdx];
    if (!sub) return;

    const artist = this.players.get(sub.artistId);
    const entries: PartyRevealEntry[] = [];

    for (const opt of this.activeVoteOptions) {
      const voters = Array.from(sub.votes.entries())
        .filter(([, chosen]) => chosen === opt.id)
        .map(([vid]) => {
          const vp = this.players.get(vid);
          return { name: vp?.name ?? "Player", avatar: vp?.avatar ?? "🦊" };
        });

      if (opt.isTruth) {
        for (const [vid, chosen] of sub.votes.entries()) {
          if (chosen === "TRUTH") {
            const p = this.players.get(vid);
            if (p) p.score += 1000;
            if (artist) artist.score += 1000;
          }
        }
        entries.push({
          id: "TRUTH",
          text: opt.text,
          authorName: `Real Prompt (${artist?.name ?? "Artist"})`,
          authorAvatar: artist?.avatar,
          isTruth: true,
          voters,
          pointsAwarded: 1000,
        });
      } else if (opt.authorId) {
        const author = this.players.get(opt.authorId);
        const pts = voters.length * 500;
        if (author) author.score += pts;
        entries.push({
          id: opt.id,
          text: opt.text,
          authorName: author?.name ?? "Player",
          authorAvatar: author?.avatar,
          isTruth: false,
          voters,
          pointsAwarded: pts,
        });
      }
    }

    entries.sort((a, b) => Number(Boolean(b.isTruth)) - Number(Boolean(a.isTruth)));
    this.lastRevealEntries = entries;
    this.lastRevealTruth = sub.prompt;
    this.phase = "reveal";
    this.phaseEndsAt = null;
    this.broadcastState();
  }

  private enterScoreboard() {
    this.clearTimer();
    this.phase = "scoreboard";
    this.phaseEndsAt = null;
    this.broadcastState();
  }

  private enterPodium() {
    this.clearTimer();
    this.phase = "podium";
    this.phaseEndsAt = null;
    this.broadcastState();
  }

  private advanceFromTimedPhase() {
    if (this.phase === "prompt_input") {
      if (this.mode === "quip_wars") this.beginQuipVoting(0);
      else if (this.mode === "fake_fact") this.beginFakeFactVoting();
      else if (this.mode === "sketch_signal") this.beginSketchCaptioning(0);
    } else if (this.phase === "caption_input") {
      this.beginSketchVoting();
    } else if (this.phase === "voting") {
      if (this.mode === "quip_wars") this.revealQuipMatchup();
      else if (this.mode === "fake_fact") this.revealFakeFact();
      else if (this.mode === "sketch_signal") this.revealSketch();
    }
  }

  private advanceFromHostClick() {
    if (this.phase === "reveal") {
      if (this.mode === "quip_wars") {
        if (this.matchupIdx + 1 < this.quipMatchups.length) {
          this.beginQuipVoting(this.matchupIdx + 1);
        } else {
          this.enterScoreboard();
        }
      } else if (this.mode === "fake_fact") {
        this.enterScoreboard();
      } else if (this.mode === "sketch_signal") {
        if (this.sketchIdx + 1 < this.sketchSubmissions.length) {
          this.beginSketchCaptioning(this.sketchIdx + 1);
        } else {
          this.enterPodium();
        }
      }
    } else if (this.phase === "scoreboard") {
      if (this.round < this.totalRounds) {
        this.round += 1;
        this.startRound();
      } else {
        this.enterPodium();
      }
    }
  }

  private buildLeaderboard(): PartyLeaderboardEntry[] {
    return Array.from(this.players.values())
      .sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt)
      .map((p, idx) => ({
        playerId: p.id,
        name: p.name,
        avatar: p.avatar,
        score: p.score,
        rank: idx + 1,
      }));
  }

  private buildSnapshot(forPlayerId?: string): PartyStateSnapshot {
    const players: PartyPlayer[] = Array.from(this.players.values()).map(({ token: _t, ...rest }) => rest);

    let submittedPlayerIds: string[] = [];
    let votedPlayerIds: string[] = [];
    let stagePrompt: string | undefined;
    let stageImage: string | undefined;
    let stageArtistName: string | undefined;
    let stageMatchupIndex: number | undefined;
    let stageMatchupTotal: number | undefined;
    let yourPrompts: Array<{ id: string; text: string }> | undefined;
    let canVote = false;
    let isCurrentArtist = false;

    if (this.mode === "quip_wars") {
      submittedPlayerIds = Array.from(this.quipSubmittedPlayers);
      const m = this.quipMatchups[this.matchupIdx];
      if (m && (this.phase === "voting" || this.phase === "reveal")) {
        stagePrompt = m.prompt;
        stageMatchupIndex = this.matchupIdx;
        stageMatchupTotal = this.quipMatchups.length;
        votedPlayerIds = Array.from(m.votes.keys());
        canVote = Boolean(
          forPlayerId && (this.players.size < 3 || !m.playerIds.includes(forPlayerId))
        );
      }
      if (forPlayerId && this.phase === "prompt_input") {
        yourPrompts = this.quipMatchups
          .filter((x) => x.playerIds.includes(forPlayerId))
          .map((x) => ({ id: x.id, text: x.prompt }));
      }
    } else if (this.mode === "fake_fact") {
      submittedPlayerIds = Array.from(this.bluffs.keys());
      votedPlayerIds = Array.from(this.bluffVotes.keys());
      stagePrompt = this.currentFact?.fact;
      canVote = Boolean(forPlayerId && this.phase === "voting");
    } else if (this.mode === "sketch_signal") {
      if (this.phase === "prompt_input") {
        submittedPlayerIds = this.sketchSubmissions.map((s) => s.artistId);
        if (forPlayerId) {
          const p = this.sketchAssignments.get(forPlayerId);
          if (p) yourPrompts = [{ id: "sketch", text: p }];
        }
      } else {
        const sub = this.sketchSubmissions[this.sketchIdx];
        if (sub) {
          stageImage = sub.imageDataUrl;
          stageArtistName = this.players.get(sub.artistId)?.name;
          stageMatchupIndex = this.sketchIdx;
          stageMatchupTotal = this.sketchSubmissions.length;
          submittedPlayerIds = Array.from(sub.captions.keys());
          votedPlayerIds = Array.from(sub.votes.keys());
          isCurrentArtist = Boolean(forPlayerId && sub.artistId === forPlayerId);
          canVote = Boolean(forPlayerId && !isCurrentArtist && this.phase === "voting");
        }
      }
    }

    const voteOptions: PartyVoteOption[] | undefined =
      this.phase === "voting"
        ? this.activeVoteOptions.map((o) => ({
            id: o.id,
            text: o.text,
            isOwn: Boolean(forPlayerId && o.authorId === forPlayerId),
          }))
        : undefined;

    return {
      kind: "party",
      pin: this.pin,
      mode: this.mode,
      title: this.title,
      theme: this.theme,
      phase: this.phase,
      round: this.round,
      totalRounds: this.totalRounds,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      serverTime: Date.now(),
      locked: this.locked,
      players,
      submittedPlayerIds,
      votedPlayerIds,
      leaderboard: this.buildLeaderboard(),
      stagePrompt,
      stageImage,
      stageArtistName,
      stageMatchupIndex,
      stageMatchupTotal,
      voteOptions,
      revealEntries: this.phase === "reveal" ? this.lastRevealEntries : undefined,
      revealTruth: this.phase === "reveal" ? this.lastRevealTruth : undefined,
      yourPlayerId: forPlayerId,
      yourPrompts,
      yourSubmitted: forPlayerId ? submittedPlayerIds.includes(forPlayerId) : undefined,
      yourVoted: forPlayerId ? votedPlayerIds.includes(forPlayerId) : undefined,
      canVote,
      isCurrentArtist,
    };
  }

  private sendTo(ws: WebSocket, msg: PartyServerMessage) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcastState() {
    const hostSnapshot = this.buildSnapshot(undefined);
    for (const s of this.sockets) {
      if (s.role === "player" && s.playerId) {
        this.sendTo(s.ws, { type: "party_state", state: this.buildSnapshot(s.playerId) });
      } else {
        this.sendTo(s.ws, { type: "party_state", state: hostSnapshot });
      }
    }
  }

  dispose() {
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

export class PartyRoomManager {
  private rooms = new Map<string, PartyRoom>();

  constructor() {
    setInterval(() => {
      const cutoff = Date.now() - 4 * 60 * 60 * 1000;
      for (const [pin, room] of this.rooms) {
        if (room.lastActivityAt < cutoff) {
          room.dispose();
          this.rooms.delete(pin);
        }
      }
    }, 15 * 60 * 1000).unref();
  }

  createRoom(
    pin: string,
    mode: PartyMode,
    opts?: {
      totalRounds?: number;
      theme?: string;
      customQuips?: QuipPrompt[];
      customFakeFacts?: FakeFactPrompt[];
      customSketches?: SketchPrompt[];
    }
  ): PartyRoom {
    const existing = this.rooms.get(pin);
    if (existing) existing.dispose();
    const room = new PartyRoom(pin, mode, opts);
    this.rooms.set(pin, room);
    return room;
  }

  getRoom(pin: string): PartyRoom | undefined {
    return this.rooms.get(pin);
  }

  hasActivePin(pin: string): boolean {
    const r = this.rooms.get(pin);
    return Boolean(r && r.phase !== "podium");
  }

  activeRoomCount(): number {
    return this.rooms.size;
  }
}
