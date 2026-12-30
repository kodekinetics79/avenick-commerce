import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";

const row = vi.hoisted(() => ({
  id: "cmseller00000000000000001",
  businessNameEn: "Seller",
  bankDetails: { iban: "must-not-leak" },
  user: { email: "s@b.test", passwordHash: "hash" },
}));
vi.mock("@/lib/auth", () => ({ getCurrentAdmin: async () => ({ id: "admin" }) }));
vi.mock("@avenick/database", () => ({
  db: {
    sellerProfile: { findMany: async () => [row], findUnique: async () => row },
    productReview: { aggregate: async () => ({ _avg: { rating: null }, _count: { _all: 0 } }) },
  },
  computeSellerPerformanceScore: async () => null,
  PUBLIC_PRODUCT_REVIEW_WHERE: {},
}));

import { GET as list } from "./route";
import { GET as detail } from "./[id]/route";

it.each([
  ["list", () => list(new NextRequest("https://admin.test/api/admin/sellers"))],
  ["detail", () => detail(new NextRequest("https://admin.test/x"), { params: Promise.resolve({ id: row.id }) })],
])("never returns bank details from the seller %s", async (_name, call) => {
  const response = await call();
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain("Seller");
  expect(body).not.toContain("bankDetails");
  expect(body).not.toContain("must-not-leak");
});
