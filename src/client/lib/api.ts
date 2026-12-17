import type {
  AdminStatus,
  FactCheckItem,
  Question,
  QuestionType,
  Quiz,
  QuizSummary,
  RoomSettings,
} from "../../shared/types";
import type { PartyMode } from "../../shared/partyTypes";

const CREATOR_TOKEN_KEY = "quizspark_creator_token";

export function getCreatorToken(): string {
  let token = localStorage.getItem(CREATOR_TOKEN_KEY);
  if (!token) {
    token = crypto.randomUUID();
    localStorage.setItem(CREATOR_TOKEN_KEY, token);
  }
  return token;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type") && init?.body) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("X-Creator-Token", getCreatorToken());

  const res = await fetch(path, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function listQuizzes(search?: string, category?: string): Promise<QuizSummary[]> {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  if (category && category !== "All") params.set("category", category);
  const qs = params.toString();
  const data = await apiFetch<{ quizzes: QuizSummary[] }>(`/api/quizzes${qs ? `?${qs}` : ""}`);
  return data.quizzes;
}

export async function getQuiz(id: string): Promise<Quiz> {
  const data = await apiFetch<{ quiz: Quiz }>(`/api/quizzes/${encodeURIComponent(id)}`);
  return data.quiz;
}

export async function saveQuiz(quiz: Quiz): Promise<Quiz> {
  const data = await apiFetch<{ quiz: Quiz; creatorToken?: string }>("/api/quizzes", {
    method: "POST",
    body: JSON.stringify(quiz),
  });
  if (data.creatorToken) {
    localStorage.setItem(CREATOR_TOKEN_KEY, data.creatorToken);
  }
  return data.quiz;
}

export async function deleteQuiz(id: string): Promise<void> {
  await apiFetch(`/api/quizzes/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function generateAIQuiz(input: {
  topic: string;
  difficulty: "easy" | "medium" | "hard";
  count: number;
  questionTypes: QuestionType[];
  authorName?: string;
  turnstileToken?: string;
}): Promise<{ quiz: Quiz; source: string; note?: string }> {
  return apiFetch("/api/ai/generate", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function factCheckQuiz(
  questions: Question[],
  turnstileToken?: string
): Promise<{ results: FactCheckItem[]; source: string }> {
  return apiFetch("/api/ai/fact-check", {
    method: "POST",
    body: JSON.stringify(turnstileToken ? { questions, turnstileToken } : { questions }),
  });
}

export async function getAdminStatus(): Promise<AdminStatus> {
  return apiFetch("/api/admin/me");
}

export async function adminLogin(username: string, password: string): Promise<AdminStatus> {
  return apiFetch("/api/admin/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export async function adminLogout(): Promise<void> {
  await apiFetch("/api/admin/logout", { method: "POST" });
}

export async function adminChangePassword(input: {
  currentPassword: string;
  newPassword: string;
  newUsername?: string;
}): Promise<AdminStatus> {
  return apiFetch("/api/admin/change-password", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export interface UsageStatsResponse {
  activeRooms: number;
  totalQuizzes: number;
  allTime: {
    roomsCreated: number;
    playersJoined: number;
    aiQuizzesGenerated: number;
    factChecksRun: number;
  };
  last24h: { roomsCreated: number; playersJoined: number; uniqueUsers: number };
  last7d: { roomsCreated: number; playersJoined: number; uniqueUsers: number };
  last30d: { uniqueUsers: number; recurringUsers: number };
  modeBreakdown: Array<{ mode: string; count: number }>;
}

export async function getUsageStats(): Promise<UsageStatsResponse> {
  return apiFetch("/api/stats");
}

export async function createRoom(
  quizId: string,
  settings?: Partial<RoomSettings>
): Promise<{ pin: string; hostToken: string; quizTitle: string }> {
  return apiFetch("/api/rooms", {
    method: "POST",
    body: JSON.stringify({ quizId, settings }),
  });
}

export async function createPartyRoom(input: {
  mode: PartyMode;
  totalRounds?: number;
  theme?: string;
  turnstileToken?: string;
}): Promise<{ kind: "party"; mode: PartyMode; pin: string; hostToken: string; title: string; aiSource: string }> {
  return apiFetch("/api/party/rooms", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function checkRoom(
  pin: string
): Promise<{
  exists: boolean;
  kind?: "trivia" | "party";
  mode?: PartyMode;
  phase?: string;
  quizTitle?: string;
  locked?: boolean;
  playerCount?: number;
  teamMode?: boolean;
  teamCount?: 2 | 3 | 4;
  safeNamesOnly?: boolean;
}> {
  return apiFetch(`/api/rooms/${encodeURIComponent(pin)}`);
}

export async function joinRoom(
  pin: string,
  name: string,
  avatar?: string,
  teamId?: string
): Promise<{
  kind?: "trivia" | "party";
  mode?: PartyMode;
  pin: string;
  playerId: string;
  playerToken: string;
  name: string;
  avatar: string;
  teamId?: string;
}> {
  return apiFetch(`/api/rooms/${encodeURIComponent(pin)}/join`, {
    method: "POST",
    body: JSON.stringify({ name, avatar, teamId }),
  });
}

// Client-side image compression for question photos (keeps payloads < 150KB)
export function compressImageFile(file: File, maxDim = 960, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image format"));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas not supported"));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
