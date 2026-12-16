import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { Quiz, QuizSummary } from "../shared/types.js";
import { SAMPLE_QUIZZES } from "../shared/sampleQuizzes.js";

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
    `);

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
          "system",
          q.createdAt,
          q.updatedAt,
          q.playCount,
          JSON.stringify(q.questions)
        );
      }
    }
  }

  private rowToQuiz(row: QuizRow): Quiz {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      tags: JSON.parse(row.tags_json || "[]"),
      coverImage: row.cover_image ?? undefined,
      isPublic: row.is_public === 1,
      authorName: row.author_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      playCount: row.play_count,
      questions: JSON.parse(row.questions_json || "[]"),
    };
  }

  listQuizzes(opts?: { search?: string; category?: string; creatorToken?: string }): QuizSummary[] {
    const rows = this.db
      .prepare("SELECT * FROM quizzes ORDER BY updated_at DESC")
      .all() as unknown as QuizRow[];

    const search = opts?.search?.trim().toLowerCase() ?? "";
    const category = opts?.category?.trim().toLowerCase() ?? "";
    const creatorToken = opts?.creatorToken ?? "";

    const results: QuizSummary[] = [];
    for (const row of rows) {
      const isOwner = Boolean(creatorToken && row.creator_token === creatorToken);
      if (row.is_public !== 1 && !isOwner) continue;

      const quiz = this.rowToQuiz(row);
      if (category && category !== "all" && quiz.category.toLowerCase() !== category) continue;
      if (search) {
        const hay = `${quiz.title} ${quiz.description} ${quiz.category} ${quiz.authorName} ${quiz.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(search)) continue;
      }

      results.push({
        id: quiz.id,
        title: quiz.title,
        description: quiz.description,
        category: quiz.category,
        tags: quiz.tags,
        coverImage: quiz.coverImage,
        isPublic: quiz.isPublic,
        authorName: quiz.authorName,
        createdAt: quiz.createdAt,
        updatedAt: quiz.updatedAt,
        playCount: quiz.playCount,
        questionCount: quiz.questions.length,
        questionTypes: Array.from(new Set(quiz.questions.map((q) => q.type))),
        isOwner,
      });
    }
    return results;
  }

  getQuiz(id: string): Quiz | null {
    const row = this.db
      .prepare("SELECT * FROM quizzes WHERE id = ?")
      .get(id) as unknown as QuizRow | undefined;
    return row ? this.rowToQuiz(row) : null;
  }

  saveQuiz(quiz: Quiz, creatorToken: string): Quiz {
    const now = Date.now();
    const existing = quiz.id
      ? (this.db.prepare("SELECT * FROM quizzes WHERE id = ?").get(quiz.id) as unknown as QuizRow | undefined)
      : undefined;

    if (existing) {
      if (existing.creator_token && existing.creator_token !== creatorToken) {
        throw new Error("Only the quiz creator can edit this quiz. Duplicate it to make your own copy.");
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
        creatorToken,
        now,
        now,
        0,
        JSON.stringify(quiz.questions)
      );

    return { ...quiz, id, createdAt: now, updatedAt: now, playCount: 0 };
  }

  deleteQuiz(id: string, creatorToken: string): boolean {
    const existing = this.db
      .prepare("SELECT creator_token FROM quizzes WHERE id = ?")
      .get(id) as { creator_token: string } | undefined;
    if (!existing) return false;
    if (existing.creator_token !== creatorToken) {
      throw new Error("Only the quiz creator can delete this quiz.");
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
}
