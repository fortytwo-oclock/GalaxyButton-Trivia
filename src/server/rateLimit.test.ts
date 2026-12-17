import type { IncomingMessage } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getClientIp, getTurnstileSiteKey, isTrustedProxy, verifyTurnstileToken } from "./rateLimit.js";

const request = (remoteAddress: string, headers: Record<string, string>) =>
  ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;

describe("getClientIp & TRUST_PROXY", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("ignores forwarding headers from a direct internet client", () => {
    const req = request("203.0.113.9", { "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8" });
    expect(getClientIp(req)).toBe("203.0.113.9");
  });

  it("uses the entry a loopback proxy appended, not one the visitor typed", () => {
    const req = request("::ffff:127.0.0.1", { "x-forwarded-for": "1.2.3.4, 203.0.113.9" });
    expect(getClientIp(req)).toBe("203.0.113.9");
  });

  it("does NOT trust Docker bridge / RFC1918 peers by default", () => {
    const req = request("::ffff:172.17.0.1", { "x-forwarded-for": "1.2.3.4" });
    expect(isTrustedProxy("::ffff:172.17.0.1")).toBe(false);
    expect(getClientIp(req)).toBe("::ffff:172.17.0.1");
  });

  it("trusts RFC1918 peers only when TRUST_PROXY=private", () => {
    vi.stubEnv("TRUST_PROXY", "private");
    const req = request("::ffff:172.17.0.1", { "x-forwarded-for": "203.0.113.42" });
    expect(getClientIp(req)).toBe("203.0.113.42");
  });

  it("trusts explicit proxy IP list", () => {
    vi.stubEnv("TRUST_PROXY", "172.18.0.5, 10.0.0.2");
    expect(getClientIp(request("::ffff:172.18.0.5", { "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
    expect(getClientIp(request("::ffff:172.18.0.9", { "x-forwarded-for": "203.0.113.7" }))).toBe("::ffff:172.18.0.9");
  });

  it("ignores all headers when TRUST_PROXY=none", () => {
    vi.stubEnv("TRUST_PROXY", "none");
    const req = request("127.0.0.1", { "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8" });
    expect(getClientIp(req)).toBe("127.0.0.1");
  });

  it("uses CF-Connecting-IP only when told Cloudflare is in front", () => {
    const req = request("172.68.1.1", { "cf-connecting-ip": "203.0.113.9" });
    expect(getClientIp(req)).toBe("172.68.1.1");
    vi.stubEnv("TRUST_PROXY", "cloudflare");
    expect(getClientIp(req)).toBe("203.0.113.9");
  });
});

describe("verifyTurnstileToken", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("allows when secret is unset and REQUIRE_TURNSTILE is not true", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    vi.stubEnv("REQUIRE_TURNSTILE", "");
    expect(await verifyTurnstileToken(undefined, "127.0.0.1")).toBe(true);
  });

  it("fails closed when REQUIRE_TURNSTILE=true and secret is unset", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    vi.stubEnv("REQUIRE_TURNSTILE", "true");
    expect(await verifyTurnstileToken(undefined, "127.0.0.1")).toBe(false);
  });

  it("rejects missing token when secret is configured", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret");
    expect(await verifyTurnstileToken(undefined, "127.0.0.1")).toBe(false);
  });
});

describe("getTurnstileSiteKey", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("returns null unless both site key and secret key are set", () => {
    vi.stubEnv("TURNSTILE_SITE_KEY", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    expect(getTurnstileSiteKey()).toBeNull();

    vi.stubEnv("TURNSTILE_SITE_KEY", "0x-test-site-key");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "   ");
    expect(getTurnstileSiteKey()).toBeNull();

    vi.stubEnv("TURNSTILE_SITE_KEY", "   ");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret");
    expect(getTurnstileSiteKey()).toBeNull();
  });

  it("returns trimmed site key when both keys are configured", () => {
    vi.stubEnv("TURNSTILE_SITE_KEY", "  0x-test-site-key  ");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "  test-secret  ");
    expect(getTurnstileSiteKey()).toBe("0x-test-site-key");
  });
});
