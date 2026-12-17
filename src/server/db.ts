import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import type { Quiz, QuizSummary } from "../shared/types.js";
import { SAMPLE_QUIZZES } from "../shared/sampleQuizzes.js";
import { quizShapeError } from "../shared/validateQuiz.js";
import { generateOpaqueToken, HttpError, safeEqual } from "./security.js";

const scryptAsync = promisify(crypto.scrypt);

/** Owner of the built-in quizzes. It is public knowledge, so no request may act as this owner. */
const SYSTEM_OWNER = "system";
const TOKEN_HASH_PREFIX = "sha256:";

function hashCreatorToken(token: string): string {
  return TOKEN_HASH_PREFIX + crypto.createHash("sha256").update(token).digest("hex");
}

function ownsQuiz(rowToken: string, requestToken: string): boolean {
  if (!rowToken || !requestToken || rowToken === SYSTEM_OWNER || requestToken === SYSTEM_OWNER) {
    return false;
  }
  if (rowToken.startsWith(TOKEN_HASH_PREFIX)) {
    return safeEqual(rowToken, hashCreatorToken(requestToken));
  }
  return safeEqual(rowToken, requestToken);
}

/** Rows saved before validation existed may hold bad data; one must not break the whole list. */
function parseList<T>(json: string, keep: (item: unknown) => boolean): T[] {
  try {
    const value: unknown = JSON.parse(json || "[]");
    return Array.isArray(value) ? (value.filter(keep) as T[]) : [];
  } catch {
    return [];
  }
}

type QuizRow = {
  id: string;
  title: string;
  description: string;
  category: string;
  tags_json: string;
  cover_image: string | null;
  is_public: number;
  author_name: string;
  creator_token: string;
  created_at: number;
  updated_at: number;
  play_count: number;
  questions_json: string;
};

