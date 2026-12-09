import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  recordProductView: vi.fn(),
  reserve: vi.fn(),
  check: vi.fn(),
}));

vi.mock("@avenick/database", () => ({ recordProductView: mocks.recordProductView }));
vi.mock("@avenick/observability", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@avenick/auth/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@avenick/auth/rate-limit")>();
  return {
    ...actual,
    checkRateLimit: mocks.check,
    reserveRateLimit: mocks.reserve,
  };
});

import { POST } from "../route";

function oversizedStream() {
  let pulls = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      controller.enqueue(new TextEncoder().encode("x".repeat(300)));
      if (pulls > 100) controller.close();
    },
  });
}

describe("view signal request body", () => {
  it("stops an oversized chunked stream before buffering the whole body", async () => {
    mocks.check.mockResolvedValue({ ok: true, count: 1, limit: 120, resetAt: Date.now() + 60_000 });
    const request = new NextRequest("https://customer.test/api/signals/view", {
      method: "POST",
      body: oversizedStream(),
      headers: { "content-type": "text/plain;charset=UTF-8" },
    });

    const response = await POST(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: "Body too large.",
    });
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.recordProductView).not.toHaveBeenCalled();
  });

  it("rejects a declared oversized body without reading its stream", async () => {
    mocks.check.mockResolvedValue({ ok: true, count: 1, limit: 120, resetAt: Date.now() + 60_000 });
    const request = new NextRequest("https://customer.test/api/signals/view", {
      method: "POST",
      body: "{}",
      headers: { "content-length": "513", "content-type": "application/json" },
    });
    const response = await POST(request);
    expect(response.status).toBe(413);
  });

  it("keeps malformed and oversized signals as distinct HTTP outcomes", async () => {
    mocks.check.mockResolvedValue({ ok: true, count: 1, limit: 120, resetAt: Date.now() + 60_000 });
    const request = new NextRequest("https://customer.test/api/signals/view", {
      method: "POST",
      body: JSON.stringify({ productId: "../../etc/passwd" }),
      headers: { "content-type": "application/json" },
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: "Invalid signal.",
    });
  });
});
