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
import {
  getClientIp,
  getTurnstileSiteKey,
  isTrustedProxy,
  RateLimiter,
  verifyTurnstileToken,
} from "./rateLimit.js";
import { DEFAULT_GEMINI_MODEL, generateOpaqueToken, HttpError } from "./security.js";
import type { Question, Quiz, RoomSettings } from "../shared/types.js";
import type { PartyMode } from "../shared/partyTypes.js";
import { questionError, quizShapeError } from "../shared/validateQuiz.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const DB_PATH = process.env.DB_PATH || path.resolve(process.cwd(), "data", "galaxybutton.db");
const CLIENT_DIR = process.env.CLIENT_DIR || path.resolve(process.cwd(), "dist", "client");
const ADMIN_ONLY_DELETE = process.env.ADMIN_ONLY_DELETE !== "false";
const AI_DAILY_LIMIT = Math.max(0, Number(process.env.AI_DAILY_LIMIT || 200));
const WS_MAX_PER_IP = Math.max(1, Number(process.env.WS_MAX_PER_IP || 50));
const WS_MAX_PAYLOAD = 512 * 1024; // 512 KB (above 350k-char sketch cap)
const MIN_CREATOR_TOKEN_LEN = 24;
const ADMIN_COOKIE = "gb_admin_session";
const DAY_MS = 24 * 60 * 60 * 1000;

function isHttpsRequest(req: IncomingMessage): boolean {
  if ((req.socket as { encrypted?: boolean }).encrypted) return true;
  const peer = req.socket.remoteAddress || "";
  if (isTrustedProxy(peer)) {
    const proto = req.headers["x-forwarded-proto"];
    if (typeof proto === "string" && proto.split(",")[0]?.trim().toLowerCase() === "https") {
      return true;
    }
  }
  return false;
}

function securityHeaders(
  req: IncomingMessage,
  opts?: { isHtml?: boolean; isCastReceiver?: boolean }
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
  if (!opts?.isCastReceiver) {
    headers["X-Frame-Options"] = "DENY";
  }
  if (isHttpsRequest(req)) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  if (opts?.isHtml) {
    const directives = [
      "default-src 'self'",
      "script-src 'self' https://www.gstatic.com https://challenges.cloudflare.com",
      "frame-src https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https: blob:",
      "connect-src 'self' ws: wss:",
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ];
    if (!opts.isCastReceiver) {
      directives.push("frame-ancestors 'none'");
    }
    headers["Content-Security-Policy"] = directives.join("; ");
  }
  return headers;
}

function isSameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const peer = req.socket.remoteAddress || "";
  const forwardedHost = isTrustedProxy(peer) ? req.headers["x-forwarded-host"] : undefined;
  const rawHost =
    (typeof forwardedHost === "string" ? forwardedHost.split(",")[0] : undefined) ||
    req.headers.host ||
    "";
  const expectedHost = rawHost.trim().toLowerCase();
  return Boolean(expectedHost) && originHost === expectedHost;
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const map: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const decoded = safeDecodeURIComponent(part.slice(idx + 1).trim());
      if (key && decoded !== null) {
        map[key] = decoded;
      }
    }
  }
  return map;
}

