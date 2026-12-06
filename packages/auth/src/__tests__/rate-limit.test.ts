import { describe, it, expect } from "vitest";
import { checkRateLimit, clientIpFrom, type RateLimitRule } from "../rate-limit";

const rule = (name: string, limit: number, windowMs = 60_000): RateLimitRule => ({ name, limit, windowMs });

describe("checkRateLimit", () => {
  it("allows up to the limit and then blocks", async () => {
    const r = rule("t-basic", 3);
    expect((await checkRateLimit(r, "a")).ok).toBe(true);
    expect((await checkRateLimit(r, "a")).ok).toBe(true);
    expect((await checkRateLimit(r, "a")).ok).toBe(true);
    const fourth = await checkRateLimit(r, "a");
    expect(fourth.ok).toBe(false);
    expect(fourth.count).toBe(4);
    expect(fourth.limit).toBe(3);
  });

  it("tracks identifiers independently", async () => {
    const r = rule("t-ident", 1);
    expect((await checkRateLimit(r, "x")).ok).toBe(true);
    expect((await checkRateLimit(r, "x")).ok).toBe(false);
    expect((await checkRateLimit(r, "y")).ok).toBe(true);
  });

  it("tracks buckets independently for the same identifier", async () => {
    expect((await checkRateLimit(rule("t-b1", 1), "same")).ok).toBe(true);
    expect((await checkRateLimit(rule("t-b2", 1), "same")).ok).toBe(true);
  });

  it("resets after the window elapses", async () => {
    const r = rule("t-window", 1, 30);
    expect((await checkRateLimit(r, "w")).ok).toBe(true);
    expect((await checkRateLimit(r, "w")).ok).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await checkRateLimit(r, "w")).ok).toBe(true);
  });

  it("reports a reset time in the future", async () => {
    const res = await checkRateLimit(rule("t-reset", 5), "r");
    expect(res.resetAt).toBeGreaterThan(Date.now());
  });
});

describe("clientIpFrom", () => {
  // Proxies APPEND to X-Forwarded-For, so the leftmost entry is whatever the
  // client sent. Reading it let an attacker rotate a forged value per request
  // and evaporate every per-IP limit — password spraying against the login
  // route was effectively unthrottled. The trusted edge's appended entry is the
  // rightmost one, so that is the only entry a client cannot control.
  it("ignores a client-forged leading x-forwarded-for entry and takes the edge-appended one", () => {
    expect(clientIpFrom(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("10.0.0.1");
  });

  it("cannot be bypassed by forging a longer chain", () => {
    const forged = new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 3.3.3.3, 9.9.9.9" });
    expect(clientIpFrom(forged)).toBe("9.9.9.9");
  });

  it("falls back to x-real-ip then to 'unknown'", () => {
    expect(clientIpFrom(new Headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIpFrom(new Headers())).toBe("unknown");
  });
});

describe("reserveRateLimit", () => {
  it("releases a reservation when the gated action did not happen", async () => {
    process.env.TEST_RATE_LIMIT_RELEASE_PLACEHOLDER = "1";
    const { reserveRateLimit } = await import("../rate-limit");
    const rule = { name: `release-${Date.now()}-${Math.random()}`, limit: 1, windowMs: 60_000 };
    const first = await reserveRateLimit(rule, "same");
    expect(first.ok).toBe(true);
    await first.release();
    const retry = await reserveRateLimit(rule, "same");
    expect(retry.ok).toBe(true);
  });

  it("keeps a successful reservation closed to the next attempt", async () => {
    const { reserveRateLimit } = await import("../rate-limit");
    const rule = { name: `keep-${Date.now()}-${Math.random()}`, limit: 1, windowMs: 60_000 };
    expect((await reserveRateLimit(rule, "same")).ok).toBe(true);
    expect((await reserveRateLimit(rule, "same")).ok).toBe(false);
  });
});
