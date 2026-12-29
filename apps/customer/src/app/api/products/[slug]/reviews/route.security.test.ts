import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), product: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", async (original) => ({
  ...(await original<typeof import("@avenick/database")>()),
  db: { user: { findUnique: mocks.user }, product: { findFirst: mocks.product } },
  createProductReview: mocks.create,
}));

import { POST } from "./route";

const CUTOFF = new Date("2026-12-09T12:00:00.000Z");
const post = () =>
  POST(
    new NextRequest("https://customer.test/api/products/cable/reviews", {
      method: "POST",
      body: JSON.stringify({ rating: 5 }),
    }),
    { params: Promise.resolve({ slug: "cable" }) },
  );
const signedInAt = (iso: string) =>
  mocks.auth.mockResolvedValue({ user: { id: "buyer" }, authAt: Math.floor(Date.parse(iso) / 1000) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: CUTOFF });
  mocks.product.mockResolvedValue({ id: "p1" });
  mocks.create.mockResolvedValue({ id: "r1", rating: 5 });
});

it("refuses a session issued before the revocation cutoff", async () => {
  signedInAt("2026-12-09T11:59:59.000Z");
  expect((await post()).status).toBe(401);
  expect(mocks.create).not.toHaveBeenCalled();
});

it("accepts an unrevoked session", async () => {
  signedInAt("2026-12-09T12:00:01.000Z");
  expect((await post()).status).toBe(201);
});