function buildCookieHeader(token: string, req: IncomingMessage, maxAgeSec: number): string {
  const parts = [
    `${ADMIN_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) parts.push("Secure");
  return parts.join("; ");
}

function randomJitterMs(min = 15, max = 45): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, crypto.randomInt(min, max + 1)));
}

const db = new QuizDatabase(DB_PATH);
const rooms = new RoomManager();
const partyRooms = new PartyRoomManager();
const limiter = new RateLimiter();
const wsConnectionsByIp = new Map<string, number>();

function checkAiDailyBudget(): boolean {
  if (AI_DAILY_LIMIT <= 0) return false;
  return limiter.check("ai_global_daily", AI_DAILY_LIMIT, DAY_MS).allowed;
}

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
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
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

const SITE_ORIGIN = "https://galaxybutton.com";
const ROUTE_SEO: Record<string, { title: string; description: string; noindex?: boolean }> = {
  "/join": {
    title: "Join a Game — Galaxy Button",
    description: "Enter a 6-digit Game PIN to join a live Galaxy Button trivia or party game room on your phone. No account required.",
  },
  "/editor": {
    title: "Quiz Editor — Galaxy Button",
    description: "Create and edit custom live multiplayer trivia quizzes visually, with JSON and CSV import/export.",
  },
  "/ai": {
    title: "AI Quiz Studio — Galaxy Button",
    description: "Generate live trivia quizzes on any topic and fact-check existing questions with AI in Galaxy Button.",
  },
  "/tv": {
    title: "TV Big Screen Display — Galaxy Button",
    description: "Open a dedicated big-screen display for an active Galaxy Button trivia or party game room.",
  },
  "/admin": {
    title: "Admin — Galaxy Button",
    description: "Galaxy Button administration console.",
    noindex: true,
  },
  "/cast-receiver": {
    title: "Cast Receiver — Galaxy Button",
    description: "Google Cast receiver for Galaxy Button.",
    noindex: true,
  },
};

function applyRouteSeo(html: string, reqPath: string): string {
  const clean = reqPath.replace(/\/+$/, "") || "/";
  const meta = ROUTE_SEO[clean];
  if (!meta) return html;
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const url = `${SITE_ORIGIN}${clean}`;
  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(meta.title)}</title>`)
    .replace(/<meta\s+name="description"[\s\S]*?\/>/i, `<meta name="description" content="${esc(meta.description)}" />`)
    .replace(/<link\s+rel="canonical"[\s\S]*?\/>/i, `<link rel="canonical" href="${esc(url)}" />`)
    .replace(/<meta\s+property="og:url"[\s\S]*?\/>/i, `<meta property="og:url" content="${esc(url)}" />`)
    .replace(/<meta\s+property="og:title"[\s\S]*?\/>/i, `<meta property="og:title" content="${esc(meta.title)}" />`)
    .replace(/<meta\s+property="og:description"[\s\S]*?\/>/i, `<meta property="og:description" content="${esc(meta.description)}" />`)
    .replace(/<meta\s+name="twitter:title"[\s\S]*?\/>/i, `<meta name="twitter:title" content="${esc(meta.title)}" />`)
    .replace(/<meta\s+name="twitter:description"[\s\S]*?\/>/i, `<meta name="twitter:description" content="${esc(meta.description)}" />`);
  if (meta.noindex) {
    out = out.replace("</head>", `    <meta name="robots" content="noindex, nofollow" />\n  </head>`);
  }
  return out;
}

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...securityHeaders(req),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody<T>(req: IncomingMessage, maxBytes = 64_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new HttpError(413, "Request payload too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString("utf-8");
        resolve((text ? JSON.parse(text) : {}) as T);
      } catch {
        reject(new HttpError(400, "Invalid JSON body."));
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function serveStatic(reqPath: string, req: IncomingMessage, res: ServerResponse): void {
  const decoded = safeDecodeURIComponent(reqPath);
  if (decoded === null || decoded.includes("\0")) {
    res.writeHead(400, { ...securityHeaders(req), "Content-Type": "text/plain" });
    res.end("Bad request");
    return;
  }

  const rootDir = path.resolve(CLIENT_DIR);
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  let filePath = path.resolve(rootDir, relative);

  if (filePath !== rootDir && !filePath.startsWith(rootDir + path.sep)) {
    res.writeHead(403, { ...securityHeaders(req), "Content-Type": "text/plain" });
    res.end("Forbidden");
    return;
  }

  let isDir = false;
  let exists = false;
  try {
    const stat = fs.statSync(filePath);
    exists = true;
    isDir = stat.isDirectory();
  } catch {
    exists = false;
  }

  if (!exists || isDir) {
    filePath = path.join(rootDir, "index.html");
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { ...securityHeaders(req), "Content-Type": "text/plain" });
      res.end("Frontend not built yet. Run `npm run build`.");
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const isAsset = decoded.startsWith("/assets/");
  const isHtml = ext === ".html";
  const isCastReceiver = decoded === "/cast-receiver" || decoded.startsWith("/cast-receiver/");

  if (isHtml) {
    fs.readFile(filePath, "utf-8", (err, raw) => {
      if (err) {
        if (!res.headersSent) {
          res.writeHead(404, { ...securityHeaders(req), "Content-Type": "text/plain" });
          res.end("Not found");
        }
        return;
      }
      const body = applyRouteSeo(raw, decoded);
      res.writeHead(200, {
        ...securityHeaders(req, { isHtml: true, isCastReceiver }),
        "Content-Type": MIME_TYPES[".html"],
        "Cache-Control": "no-cache",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    });
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(404, { ...securityHeaders(req), "Content-Type": "text/plain" });
      res.end("Not found");
    } else {
      res.end();
    }
  });
  stream.on("open", () => {
    res.writeHead(200, {
      ...securityHeaders(req, { isHtml, isCastReceiver }),
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
    });
    stream.pipe(res);
  });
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
    res.writeHead(400, { ...securityHeaders(req), "Content-Type": "text/plain" });
    res.end("Bad request");
    return;
  }
  const { pathname } = url;
  const method = req.method || "GET";
  const clientIp = getClientIp(req);

  if (pathname === "/og-image.svg") {
    res.writeHead(200, {
      ...securityHeaders(req),
      "Content-Type": "image/svg+xml",
      "Cache-Control": "public, max-age=86400",
    });
    res.end(OG_SVG);
    return;
  }

  if (pathname === "/llms.txt" || pathname === "/llms-api.txt") {
    const filePath = path.join(path.resolve(CLIENT_DIR), pathname.slice(1));
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { ...securityHeaders(req), "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      ...securityHeaders(req),
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    });
    if (method === "HEAD") {
      res.end();
    } else {
      fs.createReadStream(filePath).pipe(res);
    }
    return;
  }

  if (pathname === "/robots.txt" || pathname === "/sitemap.xml") {
    const filePath = path.join(path.resolve(CLIENT_DIR), pathname.slice(1));
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { ...securityHeaders(req), "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const contentType =
      pathname === "/sitemap.xml" ? "application/xml; charset=utf-8" : "text/plain; charset=utf-8";
    res.writeHead(200, {
      ...securityHeaders(req),
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=3600",
    });
    if (method === "HEAD") {
      res.end();
    } else {
      fs.createReadStream(filePath).pipe(res);
    }
    return;
  }

  if (!pathname.startsWith("/api/")) {
    serveStatic(pathname, req, res);
    return;
  }

  try {
    if (pathname === "/api/health" && method === "GET") {
      return sendJson(req, res, 200, {
        ok: true,
        service: "galaxy-button",
        runtime: "node",
        activeRooms: rooms.activeRoomCount() + partyRooms.activeRoomCount(),
        aiConfigured: Boolean(
          process.env.GEMINI_API_KEY || process.env.OLLAMA_BASE_URL || process.env.OPENAI_API_KEY
        ),
        aiProvider: process.env.GEMINI_API_KEY
          ? `gemini (${process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL})`
          : process.env.OLLAMA_BASE_URL
            ? "ollama"
            : process.env.OPENAI_API_KEY
              ? "openai"
              : "none",
        castAppId: process.env.CAST_APP_ID?.trim() || null,
        turnstileSiteKey: getTurnstileSiteKey(),
      });
    }

    const cookies = parseCookies(req);
    const adminSession = db.getAdminSession(cookies[ADMIN_COOKIE]);
    const isVerifiedAdmin = Boolean(adminSession && !adminSession.mustChangePassword);

    // Admin auth endpoints
    if (pathname === "/api/admin/me" && method === "GET") {
      return sendJson(req, res, 200, {
        authenticated: Boolean(adminSession),
        username: adminSession?.username,
        mustChangePassword: adminSession?.mustChangePassword,
        adminOnlyDelete: ADMIN_ONLY_DELETE,
      });
    }

    if (pathname === "/api/admin/login" && method === "POST") {
      if (!isSameOrigin(req)) {
        return sendJson(req, res, 403, { error: "Cross-origin request rejected." });
      }
      const rl = limiter.check(`admin_login:${clientIp}`, 15, 15 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: "Too many login attempts. Try again in a few minutes." });
      }
      const body = await readJsonBody<{ username?: string; password?: string }>(req);
      const username = typeof body.username === "string" ? body.username : "";
      const password = typeof body.password === "string" ? body.password : "";
      const acctRl = limiter.check(`admin_login_acct:${username.trim().toLowerCase()}`, 20, 15 * 60 * 1000);
      if (!acctRl.allowed) {
        return sendJson(req, res, 429, { error: "Too many login attempts. Try again in a few minutes." });
      }
      const auth = await db.authenticateAdmin(username, password);
      if (!auth) {
        return sendJson(req, res, 401, { error: "Invalid admin username or password." });
      }
      res.setHeader("Set-Cookie", buildCookieHeader(auth.token, req, 7 * 24 * 60 * 60));
      return sendJson(req, res, 200, {
        authenticated: true,
        username: auth.username,
        mustChangePassword: auth.mustChangePassword,
        adminOnlyDelete: ADMIN_ONLY_DELETE,
      });
    }

    if (pathname === "/api/admin/logout" && method === "POST") {
      if (!isSameOrigin(req)) {
        return sendJson(req, res, 403, { error: "Cross-origin request rejected." });
      }
      db.revokeAdminSession(cookies[ADMIN_COOKIE]);
      res.setHeader("Set-Cookie", buildCookieHeader("", req, 0));
      return sendJson(req, res, 200, { ok: true });
    }

    if (pathname === "/api/admin/change-password" && method === "POST") {
      if (!isSameOrigin(req)) {
        return sendJson(req, res, 403, { error: "Cross-origin request rejected." });
      }
      if (!adminSession) {
        return sendJson(req, res, 401, { error: "Admin login required." });
      }
      const rl = limiter.check(`admin_chpw:${clientIp}`, 10, 15 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: "Too many password change attempts. Please wait." });
      }
      const body = await readJsonBody<{
        currentPassword?: string;
        newPassword?: string;
        newUsername?: string;
      }>(req);
      const updated = await db.updateAdminCredentials(
        typeof body.currentPassword === "string" ? body.currentPassword : "",
        typeof body.newPassword === "string" ? body.newPassword : "",
        typeof body.newUsername === "string" ? body.newUsername : undefined
      );
      res.setHeader("Set-Cookie", buildCookieHeader(updated.token, req, 7 * 24 * 60 * 60));
      return sendJson(req, res, 200, {
        authenticated: true,
        username: updated.username,
        mustChangePassword: false,
        adminOnlyDelete: ADMIN_ONLY_DELETE,
      });
    }

    if (pathname === "/api/stats" && method === "GET") {
      return sendJson(req, res, 200, {
        activeRooms: rooms.activeRoomCount() + partyRooms.activeRoomCount(),
        ...db.getUsageStats(),
      });
    }

    if (pathname === "/api/quizzes" && method === "GET") {
      const search = url.searchParams.get("search") ?? undefined;
      const category = url.searchParams.get("category") ?? undefined;
      const rawLimit = url.searchParams.get("limit");
      const rawOffset = url.searchParams.get("offset");
      const limit = rawLimit !== null && Number.isFinite(Number(rawLimit)) ? Number(rawLimit) : undefined;
      const offset = rawOffset !== null && Number.isFinite(Number(rawOffset)) ? Number(rawOffset) : undefined;
      const creatorToken = String(req.headers["x-creator-token"] || "");
      const quizzes = db.listQuizzes({
        search,
        category,
        creatorToken,
        isAdmin: isVerifiedAdmin,
        adminOnlyDelete: ADMIN_ONLY_DELETE,
        limit,
        offset,
      });
      return sendJson(req, res, 200, { quizzes });
    }

    if (pathname === "/api/quizzes" && method === "POST") {
      const rl = limiter.check(`quiz:${clientIp}`, 30, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: `Rate limit reached. Try again in ${rl.retryAfterSec}s.` });
      }
      const providedToken = String(req.headers["x-creator-token"] || "").trim();
      const creatorToken =
        providedToken.length >= MIN_CREATOR_TOKEN_LEN ? providedToken : generateOpaqueToken();
      const body = await readJsonBody<Quiz>(req, 2_000_000);
      if (!body.title?.trim() || !Array.isArray(body.questions) || body.questions.length === 0) {
        return sendJson(req, res, 400, { error: "Quiz must have a title and at least one question." });
      }
      const saved = db.saveQuiz(body, creatorToken);
      return sendJson(req, res, 201, { quiz: saved, creatorToken });
    }

    const quizMatch = pathname.match(/^\/api\/quizzes\/([^/]+)$/);
    if (quizMatch) {
      const quizId = safeDecodeURIComponent(quizMatch[1]);
      if (!quizId) return sendJson(req, res, 400, { error: "Invalid quiz ID." });
      const creatorToken = String(req.headers["x-creator-token"] || "");

      if (method === "GET") {
        const quiz = db.getQuiz(quizId, { creatorToken, isAdmin: isVerifiedAdmin });
        if (!quiz) return sendJson(req, res, 404, { error: "Quiz not found" });
        return sendJson(req, res, 200, { quiz });
      }
      if (method === "PUT") {
        const rl = limiter.check(`quiz_put:${clientIp}`, 60, 60 * 60 * 1000);
        if (!rl.allowed) {
          return sendJson(req, res, 429, { error: `Rate limit reached. Try again in ${rl.retryAfterSec}s.` });
        }
        const body = await readJsonBody<Quiz>(req, 2_000_000);
        const saved = db.saveQuiz({ ...body, id: quizId }, creatorToken);
        return sendJson(req, res, 200, { quiz: saved });
      }
      if (method === "DELETE") {
        const rl = limiter.check(`quiz_del:${clientIp}`, 60, 60 * 60 * 1000);
        if (!rl.allowed) {
          return sendJson(req, res, 429, { error: `Rate limit reached. Try again in ${rl.retryAfterSec}s.` });
        }
        const deleted = db.deleteQuiz(quizId, creatorToken, isVerifiedAdmin, ADMIN_ONLY_DELETE);
        if (!deleted) return sendJson(req, res, 404, { error: "Quiz not found" });
        return sendJson(req, res, 200, { deleted: true });
      }
    }

    if (pathname === "/api/ai/generate" && method === "POST") {
      const rl = limiter.check(`ai:${clientIp}`, 12, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, {
          error: `AI generator limit reached (12/hour). Try again in ${Math.ceil(rl.retryAfterSec / 60)} min.`,
        });
      }
      const body = await readJsonBody<GenerateQuizInput & { turnstileToken?: string }>(req);
      const turnstileOk = await verifyTurnstileToken(body.turnstileToken, clientIp);
      if (!turnstileOk) {
        return sendJson(req, res, 403, { error: "Bot check failed. Please retry." });
      }
      const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 200) : "";
      if (!topic) {
        return sendJson(req, res, 400, { error: "Please enter a topic for the AI quiz generator." });
      }
      if (!checkAiDailyBudget()) {
        return sendJson(req, res, 429, { error: "Daily AI generation limit reached. Please try again tomorrow." });
      }
      const count = Math.min(50, Math.max(1, Math.floor(Number(body.count) || 6)));
      const result = await generateQuizWithAI({ ...body, topic, count });
      db.recordEvent("ai_generate", result.source, clientIp);
      return sendJson(req, res, 200, result);
    }

    if (pathname === "/api/ai/fact-check" && method === "POST") {
      const rl = limiter.check(`factcheck:${clientIp}`, 20, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: "Fact-check limit reached. Please wait a bit." });
      }
      const body = await readJsonBody<{ questions?: Question[]; turnstileToken?: string }>(req, 2_000_000);
      const turnstileOk = await verifyTurnstileToken(body.turnstileToken, clientIp);
      if (!turnstileOk) {
        return sendJson(req, res, 403, { error: "Bot check failed. Please retry." });
      }
      if (!Array.isArray(body.questions) || body.questions.length === 0) {
        return sendJson(req, res, 400, { error: "No questions provided to fact-check." });
      }
      if (body.questions.length > 50) {
        return sendJson(req, res, 400, { error: "At most 50 questions can be fact-checked at once." });
      }
      for (let i = 0; i < body.questions.length; i++) {
        const err = questionError(body.questions[i]);
        if (err) return sendJson(req, res, 400, { error: `Question ${i + 1} ${err}.` });
      }
      if (!checkAiDailyBudget()) {
        return sendJson(req, res, 429, { error: "Daily AI limit reached. Please try again tomorrow." });
      }
      const report = await factCheckQuizWithAI(body.questions);
      db.recordEvent("fact_check", report.source, clientIp);
      return sendJson(req, res, 200, report);
    }

    if (pathname === "/api/rooms" && method === "POST") {
      const rl = limiter.check(`room:${clientIp}`, 30, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: "Too many rooms created. Please wait a bit." });
      }
      const body = await readJsonBody<{ quizId?: string; quiz?: Quiz; settings?: Partial<RoomSettings> }>(
        req,
        2_000_000
      );
      let quiz: Quiz | null = body.quiz ?? null;
      if (!quiz && body.quizId) {
        const creatorToken = String(req.headers["x-creator-token"] || "");
        quiz = db.getQuiz(body.quizId, { creatorToken, isAdmin: isVerifiedAdmin });
      }
      if (!quiz || !quiz.questions?.length) {
        return sendJson(req, res, 404, { error: "Quiz not found or has no questions." });
      }
      // A quiz sent in the request body has never been through saveQuiz
      const shapeError = body.quiz ? quizShapeError(body.quiz) : null;
      if (shapeError) return sendJson(req, res, 400, { error: shapeError });
      const room = rooms.createRoom(quiz, body.settings);
      if (body.quizId) db.incrementPlayCount(body.quizId);
      db.recordEvent("room_created", "trivia", clientIp);
      return sendJson(req, res, 201, {
        pin: room.pin,
        hostToken: room.hostToken,
        quizTitle: quiz.title,
      });
    }

    if (pathname === "/api/party/rooms" && method === "POST") {
      const rl = limiter.check(`room:${clientIp}`, 30, 60 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: "Too many rooms created. Please wait a bit." });
      }
      const body = await readJsonBody<{
        mode?: PartyMode;
        totalRounds?: number;
        theme?: string;
        turnstileToken?: string;
      }>(req);
      const validModes: PartyMode[] = ["quip_wars", "fake_fact", "sketch_signal"];
      const mode: PartyMode = body.mode && validModes.includes(body.mode) ? body.mode : "quip_wars";
      const theme = typeof body.theme === "string" ? body.theme.trim().slice(0, 120) : "";

      let customDeck: Awaited<ReturnType<typeof generatePartyDeckWithAI>> | null = null;
      if (theme) {
        const turnstileOk = await verifyTurnstileToken(body.turnstileToken, clientIp);
        if (!turnstileOk) {
          return sendJson(req, res, 403, { error: "Bot check failed. Please retry." });
        }
        const aiRl = limiter.check(`ai:${clientIp}`, 12, 60 * 60 * 1000);
        if (aiRl.allowed && checkAiDailyBudget()) {
          customDeck = await generatePartyDeckWithAI(mode, theme, 10);
        }
      }

      const pin = allocatePartyPin();
      const room = partyRooms.createRoom(pin, mode, {
        totalRounds: body.totalRounds,
        theme: theme || undefined,
        customQuips: customDeck?.quips,
        customFakeFacts: customDeck?.fakeFacts,
        customSketches: customDeck?.sketches,
      });
      db.recordEvent("room_created", mode, clientIp);
      return sendJson(req, res, 201, {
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
      const rl = limiter.check(`room_meta:${clientIp}`, 120, 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: "Too many requests. Please slow down." });
      }
      const pin = roomMetaMatch[1];
      const trivia = rooms.getRoom(pin);
      if (trivia) return sendJson(req, res, 200, { kind: "trivia", ...trivia.getMeta() });
      const party = partyRooms.getRoom(pin);
      if (party) return sendJson(req, res, 200, party.getMeta());
      await randomJitterMs();
      return sendJson(req, res, 404, { error: "Room not found" });
    }

    const roomJoinMatch = pathname.match(/^\/api\/rooms\/(\d{6})\/join$/);
    if (roomJoinMatch && method === "POST") {
      const rl = limiter.check(`room_join:${clientIp}`, 30, 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: "Too many join attempts. Please wait a moment." });
      }
      const pin = roomJoinMatch[1];
      const body = await readJsonBody<{ name?: string; avatar?: string; teamId?: string }>(req);
      const trivia = rooms.getRoom(pin);
      if (trivia) {
        const joined = trivia.joinPlayer(
          typeof body.name === "string" ? body.name : "",
          body.avatar,
          body.teamId
        );
        db.recordEvent("player_joined", "trivia", clientIp);
        return sendJson(req, res, 201, { kind: "trivia", pin: trivia.pin, ...joined });
      }
      const party = partyRooms.getRoom(pin);
      if (party) {
        const joined = party.joinPlayer(
          typeof body.name === "string" ? body.name : "",
          body.avatar
        );
        db.recordEvent("player_joined", party.mode, clientIp);
        return sendJson(req, res, 201, { pin: party.pin, ...joined });
      }
      await randomJitterMs();
      return sendJson(req, res, 404, { error: "Game room not found. Check your PIN." });
    }

    return sendJson(req, res, 404, { error: "Endpoint not found" });
  } catch (err) {
    if (err instanceof HttpError) {
      return sendJson(req, res, err.status, { error: err.message });
    }
    console.error("[server error]", err);
    return sendJson(req, res, 500, { error: "Internal server error" });
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });

