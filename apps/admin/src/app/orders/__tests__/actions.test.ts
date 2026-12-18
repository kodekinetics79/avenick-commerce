import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class ShipmentFulfillmentRequiredError extends Error {}
  return { ShipmentFulfillmentRequiredError, advance: vi.fn(), authorize: vi.fn(), revalidate: vi.fn() };
});
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.authorize }));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
vi.mock("@avenick/utils", () => ({ RECORD_ID: /^order-\d+$/ }));
vi.mock("@avenick/database", () => ({
  ADMIN_ADVANCE_TARGETS: ["PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"],
  OrderStatus: { CONFIRMED: "CONFIRMED", SHIPPED: "SHIPPED" },
  ShipmentFulfillmentRequiredError: mocks.ShipmentFulfillmentRequiredError,
  adminAdvanceOrder: mocks.advance,
  adminCancelOrder: vi.fn(), addOrderInternalNote: vi.fn(), describeAdminFailure: vi.fn(),
}));

import { advanceOrderAction } from "../actions";

describe("admin order shipment guard", () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.authorize.mockResolvedValue({ userId: "admin" }); });
  it("returns the localized action message when a shipment blocks advancement", async () => {
    mocks.advance.mockRejectedValue(new mocks.ShipmentFulfillmentRequiredError());
    expect(await advanceOrderAction({ orderId: "order-1", expectedFrom: "CONFIRMED", to: "SHIPPED" }))
      .toEqual({ ok: false, error: "shipmentBlocked" });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
