import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ create: vi.fn(), logError: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: async () => ({ user: { id: "buyer" } }) }));
vi.mock("@/lib/durable-session", () => ({ hasDurableCustomerSession: async () => true }));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.logError, info: vi.fn(), warn: vi.fn() } }));
vi.mock("@avenick/database", async (original) => ({
  ...(await original<typeof import("@avenick/database")>()),
  secureCreateOrder: mocks.create,
  finalizeInternalOrderPayment: vi.fn(),
}));

import { ShippingZoneUnavailableError } from "@avenick/database";
import { POST } from "../route";

const post = () =>
  POST(
    new NextRequest("https://customer.test/api/orders", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "p1", quantity: 1 }],
        shippingAddress: { label: "Office", line1: "1 Street", city: "Riyadh", country: "SA" },
        paymentMethod: "BANK_TRANSFER",
        currency: "SAR",
      }),
    }),
  );

beforeEach(() => vi.clearAllMocks());

describe("POST /api/orders error exposure", () => {
  // Each contains a word the old keyword pattern treated as a business refusal.
  it.each([
    "Invalid `db.productPrice.findMany()` invocation: connection to db.internal:5432 refused",
    'duplicate key value violates unique constraint "payment_orderId_key"',
    "postgres://secret@example.test failed for account lookup",
    "Cannot read properties of undefined (reading 'quantity')",
  ])("hides and logs an internal error: %s", async (message) => {
    mocks.create.mockRejectedValue(new Error(message));
    const response = await post();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ success: false, error: "Failed to create order" });
    expect(mocks.logError).toHaveBeenCalled();
  });

  it.each([
    'Insufficient stock for "Cable" (0 available, 1 requested)',
    'Insufficient stock for "Cable" (reserved by a concurrent order)',
    'Minimum order quantity for "Cable" is 10',
    'No active B2C price for "Cable" in SAR',
    'Select a product variant for "Cable"',
    "Product p1 is unavailable",
    "Coupon code is invalid or inactive",
    "Customer account is not active",
    "Idempotency-Key was already used for a different request",
    'VAT rate mismatch for "Cable": the price row is configured at 5% but the statutory rate in SA is 15% (jurisdiction from SHIPPING_DESTINATION). Correct the price row before this order can be placed.',
  ])("passes a known business refusal through: %s", async (message) => {
    mocks.create.mockRejectedValue(new Error(message));
    const response = await post();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ success: false, error: message });
  });

  it("passes a shipping refusal through", async () => {
    mocks.create.mockRejectedValue(new ShippingZoneUnavailableError("SA"));
    expect((await post()).status).toBe(409);
  });
});