server.on("upgrade", (req, socket, head) => {
  const url = parseRequestUrl(req);
  const wsMatch = url?.pathname.match(/^\/api\/rooms\/(\d{6})\/ws$/);
  if (!url || !wsMatch) {
    socket.destroy();
    return;
  }
  if (!isSameOrigin(req)) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }

  const clientIp = getClientIp(req);
  const currentCount = wsConnectionsByIp.get(clientIp) ?? 0;
  if (currentCount >= WS_MAX_PER_IP) {
    socket.write("HTTP/1.1 429 Too Many Requests\r\n\r\n");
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

  wsConnectionsByIp.set(clientIp, currentCount + 1);
  let released = false;
  const releaseIpSlot = () => {
    if (released) return;
    released = true;
    const next = (wsConnectionsByIp.get(clientIp) ?? 1) - 1;
    if (next <= 0) wsConnectionsByIp.delete(clientIp);
    else wsConnectionsByIp.set(clientIp, next);
  };

  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.on("close", releaseIpSlot);
    // Without a listener, a protocol error (bad or oversized frame) is thrown and kills the process
    ws.on("error", () => {
      releaseIpSlot();
      ws.terminate();
    });
    const ok = room.attachSocket(ws, role, token, playerId);
    if (!ok) {
      ws.close(4003, "Invalid credentials");
    }
  });
});

if ((process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY) && !process.env.TURNSTILE_SECRET_KEY) {
  console.warn(
    "[security] Paid AI API key is configured without TURNSTILE_SECRET_KEY. Only rate limits and AI_DAILY_LIMIT guard spend."
  );
}

server.listen(PORT, HOST, () => {
  console.log(`Galaxy Button listening on http://${HOST}:${PORT}`);
});
