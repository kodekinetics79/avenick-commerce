import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  company: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
  existing: vi.fn(),
  create: vi.fn(),
  payment: vi.fn(),
  rate: vi.fn(),
}));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: mocks.company }));
vi.mock("@avenick/database", () => ({
  db: {
    user: { findUnique: mocks.user },
    order: { findMany: mocks.list, findFirst: mocks.detail, findUnique: mocks.existing },
  },
  assertGenericCheckoutHasNoPurchaseOrder: vi.fn(),
  secureCreateOrder: mocks.create,
  finalizeInternalOrderPayment: mocks.payment,
}));
vi.mock("@avenick/database/commerce-governance", () => ({
  assertMatchingIdempotencyFingerprint: vi.fn(),
  canonicalOrderRequest: () => "fingerprint",
}));
vi.mock("@avenick/auth/rate-limit", () => ({
  RATE_LIMITS: { orderCreate: {} },
  checkRateLimit: mocks.rate,
  readJsonBodyLimited: (req: Request) => req.json(),
  requestBodyErrorStatus: () => null,
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
import { GET, POST } from "../route";
import { GET as detail } from "../[id]/route";
const cutoff = new Date("2026-12-26T12:00:00Z");
const at = cutoff.getTime() / 1000;
const row = { role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: cutoff };
const order = {
  id: "order",
  orderNumber: "ORD-1",
  total: 10,
  discountAmount: 0,
  vatAmount: 0,
  currency: "AED",
  paymentMethod: "BANK_TRANSFER",
  requestFingerprint: "fingerprint",
};
const handlers = {
  list: () => GET(new NextRequest("https://test/api/orders")),
  detail: () =>
    detail(new NextRequest("https://test/api/orders/order"), {
      params: Promise.resolve({ id: "order" }),
    }),
  create: () =>
    POST(
      new NextRequest("https://test/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "retry" },
        body: JSON.stringify({
          items: [{ productId: "product", quantity: 1 }],
          shippingAddress: { label: "Home", line1: "123 Main St", city: "Dubai", country: "AE" },
          paymentMethod: "BANK_TRANSFER",
          currency: "AED",
        }),
      }),
    ),
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue(row);
  mocks.company.mockResolvedValue(null);
  mocks.list.mockResolvedValue([]);
  mocks.detail.mockResolvedValue(order);
  mocks.existing.mockResolvedValue(null);
  mocks.create.mockResolvedValue(order);
  mocks.rate.mockResolvedValue({ ok: true });
});
describe.each(Object.entries(handlers))("legacy orders %s", (_name, run) => {
  it.each([at - 1, undefined])(
    "refuses revoked or undated sessions (authAt=%s) before reading or writing orders",
    async (authAt) => {
      mocks.auth.mockResolvedValue({ user: { id: "buyer" }, authAt });
      const response = await run();
      expect(response.status).toBe(401);
      for (const call of [
        mocks.list,
        mocks.detail,
        mocks.existing,
        mocks.create,
        mocks.payment,
        mocks.company,
      ])
        expect(call).not.toHaveBeenCalled();
    },
  );
  it.each(["fresh", "no-cutoff"])("preserves %s access", async (kind) => {
    mocks.auth.mockResolvedValue({
      user: { id: "buyer" },
      ...(kind === "fresh" ? { authAt: at + 1 } : {}),
    });
    if (kind === "no-cutoff") mocks.user.mockResolvedValue({ ...row, sessionsValidAfter: null });
    expect((await run()).status).toBe(200);
    expect(mocks.user).toHaveBeenCalledWith({
      where: { id: "buyer" },
      select: expect.objectContaining({ sessionsValidAfter: true }),
    });
  });
});
it("refuses an idempotent checkout retry before payment repair", async () => {
  mocks.auth.mockResolvedValue({ user: { id: "buyer" }, authAt: at - 1 });
  mocks.existing.mockResolvedValue(order);
  expect((await handlers.create()).status).toBe(401);
  expect(mocks.existing).not.toHaveBeenCalled();
  expect(mocks.payment).not.toHaveBeenCalled();
});
