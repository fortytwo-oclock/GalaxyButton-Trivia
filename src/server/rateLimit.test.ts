import type { IncomingMessage } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getClientIp } from "./rateLimit.js";

const request = (remoteAddress: string, headers: Record<string, string>) =>
  ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;

describe("getClientIp", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("ignores forwarding headers from a direct internet client", () => {
    const req = request("203.0.113.9", { "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8" });
    expect(getClientIp(req)).toBe("203.0.113.9");
  });

  it("uses the entry a local proxy appended, not one the visitor typed", () => {
    const req = request("::ffff:127.0.0.1", { "x-forwarded-for": "1.2.3.4, 203.0.113.9" });
    expect(getClientIp(req)).toBe("203.0.113.9");
  });

  it("uses CF-Connecting-IP only when told Cloudflare is in front", () => {
    const req = request("172.68.1.1", { "cf-connecting-ip": "203.0.113.9" });
    expect(getClientIp(req)).toBe("172.68.1.1");
    vi.stubEnv("TRUST_PROXY", "cloudflare");
    expect(getClientIp(req)).toBe("203.0.113.9");
  });
});