export class QuizDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS quizzes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'General Knowledge',
        tags_json TEXT NOT NULL DEFAULT '[]',
        cover_image TEXT,
        is_public INTEGER NOT NULL DEFAULT 1,
        author_name TEXT NOT NULL DEFAULT 'Anonymous',
        creator_token TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        play_count INTEGER NOT NULL DEFAULT 0,
        questions_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT '',
        actor_hash TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_usage_events_created ON usage_events(created_at);
      CREATE INDEX IF NOT EXISTS idx_usage_events_type ON usage_events(event_type);

      CREATE TABLE IF NOT EXISTS admin_users (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        username TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        must_change_password INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_sessions (
        token_hash TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);

    this.ensureDefaultAdmin();

    const countRow = this.db.prepare("SELECT COUNT(*) as cnt FROM quizzes").get() as { cnt: number };
    if (countRow.cnt === 0) {
      const insert = this.db.prepare(`
        INSERT INTO quizzes (
          id, title, description, category, tags_json, cover_image,
          is_public, author_name, creator_token, created_at, updated_at, play_count, questions_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const q of SAMPLE_QUIZZES) {
        insert.run(
          q.id,
          q.title,
          q.description,
          q.category,
          JSON.stringify(q.tags),
          q.coverImage ?? null,
          q.isPublic ? 1 : 0,
          q.authorName,
          SYSTEM_OWNER,
          q.createdAt,
          q.updatedAt,
          q.playCount,
          JSON.stringify(q.questions)
        );
      }
    }
  }

  private hashPasswordSync(password: string, saltHex?: string): string {
    const salt = saltHex ?? crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync(password, salt, 64).toString("hex");
    return `${salt}:${derived}`;
  }

  private async hashPassword(password: string, saltHex?: string): Promise<string> {
    const salt = saltHex ?? crypto.randomBytes(16).toString("hex");
    const derived = (await scryptAsync(password, salt, 64)) as Buffer;
    return `${salt}:${derived.toString("hex")}`;
  }

  private async verifyPassword(password: string, stored: string): Promise<boolean> {
    const [salt, keyHex] = stored.split(":");
    if (!salt || !keyHex) return false;
    const derived = (await scryptAsync(password, salt, 64)) as Buffer;
    const expected = Buffer.from(keyHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  private createAdminSession(): string {
    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    const expiresAt = now + 7 * 24 * 60 * 60 * 1000;

    this.db.prepare("DELETE FROM admin_sessions WHERE expires_at < ?").run(now);
    this.db
      .prepare("INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)")
      .run(tokenHash, now, expiresAt);
    return token;
  }

  private ensureDefaultAdmin(): void {
    const existing = this.db
      .prepare("SELECT id FROM admin_users WHERE id = 1")
      .get() as { id: number } | undefined;
    if (existing) return;

    const envUser = process.env.ADMIN_USERNAME?.trim();
    const envPass = process.env.ADMIN_PASSWORD?.trim();
    const username = envUser || "admin";
    const generated = !envPass;
    const password = envPass || generateOpaqueToken();
    const mustChange = envPass ? 0 : 1;

    this.db
      .prepare(
        "INSERT INTO admin_users (id, username, password_hash, must_change_password, updated_at) VALUES (1, ?, ?, ?, ?)"
      )
      .run(username, this.hashPasswordSync(password), mustChange, Date.now());

    if (generated) {
      console.warn(
        `[security] No ADMIN_PASSWORD set. Generated one-time admin password for "${username}": ${password} (change it on first login at /admin).`
      );
    }
  }

  async authenticateAdmin(
    username: string,
    password: string
  ): Promise<{ token: string; username: string; mustChangePassword: boolean } | null> {
    const row = this.db
      .prepare("SELECT username, password_hash, must_change_password FROM admin_users WHERE id = 1")
      .get() as { username: string; password_hash: string; must_change_password: number } | undefined;
    if (!row) return null;
    const userOk = safeEqual(row.username.toLowerCase(), username.trim().toLowerCase());
    // Always verify password to avoid leaking username validity via timing
    const passOk = await this.verifyPassword(password, row.password_hash);
    if (!userOk || !passOk) return null;

    const token = this.createAdminSession();
    return {
      token,
      username: row.username,
      mustChangePassword: row.must_change_password === 1,
    };
  }

  getAdminSession(
    token: string | undefined
  ): { username: string; mustChangePassword: boolean } | null {
    if (!token) return null;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    const sess = this.db
      .prepare("SELECT expires_at FROM admin_sessions WHERE token_hash = ?")
      .get(tokenHash) as { expires_at: number } | undefined;
    if (!sess || sess.expires_at < now) return null;

    const admin = this.db
      .prepare("SELECT username, must_change_password FROM admin_users WHERE id = 1")
      .get() as { username: string; must_change_password: number } | undefined;
    if (!admin) return null;
    return {
      username: admin.username,
      mustChangePassword: admin.must_change_password === 1,
    };
  }

  revokeAdminSession(token: string | undefined): void {
    if (!token) return;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    this.db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(tokenHash);
  }

  async updateAdminCredentials(
    currentPassword: string,
    newPassword: string,
    newUsername?: string
  ): Promise<{ username: string; token: string }> {
    const row = this.db
      .prepare("SELECT username, password_hash FROM admin_users WHERE id = 1")
      .get() as { username: string; password_hash: string } | undefined;
    if (!row) throw new HttpError(500, "Admin user not initialized.");
    if (!(await this.verifyPassword(currentPassword, row.password_hash))) {
      throw new HttpError(401, "Current password is incorrect.");
    }
    if (newPassword.length < 8) {
      throw new HttpError(400, "New password must be at least 8 characters.");
    }
    const finalUsername = newUsername?.trim() ? newUsername.trim().slice(0, 32) : row.username;
    const newHash = await this.hashPassword(newPassword);
    this.db
      .prepare(
        "UPDATE admin_users SET username = ?, password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = 1"
      )
      .run(finalUsername, newHash, Date.now());
    // Revoke all existing sessions on credential change, then issue a fresh one for the caller
    this.db.prepare("DELETE FROM admin_sessions").run();
    const token = this.createAdminSession();
    return { username: finalUsername, token };
  }

  private rowToQuiz(row: QuizRow): Quiz {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      tags: parseList<string>(row.tags_json, (t) => typeof t === "string"),
      coverImage: row.cover_image ?? undefined,
      isPublic: row.is_public === 1,
      authorName: row.author_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      playCount: row.play_count,
      questions: parseList<Quiz["questions"][number]>(
        row.questions_json,
        (q) => typeof q === "object" && q !== null
      ),
    };
  }

  listQuizzes(opts?: {
    search?: string;
    category?: string;
    creatorToken?: string;
    isAdmin?: boolean;
    adminOnlyDelete?: boolean;
    limit?: number;
    offset?: number;
  }): QuizSummary[] {
    const search = opts?.search?.trim().toLowerCase() ?? "";
    const category = opts?.category?.trim().toLowerCase() ?? "";
    const creatorToken = opts?.creatorToken ?? "";
    const isAdmin = Boolean(opts?.isAdmin);
    const adminOnlyDelete = opts?.adminOnlyDelete ?? true;
    const limit = Math.min(500, Math.max(1, Math.floor(opts?.limit ?? 200)));
    const offset = Math.max(0, Math.floor(opts?.offset ?? 0));

    const where: string[] = [];
    const params: Array<string | number> = [];

    if (!isAdmin) {
      if (creatorToken && creatorToken !== SYSTEM_OWNER) {
        where.push("(is_public = 1 OR creator_token = ? OR creator_token = ?)");
        params.push(hashCreatorToken(creatorToken), creatorToken);
      } else {
        where.push("is_public = 1");
      }
    }

    if (category && category !== "all") {
      where.push("LOWER(category) = ?");
      params.push(category);
    }

    if (search) {
      const escaped = search.replace(/[\\%_]/g, "\\$&");
      const like = `%${escaped}%`;
      where.push(
        "(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(description) LIKE ? ESCAPE '\\' OR LOWER(category) LIKE ? ESCAPE '\\' OR LOWER(author_name) LIKE ? ESCAPE '\\' OR LOWER(tags_json) LIKE ? ESCAPE '\\')"
      );
      params.push(like, like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    type SummaryRow = Omit<QuizRow, "questions_json"> & { question_count: number | null };
    const rows = this.db
      .prepare(
        `SELECT id, title, description, category, tags_json, cover_image, is_public,
                author_name, creator_token, created_at, updated_at, play_count,
                CASE WHEN json_valid(questions_json) THEN json_array_length(questions_json) ELSE 0 END AS question_count
         FROM quizzes
         ${whereSql}
         ORDER BY updated_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as SummaryRow[];

    const typesStmt = this.db.prepare(
      `SELECT DISTINCT json_extract(value, '$.type') AS t
       FROM json_each(
         (SELECT CASE WHEN json_valid(questions_json) AND json_type(questions_json) = 'array' THEN questions_json ELSE '[]' END FROM quizzes WHERE id = ?)
       )
       WHERE json_type(value) = 'object'`
    );

    return rows.map((row) => {
      const isOwner = ownsQuiz(row.creator_token, creatorToken);
      const typeRows = typesStmt.all(row.id) as Array<{ t: unknown }>;
      const questionTypes = typeRows
        .map((r) => r.t)
        .filter((t): t is QuizSummary["questionTypes"][number] => typeof t === "string");

      return {
        id: row.id,
        title: row.title,
        description: row.description,
        category: row.category,
        tags: parseList<string>(row.tags_json, (t) => typeof t === "string"),
        coverImage: row.cover_image ?? undefined,
        isPublic: row.is_public === 1,
        authorName: row.author_name,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        playCount: row.play_count,
        questionCount: row.question_count ?? 0,
        questionTypes,
        isOwner,
        canDelete: isAdmin || (!adminOnlyDelete && isOwner),
      };
    });
  }

  getQuiz(id: string, opts?: { creatorToken?: string; isAdmin?: boolean }): Quiz | null {
    const row = this.db
      .prepare("SELECT * FROM quizzes WHERE id = ?")
      .get(id) as unknown as QuizRow | undefined;
    if (!row) return null;
    if (row.is_public !== 1) {
      const isAdmin = Boolean(opts?.isAdmin);
      const isOwner = ownsQuiz(row.creator_token, opts?.creatorToken ?? "");
      if (!isAdmin && !isOwner) return null;
    }
    return this.rowToQuiz(row);
  }

  saveQuiz(quiz: Quiz, creatorToken: string): Quiz {
    const shapeError = quizShapeError(quiz);
    if (shapeError) throw new HttpError(400, shapeError);
    const now = Date.now();
    const existing = quiz.id
      ? (this.db.prepare("SELECT * FROM quizzes WHERE id = ?").get(quiz.id) as unknown as QuizRow | undefined)
      : undefined;

    if (existing) {
      if (!ownsQuiz(existing.creator_token, creatorToken)) {
        throw new HttpError(403, "Only the quiz creator can edit this quiz. Duplicate it to make your own copy.");
      }
      this.db
        .prepare(
          `UPDATE quizzes SET
            title = ?, description = ?, category = ?, tags_json = ?, cover_image = ?,
            is_public = ?, author_name = ?, updated_at = ?, questions_json = ?
           WHERE id = ?`
        )
        .run(
          quiz.title.trim(),
          quiz.description.trim(),
          quiz.category.trim() || "General Knowledge",
          JSON.stringify(quiz.tags ?? []),
          quiz.coverImage ?? null,
          quiz.isPublic ? 1 : 0,
          quiz.authorName.trim() || "Anonymous",
          now,
          JSON.stringify(quiz.questions),
          quiz.id
        );
      return { ...quiz, updatedAt: now, createdAt: existing.created_at, playCount: existing.play_count };
    }

    const id = quiz.id || crypto.randomUUID().slice(0, 12);
    const effectiveToken = creatorToken || generateOpaqueToken();
    this.db
      .prepare(
        `INSERT INTO quizzes (
          id, title, description, category, tags_json, cover_image,
          is_public, author_name, creator_token, created_at, updated_at, play_count, questions_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        quiz.title.trim(),
        quiz.description.trim(),
        quiz.category.trim() || "General Knowledge",
        JSON.stringify(quiz.tags ?? []),
        quiz.coverImage ?? null,
        quiz.isPublic ? 1 : 0,
        quiz.authorName.trim() || "Anonymous",
        hashCreatorToken(effectiveToken),
        now,
        now,
        0,
        JSON.stringify(quiz.questions)
      );

    return { ...quiz, id, createdAt: now, updatedAt: now, playCount: 0 };
  }

  deleteQuiz(id: string, creatorToken: string, isAdmin = false, adminOnlyDelete = true): boolean {
    const existing = this.db
      .prepare("SELECT creator_token FROM quizzes WHERE id = ?")
      .get(id) as { creator_token: string } | undefined;
    if (!existing) return false;
    if (adminOnlyDelete) {
      if (!isAdmin) {
        throw new HttpError(403, "Only the platform admin can delete saved trivia games.");
      }
    } else if (!isAdmin && !ownsQuiz(existing.creator_token, creatorToken)) {
      throw new HttpError(403, "Only the quiz creator or platform admin can delete this quiz.");
    }
    this.db.prepare("DELETE FROM quizzes WHERE id = ?").run(id);
    return true;
  }

  incrementPlayCount(id: string): void {
    this.db.prepare("UPDATE quizzes SET play_count = play_count + 1 WHERE id = ?").run(id);
  }

  recordEvent(eventType: string, mode = "", rawActor = ""): void {
    const actorHash = rawActor
      ? crypto.createHash("sha256").update(rawActor).digest("hex").slice(0, 16)
      : "";
    this.db
      .prepare(
        "INSERT INTO usage_events (event_type, mode, actor_hash, created_at) VALUES (?, ?, ?, ?)"
      )
      .run(eventType, mode, actorHash, Date.now());
  }

  getUsageStats() {
    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
    const monthAgo = now - 30 * 24 * 60 * 60 * 1000;

    const countSince = (eventType: string, since: number) =>
      (
        this.db
          .prepare("SELECT COUNT(*) as c FROM usage_events WHERE event_type = ? AND created_at >= ?")
          .get(eventType, since) as { c: number }
      ).c;

    const uniqueActorsSince = (since: number) =>
      (
        this.db
          .prepare(
            "SELECT COUNT(DISTINCT actor_hash) as c FROM usage_events WHERE actor_hash != '' AND created_at >= ?"
          )
          .get(since) as { c: number }
      ).c;

    // Recurring actors = appeared on 2+ distinct calendar days in the last 30 days
    const recurringActors30d = (
      this.db
        .prepare(
          `SELECT COUNT(*) as c FROM (
            SELECT actor_hash
            FROM usage_events
            WHERE actor_hash != '' AND created_at >= ?
            GROUP BY actor_hash
            HAVING COUNT(DISTINCT date(created_at / 1000, 'unixepoch')) >= 2
          )`
        )
        .get(monthAgo) as { c: number }
    ).c;

    const modeBreakdown = this.db
      .prepare(
        "SELECT mode, COUNT(*) as count FROM usage_events WHERE event_type = 'room_created' GROUP BY mode ORDER BY count DESC"
      )
      .all() as Array<{ mode: string; count: number }>;

    const totalQuizzes = (
      this.db.prepare("SELECT COUNT(*) as c FROM quizzes").get() as { c: number }
    ).c;

    return {
      totalQuizzes,
      allTime: {
        roomsCreated: countSince("room_created", 0),
        playersJoined: countSince("player_joined", 0),
        aiQuizzesGenerated: countSince("ai_generate", 0),
        factChecksRun: countSince("fact_check", 0),
      },
      last24h: {
        roomsCreated: countSince("room_created", dayAgo),
        playersJoined: countSince("player_joined", dayAgo),
        uniqueUsers: uniqueActorsSince(dayAgo),
      },
      last7d: {
        roomsCreated: countSince("room_created", weekAgo),
        playersJoined: countSince("player_joined", weekAgo),
        uniqueUsers: uniqueActorsSince(weekAgo),
      },
      last30d: {
        uniqueUsers: uniqueActorsSince(monthAgo),
        recurringUsers: recurringActors30d,
      },
      modeBreakdown,
    };
  }

  close(): void {
    this.db.close();
  }
}
