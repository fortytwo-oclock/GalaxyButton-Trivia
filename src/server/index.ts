import http, { type IncomingMessage, type ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { WebSocketServer } from "ws";
import { QuizDatabase } from "./db.js";
import { RoomManager } from "./rooms.js";
import { PartyRoomManager } from "./partyRooms.js";
import {
  factCheckQuizWithAI,
  generatePartyDeckWithAI,
  generateQuizWithAI,
  type GenerateQuizInput,
} from "./ai.js";
import { getClientIp, RateLimiter, verifyTurnstileToken } from "./rateLimit.js";
import type { Question, Quiz, RoomSettings } from "../shared/types.js";
import type { PartyMode } from "../shared/partyTypes.js";
import { quizShapeError } from "../shared/validateQuiz.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const DB_PATH = process.env.DB_PATH || path.resolve(process.cwd(), "data", "galaxybutton.db");
const CLIENT_DIR = process.env.CLIENT_DIR || path.resolve(process.cwd(), "dist", "client");
const ADMIN_ONLY_DELETE = process.env.ADMIN_ONLY_DELETE !== "false";
const ADMIN_COOKIE = "gb_admin_session";

function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const map: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return map;
}

function buildCookieHeader(token: string, req: IncomingMessage, maxAgeSec: number): string {
  const isHttps =
    req.headers["x-forwarded-proto"] === "https" ||
    Boolean((req.socket as { encrypted?: boolean }).encrypted);
  const parts = [
    `${ADMIN_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

const db = new QuizDatabase(DB_PATH);
const rooms = new RoomManager();
const partyRooms = new PartyRoomManager();
const limiter = new RateLimiter();

function allocatePartyPin(): string {
  for (let i = 0; i < 30; i++) {
    const pin = String(crypto.randomInt(100000, 1000000));
    if (!rooms.getRoom(pin) && !partyRooms.hasActivePin(pin)) return pin;
  }
  throw new Error("Could not allocate a unique PIN.");
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const OG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#2d1266"/>
      <stop offset="55%" stop-color="#1b0b3b"/>
      <stop offset="100%" stop-color="#0d0521"/>
    </linearGradient>
    <radialGradient id="planet" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#ffd43b"/>
      <stop offset="55%" stop-color="#ff6b6b"/>
      <stop offset="100%" stop-color="#6741d9"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <circle cx="960" cy="315" r="185" fill="rgba(59,201,219,0.12)"/>
  <ellipse cx="960" cy="325" rx="220" ry="74" fill="none" stroke="#3bc9db" stroke-width="12" transform="rotate(-18 960 325)"/>
  <circle cx="960" cy="315" r="115" fill="url(#planet)"/>
  <circle cx="922" cy="276" r="28" fill="#ffffff" opacity="0.55"/>
  <text x="86" y="180" fill="#ffd43b" font-family="system-ui,Segoe UI,sans-serif" font-size="28" font-weight="800" letter-spacing="3">GALAXYBUTTON.COM</text>
  <text x="86" y="290" fill="#ffffff" font-family="system-ui,Segoe UI,sans-serif" font-size="84" font-weight="900">Galaxy Button</text>
  <text x="86" y="370" fill="#d8ccf2" font-family="system-ui,Segoe UI,sans-serif" font-size="36" font-weight="600">Ask anything in the galaxy.</text>
  <text x="86" y="422" fill="#ffd43b" font-family="system-ui,Segoe UI,sans-serif" font-size="36" font-weight="800">Share the button press.</text>
  <rect x="86" y="480" width="132" height="58" rx="14" fill="#e21b3c"/>
  <rect x="234" y="480" width="132" height="58" rx="14" fill="#1368ce"/>
  <rect x="382" y="480" width="132" height="58" rx="14" fill="#d89e00"/>
  <rect x="530" y="480" width="132" height="58" rx="14" fill="#26890c"/>
</svg>`;

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody<T>(req: IncomingMessage, maxBytes = 2_000_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request payload too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf-8");
        resolve((text ? JSON.parse(text) : {}) as T);
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(reqPath: string, res: ServerResponse): void {
  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.join(CLIENT_DIR, safePath === "/" ? "index.html" : safePath);

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(CLIENT_DIR, "index.html");
  }
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Frontend not built yet. Run `npm run build`.");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const isAsset = reqPath.startsWith("/assets/");
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
  });
  fs.createReadStream(filePath).pipe(res);
}

