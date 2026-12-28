import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authFromCookie: vi.fn(),
  findFirst: vi.fn(),
  user: vi.fn(),
  eligibility: vi.fn(),
  throttle: vi.fn(),
}));

vi.mock("@/lib/auth-instance", () => ({ authFromCookie: mocks.authFromCookie }));
vi.mock("@/lib/catalog-throttle", () => ({ catalogThrottle: mocks.throttle }));
vi.mock("@avenick/database", () => ({
  db: { product: { findFirst: mocks.findFirst }, user: { findUnique: mocks.user } },
  getReviewEligibility: mocks.eligibility,
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));

import { GET } from "./route";

const product = { id: "product-1" };
const request = () => new NextRequest("http://customer.test/api/products/demo/reviews/eligibility");
const context = { params: Promise.resolve({ slug: "demo" }) };

describe("anonymous review eligibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.throttle.mockResolvedValue(null);
    mocks.findFirst.mockResolvedValue(product);
    mocks.authFromCookie.mockResolvedValue(null);
  });

  it("answers an anonymous buyer without calling the session-only database rule", async () => {
    const response = await GET(request(), context);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: { eligible: false, reason: "anonymous" },
    });
    expect(mocks.authFromCookie).toHaveBeenCalledWith(null);
    expect(mocks.eligibility).not.toHaveBeenCalled();
  });
});

const cutoff = new Date("2026-12-26T12:00:00Z");
const at = cutoff.getTime() / 1000;
describe("review eligibility session cutoff", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.throttle.mockResolvedValue(null);
    mocks.findFirst.mockResolvedValue(product);
    mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: cutoff });
    mocks.eligibility.mockResolvedValue({ eligible: true, reason: "ok" });
  });
  it.each([at - 1, undefined])("refuses revoked or undated sessions (authAt=%s)", async (authAt) => {
    mocks.authFromCookie.mockResolvedValue({ user: { id: "buyer" }, authAt });
    expect((await GET(request(), context)).status).toBe(403);
    expect(mocks.eligibility).not.toHaveBeenCalled();
  });
  it.each(["fresh", "no-cutoff"])("preserves %s access", async (kind) => {
    mocks.authFromCookie.mockResolvedValue({ user: { id: "buyer" }, ...(kind === "fresh" ? { authAt: at + 1 } : {}) });
    if (kind === "no-cutoff") mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
    expect((await GET(request(), context)).status).toBe(200);
    expect(mocks.eligibility).toHaveBeenCalledWith({ userId: "buyer", productId: product.id });
    expect(mocks.user).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ sessionsValidAfter: true }) }));
  });
});
