import crypto from "node:crypto";

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";

/** Expected error with an explicit HTTP status code whose message is safe to return to clients. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

/**
 * Constant-time string comparison. Hashing both inputs avoids leaking length
 * differences through timing or throwing in `crypto.timingSafeEqual`.
 */
export function safeEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/** Returns a random 192-bit URL-safe token for creator ownership or one-time passwords. */
export function generateOpaqueToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}
