export type PartyMode = "quip_wars" | "fake_fact" | "sketch_signal";

export type PartyPhase =
  | "lobby"
  | "prompt_input" // Quip Wars answering, Fake Fact bluffing, Sketch Signal drawing
  | "caption_input" // Sketch Signal fake-title writing for current drawing
  | "voting"
  | "reveal"
  | "scoreboard"
  | "podium";

export interface PartyPlayer {
  id: string;
  name: string;
  avatar: string;
  score: number;
  connected: boolean;
  joinedAt: number;
}

export interface QuipPrompt {
  id: string;
  prompt: string;
}

export interface FakeFactPrompt {
  id: string;
  fact: string; // Contains _____ for the blank
  truth: string;
  category?: string;
}

export interface SketchPrompt {
  id: string;
  prompt: string;
}

export interface PartyVoteOption {
  id: string;
  text: string;
  isOwn?: boolean;
}

export interface PartyRevealEntry {
  id: string;
  text: string;
  authorName: string;
  authorAvatar?: string;
  isTruth?: boolean;
  voters: Array<{ name: string; avatar: string }>;
  pointsAwarded: number;
  isSweep?: boolean;
}

export interface PartyLeaderboardEntry {
  playerId: string;
  name: string;
  avatar: string;
  score: number;
  rank: number;
}

export interface PartyStateSnapshot {
  kind: "party";
  pin: string;
  mode: PartyMode;
  title: string;
  theme?: string;
  phase: PartyPhase;
  round: number;
  totalRounds: number;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  serverTime: number;
  locked: boolean;
  players: PartyPlayer[];
  submittedPlayerIds: string[];
  votedPlayerIds: string[];
  leaderboard: PartyLeaderboardEntry[];

  // Active stage data for Host & Players
  stagePrompt?: string;
  stageImage?: string; // Sketch Signal drawing data URL
  stageArtistName?: string;
  stageMatchupIndex?: number;
  stageMatchupTotal?: number;
  voteOptions?: PartyVoteOption[];
  revealEntries?: PartyRevealEntry[];
  revealTruth?: string;

  // Player-specific private fields
  yourPlayerId?: string;
  yourPrompts?: Array<{ id: string; text: string }>; // For Quip Wars (1-2 prompts) or Sketch Signal (1 prompt)
  yourSubmitted?: boolean;
  yourVoted?: boolean;
  canVote?: boolean;
  isCurrentArtist?: boolean;
}

export type PartyClientMessage =
  | { type: "host_start" }
  | { type: "host_next" }
  | { type: "host_skip_timer" }
  | { type: "host_toggle_lock"; locked: boolean }
  | { type: "host_kick_player"; playerId: string }
  | { type: "player_submit_quips"; answers: Array<{ promptId: string; text: string }> }
  | { type: "player_submit_bluff"; text: string }
  | { type: "player_submit_drawing"; imageDataUrl: string }
  | { type: "player_submit_caption"; text: string }
  | { type: "player_vote"; optionId: string }
  | { type: "player_reaction"; emoji: string }
  | { type: "ping" };

export type PartyServerMessage =
  | { type: "party_state"; state: PartyStateSnapshot }
  | { type: "reaction"; id: string; emoji: string; playerName: string }
  | { type: "error"; message: string }
  | { type: "kicked"; reason: string }
  | { type: "pong"; serverTime: number };
