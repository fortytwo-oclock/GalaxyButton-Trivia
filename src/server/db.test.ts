import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuizDatabase } from "./db.js";
import { SAMPLE_QUIZZES } from "../shared/sampleQuizzes.js";
import type { Quiz } from "../shared/types.js";

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gb-test-"));
  return path.join(dir, "test.db");
}

function makeQuiz(overrides?: Partial<Quiz>): Quiz {
  return {
    ...SAMPLE_QUIZZES[0],
    id: "",
    title: "Test Quiz",
    isPublic: true,
    ...overrides,
  };
}

describe("QuizDatabase security hardening", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    while (cleanups.length) cleanups.pop()?.();
  });

  function openDb(dbPath = makeTempDbPath()): { db: QuizDatabase; dbPath: string } {
    const db = new QuizDatabase(dbPath);
    cleanups.push(() => {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
    });
    return { db, dbPath };
  }

  it("generates a random one-time admin password when ADMIN_PASSWORD is unset (no galaxyadmin default)", async () => {
    vi.stubEnv("ADMIN_PASSWORD", "");
    vi.stubEnv("ADMIN_USERNAME", "");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db } = openDb();

    expect(await db.authenticateAdmin("admin", "galaxyadmin")).toBeNull();
    const logMsg = warnSpy.mock.calls.map((c) => String(c[0])).join("\n");
    const match = logMsg.match(/for "admin": ([A-Za-z0-9_-]+)/);
    expect(match).not.toBeNull();
    const generated = match![1];
    expect(generated.length).toBeGreaterThanOrEqual(24);

    const auth = await db.authenticateAdmin("admin", generated);
    expect(auth).not.toBeNull();
    expect(auth!.mustChangePassword).toBe(true);
  });

  it("revokes all existing admin sessions when credentials change", async () => {
    vi.stubEnv("ADMIN_PASSWORD", "initial-secret-pw");
    const { db } = openDb();

    const s1 = await db.authenticateAdmin("admin", "initial-secret-pw");
    const s2 = await db.authenticateAdmin("admin", "initial-secret-pw");
    expect(s1 && s2).toBeTruthy();

    const updated = await db.updateAdminCredentials("initial-secret-pw", "new-strong-password", "boss");
    expect(updated.username).toBe("boss");
    expect(db.getAdminSession(s1!.token)).toBeNull();
    expect(db.getAdminSession(s2!.token)).toBeNull();
    expect(db.getAdminSession(updated.token)).toEqual({ username: "boss", mustChangePassword: false });
  });

  it("hides private quizzes from non-owners and allows owner/admin", () => {
    vi.stubEnv("ADMIN_PASSWORD", "pw-12345678");
    const { db } = openDb();
    const ownerToken = "owner-token-with-enough-entropy-123456";
    const otherToken = "other-token-with-enough-entropy-654321";

    const saved = db.saveQuiz(makeQuiz({ title: "Secret Quiz", isPublic: false }), ownerToken);
    expect(db.getQuiz(saved.id)).toBeNull();
    expect(db.getQuiz(saved.id, { creatorToken: otherToken })).toBeNull();
    expect(db.getQuiz(saved.id, { creatorToken: ownerToken })?.title).toBe("Secret Quiz");
    expect(db.getQuiz(saved.id, { isAdmin: true })?.title).toBe("Secret Quiz");
  });

  it("hashes new creator tokens at rest and blocks overwriting legacy empty-token quizzes", () => {
    vi.stubEnv("ADMIN_PASSWORD", "pw-12345678");
    const { db, dbPath } = openDb();
    const ownerToken = "owner-token-with-enough-entropy-123456";
    const saved = db.saveQuiz(makeQuiz({ title: "Owned Quiz" }), ownerToken);

    // Inspect raw SQLite row to ensure token is stored hashed
    const rawDb = new DatabaseSync(dbPath);
    const row = rawDb.prepare("SELECT creator_token FROM quizzes WHERE id = ?").get(saved.id) as {
      creator_token: string;
    };
    expect(row.creator_token.startsWith("sha256:")).toBe(true);
    expect(row.creator_token).not.toContain(ownerToken);

    // Owner can still update; attacker cannot
    expect(() => db.saveQuiz({ ...saved, title: "Updated" }, ownerToken)).not.toThrow();
    expect(() => db.saveQuiz({ ...saved, title: "Hijacked" }, "wrong-token-12345678901234567890")).toThrow();

    // Simulate legacy row with empty creator_token
    rawDb.prepare("UPDATE quizzes SET creator_token = '' WHERE id = ?").run(saved.id);
    rawDb.close();
    expect(() => db.saveQuiz({ ...saved, title: "Hijacked legacy" }, "")).toThrow();
    expect(() => db.saveQuiz({ ...saved, title: "Hijacked legacy" }, "any-token-12345678901234567890")).toThrow();
  });

  it("supports limit/offset pagination and survives malformed legacy JSON rows", () => {
    vi.stubEnv("ADMIN_PASSWORD", "pw-12345678");
    const { db, dbPath } = openDb();
    const rawDb = new DatabaseSync(dbPath);
    rawDb
      .prepare(
        `INSERT INTO quizzes (id, title, description, category, tags_json, is_public, author_name, creator_token, created_at, updated_at, play_count, questions_json)
         VALUES ('bad-row', 'Broken', '', 'General', 'not-json', 1, 'Anon', 'x', 1, 9999999999999, 0, '{not-valid')`
      )
      .run();
    rawDb.close();

    const page1 = db.listQuizzes({ limit: 1, offset: 0 });
    expect(page1).toHaveLength(1);
    expect(page1[0].id).toBe("bad-row");
    expect(page1[0].questionCount).toBe(0);
    expect(page1[0].questionTypes).toEqual([]);

    const page2 = db.listQuizzes({ limit: 1, offset: 1 });
    expect(page2).toHaveLength(1);
    expect(page2[0].id).not.toBe("bad-row");
  });
});
