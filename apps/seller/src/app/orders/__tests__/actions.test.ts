import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class ShipmentFulfillmentRequiredError extends Error {}
  return { ShipmentFulfillmentRequiredError, authorize: vi.fn(), findMany: vi.fn(), advance: vi.fn(), revalidate: vi.fn() };
});
vi.mock("@/lib/auth", () => ({ requireSellerActionPermission: mocks.authorize }));
vi.mock("@avenick/database", () => ({
  db: { order: { findMany: mocks.findMany } },
  advanceSellerOrderItems: mocks.advance,
  ShipmentFulfillmentRequiredError: mocks.ShipmentFulfillmentRequiredError,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import { bulkUpdateOrderStatus } from "../actions";

describe("bulk fulfillment feedback", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authorize.mockResolvedValue({ seller: { id: "seller", businessNameEn: "Seller" }, userId: "actor" });
  });
  it("reports shipment-blocked orders separately from successful advances", async () => {
    mocks.findMany.mockResolvedValue([{ id: "order-a" }, { id: "order-b" }]);
    mocks.advance.mockRejectedValueOnce(new mocks.ShipmentFulfillmentRequiredError()).mockResolvedValueOnce({});
    expect(await bulkUpdateOrderStatus(["order-a", "order-b"], "SHIPPED")).toEqual({ count: 1, shipmentBlocked: 1 });
    expect(mocks.revalidate).toHaveBeenCalledWith("/orders");
  });
});
