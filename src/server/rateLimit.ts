import type { IncomingMessage } from "node:http";

const BLOCKED_WORDS = [
  "fuck", "shit", "bitch", "asshole", "bastard", "cunt", "dick",
  "pussy", "slut", "whore", "nigger", "nigga", "faggot", "retard",
  "cock", "penis", "vagina", "porn", "nazi", "hitler",
];

const ADJECTIVES = [
  "Cosmic", "Nebula", "Solar", "Turbo", "Starry", "Lunar",
  "Clever", "Lucky", "Mighty", "Zippy", "Golden", "Sparky",
];

const NOUNS = [
  "Otter", "Falcon", "Waffle", "Wizard", "Comet", "Panda",
  "Voyager", "Dragon", "Badger", "Nova", "Yeti", "Fox",
];

export function generateSafeName(): string {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const n = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${a}${n}`;
}

export function containsProfanity(input: string): boolean {
  const normalized = input
    .toLowerCase()
    .replace(/[0@]/g, "o")
    .replace(/[1!|]/g, "i")
    .replace(/3/g, "e")
    .replace(/[4]/g, "a")
    .replace(/[5$]/g, "s")
    .replace(/[^a-z]/g, "");
  return BLOCKED_WORDS.some((w) => normalized.includes(w));
}

export function getClientIp(req: IncomingMessage): string {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) return cfIp.trim();
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) return xff.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

export class RateLimiter {
  private buckets = new Map<string, number[]>();

  check(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= maxRequests) {
      const oldest = timestamps[0] ?? now;
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
      };
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);
    if (this.buckets.size > 5000) {
      // Periodic cleanup of stale buckets
      for (const [k, v] of this.buckets) {
        if (v.length === 0 || v[v.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  }
}

export async function verifyTurnstileToken(token: string | undefined, remoteIp: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // Turnstile not configured -> allow
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token, remoteip: remoteIp }),
    });
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
}
