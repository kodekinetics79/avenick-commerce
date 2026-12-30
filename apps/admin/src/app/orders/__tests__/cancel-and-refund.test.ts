import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ cancelAndRefund: vi.fn(), authorize: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.authorize }));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
vi.mock("@avenick/utils", () => ({ RECORD_ID: /^order-\d+$/ }));
vi.mock("@avenick/database", () => ({
  ADMIN_ADVANCE_TARGETS: [],
  OrderStatus: { CONFIRMED: "CONFIRMED" },
  ShipmentFulfillmentRequiredError: class extends Error {},
  adminAdvanceOrder: vi.fn(), adminCancelOrder: vi.fn(), addOrderInternalNote: vi.fn(),
  adminCancelAndRefundOrder: mocks.cancelAndRefund,
  describeAdminFailure: (error: Error) => error.message,
}));

import { cancelAndRefundOrderAction } from "../actions";

const input = { orderId: "order-1", expectedFrom: "CONFIRMED", refundReference: " BANK-991 ", reason: "Seller cannot supply" };

describe("admin cancel and refund action", () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.authorize.mockResolvedValue({ userId: "admin" }); });

  it("needs a refund reference and a reason before the service is called", async () => {
    expect(await cancelAndRefundOrderAction({ ...input, refundReference: " " }))
      .toEqual({ ok: false, error: "refundReferenceRequired", field: "refundReference" });
    expect(await cancelAndRefundOrderAction({ ...input, reason: "" }))
      .toEqual({ ok: false, error: "reasonRequired", field: "reason" });
    expect(mocks.cancelAndRefund).not.toHaveBeenCalled();
  });

  it("passes the signed-in admin as the actor and refreshes the order", async () => {
    mocks.cancelAndRefund.mockResolvedValue({ amount: "105.00", currency: "AED", replay: false });
    expect(await cancelAndRefundOrderAction(input)).toEqual({ ok: true, message: "cancelledAndRefunded" });
    expect(mocks.cancelAndRefund).toHaveBeenCalledWith({
      orderId: "order-1", actorId: "admin", expectedFrom: "CONFIRMED", refundReference: "BANK-991", reason: "Seller cannot supply",
    });
    expect(mocks.revalidate).toHaveBeenCalledWith("/orders/order-1");
  });

  it("reports a refusal instead of throwing", async () => {
    mocks.cancelAndRefund.mockRejectedValue(new Error("This order has delivered items"));
    expect(await cancelAndRefundOrderAction(input)).toEqual({ ok: false, error: "This order has delivered items" });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
