import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authFromCookie: vi.fn(),
  findFirst: vi.fn(),
  eligibility: vi.fn(),
  throttle: vi.fn(),
}));

vi.mock("@/lib/auth-instance", () => ({ authFromCookie: mocks.authFromCookie }));
vi.mock("@/lib/catalog-throttle", () => ({ catalogThrottle: mocks.throttle }));
vi.mock("@avenick/database", () => ({
  db: { product: { findFirst: mocks.findFirst } },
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