/** Uses a fixed base: the client's Host header is untrusted and can make URL parsing throw. */
function parseRequestUrl(req: IncomingMessage): URL | null {
  try {
    return new URL(req.url || "/", "http://localhost");
  } catch {
    return null;
  }
}

const server = http.createServer(async (req, res) => {
  const url = parseRequestUrl(req);
  if (!url) {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Bad request");
    return;
  }
  const { pathname } = url;
  const method = req.method || "GET";
  const clientIp = getClientIp(req);

  if (pathname === "/og-image.svg") {
    res.writeHead(200, {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "public, max-age=86400",
    });
    res.end(OG_SVG);
    return;
  }

  if (!pathname.startsWith("/api/")) {
    serveStatic(pathname, res);
    return;
  }

  try {
    if (pathname === "/api/health" && method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        service: "galaxy-button",
        runtime: "node-vps",
        activeRooms: rooms.activeRoomCount() + partyRooms.activeRoomCount(),
        aiConfigured: Boolean(
          process.env.GEMINI_API_KEY || process.env.OLLAMA_BASE_URL || process.env.OPENAI_API_KEY
        ),
        aiProvider: process.env.GEMINI_API_KEY
          ? `gemini (${process.env.GEMINI_MODEL || "gemini-4-hydrogen"})`
          : process.env.OLLAMA_BASE_URL
            ? "ollama"
            : "none",
        castAppId: process.env.CAST_APP_ID?.trim() || null,
      });
    }

    const cookies = parseCookies(req);
    const adminSession = db.getAdminSession(cookies[ADMIN_COOKIE]);
    const isVerifiedAdmin = Boolean(adminSession && !adminSession.mustChangePassword);

    // Admin auth endpoints
    if (pathname === "/api/admin/me" && method === "GET") {
      return sendJson(res, 200, {
        authenticated: Boolean(adminSession),
        username: adminSession?.username,
        mustChangePassword: adminSession?.mustChangePassword,
        adminOnlyDelete: ADMIN_ONLY_DELETE,
      });
    }

    if (pathname === "/api/admin/login" && method === "POST") {
      const rl = limiter.check(`admin_login:${clientIp}`, 15, 15 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(res, 429, { error: "Too many login attempts. Try again in a few minutes." });
      }
      const body = await readJsonBody<{ username?: string; password?: string }>(req);
      const auth = db.authenticateAdmin(body.username ?? "", body.password ?? "");
      if (!auth) {
        return sendJson(res, 401, { error: "Invalid admin username or password." });
      }
      res.setHeader("Set-Cookie", buildCookieHeader(auth.token, req, 7 * 24 * 60 * 60));
      return sendJson(res, 200, {
        authenticated: true,
        username: auth.username,
        mustChangePassword: auth.mustChangePassword,
        adminOnlyDelete: ADMIN_ONLY_DELETE,
      });
    }

    if (pathname === "/api/admin/logout" && method === "POST") {
      db.revokeAdminSession(cookies[ADMIN_COOKIE]);
      res.setHeader("Set-Cookie", buildCookieHeader("", req, 0));
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === "/api/admin/change-password" && method === "POST") {
      if (!adminSession) {
        return sendJson(res, 401, { error: "Admin login required." });
      }
      const body = await readJsonBody<{
        currentPassword?: string;
        newPassword?: string;
        newUsername?: string;
      }>(req);
      const updated = db.updateAdminCredentials(
        body.currentPassword ?? "",
        body.newPassword ?? "",
        body.newUsername
      );
      return sendJson(res, 200, {
        authenticated: true,
        username: updated.username,
        mustChangePassword: false,
        adminOnlyDelete: ADMIN_ONLY_DELETE,
      });
    }

    if (pathname === "/api/stats" && method === "GET") {
      return sendJson(res, 200, {
        activeRooms: rooms.activeRoomCount() + partyRooms.activeRoomCount(),
        ...db.getUsageStats(),
      });
    }

    if (pathname === "/api/quizzes" && method === "GET") {
      const search = url.searchParams.get("search") ?? undefined;
      const category = url.searchParams.get("category") ?? undefined;
      const creatorToken = String(req.headers["x-creator-token"] || "");
      const quizzes = db.listQuizzes({
        search,
        category,
        creatorToken,
        isAdmin: isVerifiedAdmin,
        adminOnlyDelete: ADMIN_ONLY_DELETE,
      });
      return sendJson(res, 200, { quizzes });
    }

    if (pathname === "/api/quizzes" && method === "POST") {
      const rl = limiter.check(`quiz:${clientIp}`, 30, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(res, 429, { error: `Rate limit reached. Try again in ${rl.retryAfterSec}s.` });
      }
      const creatorToken = String(req.headers["x-creator-token"] || "") || crypto.randomUUID();
      const body = await readJsonBody<Quiz>(req);
      if (!body.title?.trim() || !Array.isArray(body.questions) || body.questions.length === 0) {
        return sendJson(res, 400, { error: "Quiz must have a title and at least one question." });
      }
      const saved = db.saveQuiz(body, creatorToken);
      return sendJson(res, 201, { quiz: saved, creatorToken });
    }

    const quizMatch = pathname.match(/^\/api\/quizzes\/([^/]+)$/);
    if (quizMatch) {
      const quizId = decodeURIComponent(quizMatch[1]);
      if (method === "GET") {
        const quiz = db.getQuiz(quizId);
        if (!quiz) return sendJson(res, 404, { error: "Quiz not found" });
        return sendJson(res, 200, { quiz });
      }
      if (method === "PUT") {
        const creatorToken = String(req.headers["x-creator-token"] || "");
        const body = await readJsonBody<Quiz>(req);
        const saved = db.saveQuiz({ ...body, id: quizId }, creatorToken);
        return sendJson(res, 200, { quiz: saved });
      }
      if (method === "DELETE") {
        const creatorToken = String(req.headers["x-creator-token"] || "");
        try {
          const deleted = db.deleteQuiz(quizId, creatorToken, isVerifiedAdmin, ADMIN_ONLY_DELETE);
          if (!deleted) return sendJson(res, 404, { error: "Quiz not found" });
          return sendJson(res, 200, { deleted: true });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Forbidden";
          return sendJson(res, 403, { error: msg });
        }
      }
    }

    if (pathname === "/api/ai/generate" && method === "POST") {
      const rl = limiter.check(`ai:${clientIp}`, 12, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(res, 429, {
          error: `AI generator limit reached (12/hour). Try again in ${Math.ceil(rl.retryAfterSec / 60)} min.`,
        });
      }
      const body = await readJsonBody<GenerateQuizInput & { turnstileToken?: string }>(req);
      const turnstileOk = await verifyTurnstileToken(body.turnstileToken, clientIp);
      if (!turnstileOk) {
        return sendJson(res, 403, { error: "Bot check failed. Please retry." });
      }
      if (!body.topic?.trim()) {
        return sendJson(res, 400, { error: "Please enter a topic for the AI quiz generator." });
      }
      const result = await generateQuizWithAI(body);
      db.recordEvent("ai_generate", result.source, clientIp);
      return sendJson(res, 200, result);
    }

    if (pathname === "/api/ai/fact-check" && method === "POST") {
      const rl = limiter.check(`factcheck:${clientIp}`, 20, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(res, 429, { error: "Fact-check limit reached. Please wait a bit." });
      }
      const body = await readJsonBody<{ questions?: Question[] }>(req);
      if (!Array.isArray(body.questions) || body.questions.length === 0) {
        return sendJson(res, 400, { error: "No questions provided to fact-check." });
      }
      const report = await factCheckQuizWithAI(body.questions);
      db.recordEvent("fact_check", report.source, clientIp);
      return sendJson(res, 200, report);
    }

    if (pathname === "/api/rooms" && method === "POST") {
      const rl = limiter.check(`room:${clientIp}`, 30, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(res, 429, { error: "Too many rooms created. Please wait a bit." });
      }
      const body = await readJsonBody<{ quizId?: string; quiz?: Quiz; settings?: Partial<RoomSettings> }>(req);
      let quiz: Quiz | null = body.quiz ?? null;
      if (!quiz && body.quizId) {
        quiz = db.getQuiz(body.quizId);
      }
      if (!quiz || !quiz.questions?.length) {
        return sendJson(res, 404, { error: "Quiz not found or has no questions." });
      }
      // A quiz sent in the request body has never been through saveQuiz
      const shapeError = body.quiz ? quizShapeError(body.quiz) : null;
      if (shapeError) return sendJson(res, 400, { error: shapeError });
      const room = rooms.createRoom(quiz, body.settings);
      if (body.quizId) db.incrementPlayCount(body.quizId);
      db.recordEvent("room_created", "trivia", clientIp);
      return sendJson(res, 201, {
        pin: room.pin,
        hostToken: room.hostToken,
        quizTitle: quiz.title,
      });
    }

    if (pathname === "/api/party/rooms" && method === "POST") {
      const rl = limiter.check(`room:${clientIp}`, 30, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(res, 429, { error: "Too many rooms created. Please wait a bit." });
      }
      const body = await readJsonBody<{
        mode?: PartyMode;
        totalRounds?: number;
        theme?: string;
      }>(req);
      const validModes: PartyMode[] = ["quip_wars", "fake_fact", "sketch_signal"];
      const mode: PartyMode = body.mode && validModes.includes(body.mode) ? body.mode : "quip_wars";

      let customDeck: Awaited<ReturnType<typeof generatePartyDeckWithAI>> | null = null;
      if (body.theme?.trim()) {
        const aiRl = limiter.check(`ai:${clientIp}`, 12, 60 * 60 * 1000);
        if (aiRl.allowed) {
          customDeck = await generatePartyDeckWithAI(mode, body.theme.trim(), 10);
        }
      }

      const pin = allocatePartyPin();
      const room = partyRooms.createRoom(pin, mode, {
        totalRounds: body.totalRounds,
        theme: body.theme,
        customQuips: customDeck?.quips,
        customFakeFacts: customDeck?.fakeFacts,
        customSketches: customDeck?.sketches,
      });
      db.recordEvent("room_created", mode, clientIp);
      return sendJson(res, 201, {
        kind: "party",
        mode: room.mode,
        pin: room.pin,
        hostToken: room.hostToken,
        title: room.title,
        aiSource: customDeck?.source ?? "builtin",
      });
    }

    const roomMetaMatch = pathname.match(/^\/api\/rooms\/(\d{6})$/);
    if (roomMetaMatch && method === "GET") {
      const pin = roomMetaMatch[1];
      const trivia = rooms.getRoom(pin);
      if (trivia) return sendJson(res, 200, { kind: "trivia", ...trivia.getMeta() });
      const party = partyRooms.getRoom(pin);
      if (party) return sendJson(res, 200, party.getMeta());
      return sendJson(res, 404, { error: "Room not found" });
    }

    const roomJoinMatch = pathname.match(/^\/api\/rooms\/(\d{6})\/join$/);
    if (roomJoinMatch && method === "POST") {
      const pin = roomJoinMatch[1];
      const body = await readJsonBody<{ name?: string; avatar?: string; teamId?: string }>(req);
      const trivia = rooms.getRoom(pin);
      if (trivia) {
        const joined = trivia.joinPlayer(body.name ?? "", body.avatar, body.teamId);
        db.recordEvent("player_joined", "trivia", clientIp);
        return sendJson(res, 201, { kind: "trivia", pin: trivia.pin, ...joined });
      }
      const party = partyRooms.getRoom(pin);
      if (party) {
        const joined = party.joinPlayer(body.name ?? "", body.avatar);
        db.recordEvent("player_joined", party.mode, clientIp);
        return sendJson(res, 201, { pin: party.pin, ...joined });
      }
      return sendJson(res, 404, { error: "Game room not found. Check your PIN." });
    }

    return sendJson(res, 404, { error: "Endpoint not found" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected server error";
    return sendJson(res, 400, { error: message });
  }
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = parseRequestUrl(req);
  const wsMatch = url?.pathname.match(/^\/api\/rooms\/(\d{6})\/ws$/);
  if (!url || !wsMatch) {
    socket.destroy();
    return;
  }
  const pin = wsMatch[1];
  const triviaRoom = rooms.getRoom(pin);
  const partyRoom = partyRooms.getRoom(pin);
  const room = triviaRoom ?? partyRoom;
  if (!room) {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }

  const role = url.searchParams.get("role");
  const token = url.searchParams.get("token") || "";
  const playerId = url.searchParams.get("playerId") || undefined;
  if (role !== "host" && role !== "player" && role !== "screen") {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    // Without a listener, a protocol error (bad or oversized frame) is thrown and kills the process
    ws.on("error", () => ws.terminate());
    const ok = room.attachSocket(ws, role, token, playerId);
    if (!ok) {
      ws.close(4003, "Invalid credentials");
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Galaxy Button listening on http://${HOST}:${PORT}`);
});
