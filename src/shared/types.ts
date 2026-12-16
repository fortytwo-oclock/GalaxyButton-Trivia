export type QuestionType = "quiz" | "true_false" | "multi_select" | "type_answer" | "poll";

export interface QuestionOption {
  id: string;
  text: string;
  isCorrect: boolean;
}

export interface Question {
  id: string;
  type: QuestionType;
  prompt: string;
  imageUrl?: string;
  timeLimitSec: number;
  pointsMultiplier: 0 | 1 | 2;
  options: QuestionOption[];
  acceptedAnswers?: string[];
  explanation?: string;
}

export interface Quiz {
  id: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  coverImage?: string;
  isPublic: boolean;
  authorName: string;
  creatorToken?: string;
  createdAt: number;
  updatedAt: number;
  playCount: number;
  questions: Question[];
}

export type QuizSummary = Omit<Quiz, "questions" | "creatorToken"> & {
  questionCount: number;
  questionTypes: QuestionType[];
  isOwner?: boolean;
  canDelete?: boolean;
};

export interface AdminStatus {
  authenticated: boolean;
  username?: string;
  mustChangePassword?: boolean;
  adminOnlyDelete: boolean;
}

export interface FactCheckItem {
  questionId: string;
  status: "verified" | "flagged" | "skipped";
  issue?: string;
  suggestedFix?: {
    prompt?: string;
    options?: QuestionOption[];
    acceptedAnswers?: string[];
    explanation?: string;
  };
}

export type GamePhase =
  | "lobby"
  | "question_intro"
  | "question_active"
  | "question_results"
  | "leaderboard"
  | "podium";

export interface TeamInfo {
  id: string;
  name: string;
  emoji: string;
  color: string;
}

export const COSMIC_TEAMS: TeamInfo[] = [
  { id: "nova", name: "Team Nova", emoji: "🚀", color: "#e21b3c" },
  { id: "saturn", name: "Team Saturn", emoji: "🪐", color: "#1368ce" },
  { id: "comet", name: "Team Comet", emoji: "☄️", color: "#d89e00" },
  { id: "pulsar", name: "Team Pulsar", emoji: "⭐", color: "#26890c" },
];

export interface Player {
  id: string;
  name: string;
  avatar: string;
  teamId?: string;
  score: number;
  streak: number;
  maxStreak: number;
  correctCount: number;
  totalAnswered: number;
  connected: boolean;
  lastRank: number;
  joinedAt: number;
}

export interface PublicQuestion {
  id: string;
  index: number;
  total: number;
  type: QuestionType;
  prompt: string;
  imageUrl?: string;
  timeLimitSec: number;
  pointsMultiplier: 0 | 1 | 2;
  options: Array<{ id: string; text: string }>;
}

export interface QuestionResultSummary {
  questionId: string;
  type: QuestionType;
  correctOptionIds: string[];
  acceptedAnswers: string[];
  distribution: Record<string, number>;
  textAnswerCounts: Array<{ text: string; count: number; isCorrect: boolean }>;
  totalAnswered: number;
  correctCount: number;
  explanation?: string;
}

export interface PlayerFeedback {
  questionId: string;
  answered: boolean;
  isCorrect: boolean;
  isPoll: boolean;
  basePoints: number;
  streakBonus: number;
  totalEarned: number;
  newScore: number;
  streak: number;
  rank: number;
  totalPlayers: number;
}

export interface LeaderboardEntry {
  playerId: string;
  name: string;
  avatar: string;
  teamId?: string;
  score: number;
  streak: number;
  rank: number;
  rankDelta: number;
  correctCount: number;
}

export interface TeamLeaderboardEntry {
  teamId: string;
  name: string;
  emoji: string;
  color: string;
  score: number;
  memberCount: number;
  rank: number;
}

export interface RoomSettings {
  locked: boolean;
  randomizeOrder: boolean;
  randomizeAnswers: boolean;
  showLeaderboard: boolean;
  autoAdvanceOnAllAnswered: boolean;
  teamMode: boolean;
  teamCount: 2 | 3 | 4;
  bigScreenOnly: boolean;
  safeNamesOnly: boolean;
}

export interface GameStateSnapshot {
  pin: string;
  quizTitle: string;
  quizId: string;
  phase: GamePhase;
  questionIndex: number;
  totalQuestions: number;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  serverTime: number;
  settings: RoomSettings;
  players: Player[];
  answeredPlayerIds: string[];
  currentQuestion: PublicQuestion | null;
  lastResult: QuestionResultSummary | null;
  leaderboard: LeaderboardEntry[];
  teamLeaderboard: TeamLeaderboardEntry[];
  yourPlayerId?: string;
  yourFeedback?: PlayerFeedback | null;
  hasAnswered?: boolean;
}

export type ClientMessage =
  | { type: "host_start_game" }
  | { type: "host_next" }
  | { type: "host_skip_timer" }
  | { type: "host_kick_player"; playerId: string }
  | { type: "host_toggle_lock"; locked: boolean }
  | { type: "host_end_game" }
  | { type: "player_answer"; optionIds?: string[]; text?: string }
  | { type: "player_reaction"; emoji: string }
  | { type: "ping" };

export type ServerMessage =
  | { type: "state"; state: GameStateSnapshot }
  | { type: "reaction"; id: string; emoji: string; playerName: string }
  | { type: "error"; message: string }
  | { type: "kicked"; reason: string }
  | { type: "pong"; serverTime: number };
