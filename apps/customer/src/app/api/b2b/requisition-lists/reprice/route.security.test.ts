import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ products: vi.fn(), logError: vi.fn() }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: async () => ({ company: { country: "SA" } }) }));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.logError, info: vi.fn(), warn: vi.fn() } }));
vi.mock("@avenick/database", () => ({ db: { product: { findMany: mocks.products } } }));

import { POST } from "./route";

const post = () =>
  POST(
    new Request("https://customer.test/api/b2b/requisition-lists/reprice", {
      method: "POST",
      body: JSON.stringify({ items: [{ productId: "p1", quantity: 2 }] }),
    }),
  );
const product = {
  id: "p1", nameEn: "Cable", status: "ACTIVE", isB2BEnabled: true, moq: 1, prices: [], variants: [],
  inventory: [{ qty: 10, reservedQty: 0 }], seller: { id: "s1", status: "ACTIVE", deletedAt: null, user: { status: "ACTIVE", deletedAt: null } },
};

beforeEach(() => vi.clearAllMocks());

it("hides and logs an unexpected error", async () => {
  mocks.products.mockResolvedValue([{ ...product, inventory: null }]);
  const response = await post();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ success: false, error: "Unable to reprice requisition" });
  expect(mocks.logError).toHaveBeenCalled();
});

it.each([
  [{ ...product, status: "DRAFT" }, "A requisition product is no longer available for B2B ordering"],
  [{ ...product, variants: [{ id: "v1" }] }, 'Select a variant for "Cable" before reordering'],
  [product, 'No active B2B SAR price for "Cable"'],
])("passes a known business refusal through", async (row, error) => {
  mocks.products.mockResolvedValue([row]);
  const response = await post();
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ success: false, error });
});
