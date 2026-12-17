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

function normalizeIp(address: string): string {
  return address.trim().replace(/^::ffff:/i, "");
}

function isLoopbackAddress(address: string): boolean {
  const ip = normalizeIp(address);
  return /^127\./.test(ip) || ip === "::1";
}

function isPrivateAddress(address: string): boolean {
  const ip = normalizeIp(address);
  return (
    isLoopbackAddress(ip) ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ||
    /^f[cd][0-9a-f]{2}:/i.test(ip)
  );
}

/**
 * Returns whether the direct socket peer is trusted to supply forwarding headers
 * according to `TRUST_PROXY`:
 *  - `none`: trust no peer
 *  - `cloudflare`: trust Cloudflare header (`CF-Connecting-IP`) from any peer (only use if Cloudflare is the sole ingress)
 *  - `private` / `local`: trust loopback and RFC1918/ULA peers (e.g. Docker/LAN reverse proxy)
 *  - comma-separated IP list (e.g. `172.18.0.1,10.0.0.2`): trust only those exact peer IPs
 *  - blank / unset (default): trust loopback only (`127.0.0.0/8`, `::1`) so Docker bridge NAT
 *    gateways (`172.x`) cannot be spoofed when a port is published directly.
 */
export function isTrustedProxy(peer: string): boolean {
  const raw = process.env.TRUST_PROXY?.trim().toLowerCase() ?? "";
  if (raw === "none") return false;
  if (!raw || raw === "loopback") return isLoopbackAddress(peer);
  if (raw === "private" || raw === "local") return isPrivateAddress(peer);
  if (raw === "cloudflare") return true;
  const normalizedPeer = normalizeIp(peer);
  const allowList = raw.split(",").map((s) => normalizeIp(s)).filter(Boolean);
  return allowList.includes(normalizedPeer);
}

export function getClientIp(req: IncomingMessage): string {
  const peer = req.socket.remoteAddress || "unknown";
  const mode = process.env.TRUST_PROXY?.trim().toLowerCase() ?? "";
  if (mode === "none") return peer;
  if (mode === "cloudflare") {
    const cfIp = req.headers["cf-connecting-ip"];
    if (typeof cfIp === "string" && cfIp.trim()) return cfIp.trim();
  }
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && isTrustedProxy(peer)) {
    const last = xff.split(",").pop()?.trim();
    if (last) return last;
  }
  return peer;
}

const MAX_BUCKETS = 10_000;
const STALE_BUCKET_MS = 24 * 60 * 60 * 1000;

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
    // Re-insert so Map iteration order approximates recency for eviction
    this.buckets.delete(key);
    this.buckets.set(key, timestamps);

    if (this.buckets.size > 5000) {
      const staleCutoff = now - Math.max(windowMs, STALE_BUCKET_MS);
      for (const [k, v] of this.buckets) {
        if (v.length === 0 || v[v.length - 1] <= staleCutoff) {
          this.buckets.delete(k);
        }
      }
      // Hard cap: evict oldest keys if still above MAX_BUCKETS
      while (this.buckets.size > MAX_BUCKETS) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.buckets.delete(oldestKey);
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  }
}

export function getTurnstileSiteKey(): string | null {
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
  return siteKey && secretKey ? siteKey : null;
}

export async function verifyTurnstileToken(token: string | undefined, remoteIp: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  const requireTurnstile = process.env.REQUIRE_TURNSTILE === "true";
  if (!secret) {
    return !requireTurnstile;
  }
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
