import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), create: vi.fn(), update: vi.fn(), advance: vi.fn(), revalidate: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireSellerActionPermission: mocks.authorize }));
vi.mock("@avenick/database", () => ({ createSellerShipment: mocks.create, updateSellerShipmentDetails: mocks.update, advanceSellerShipment: mocks.advance }));
vi.mock("@avenick/utils", () => ({ isRecordId: () => true }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { advanceShipment, createShipment, updateShipmentDetails } from "../actions";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ seller: { id: "seller-1" }, userId: "user-1" });
});

describe("shipment form actions", () => {
  it("rechecks seller permission and prevents a denied mutation", async () => {
    mocks.authorize.mockRejectedValue(new Error("Seller permission required: shipments.manage"));
    expect(await advanceShipment("shipment-1", "PENDING", {}, new FormData())).toEqual({ error: "permission" });
    expect(mocks.advance).not.toHaveBeenCalled();
  });
  it("reports concurrent changes without exposing details", async () => {
    mocks.advance.mockRejectedValue(new Error("Shipment has changed; refresh and try again"));
    expect(await advanceShipment("shipment-1", "PENDING", {}, new FormData())).toEqual({ error: "changed" });
    expect(mocks.advance).toHaveBeenCalledWith({ id: "shipment-1", expectedStatus: "PENDING", sellerId: "seller-1", actorId: "user-1", occurredAt: undefined });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("returns only after an atomic fulfillment update without suspending the active form", async () => {
    mocks.advance.mockResolvedValue("order-1");
    expect(await advanceShipment("shipment-1", "PENDING", {}, new FormData())).toEqual({ saved: true });
    expect(mocks.revalidate).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
  it("returns a committed edit result for the client to reload version-bound data", async () => {
    mocks.update.mockResolvedValue(undefined);
    const form = new FormData(); form.set("carrier", "Carrier"); form.set("trackingNumber", "Updated");
    expect(await updateShipmentDetails("shipment-1", null, null, "date", {}, form)).toEqual({ saved: true });
    expect(mocks.revalidate).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
  it("does not leak unknown failures or swallow sign-in redirects", async () => {
    const form = new FormData(); form.set("carrier", ""); form.set("trackingNumber", "");
    mocks.create.mockRejectedValue(new Error("sensitive database details"));
    expect(await createShipment("order-1", {}, form)).toEqual({ error: "unknown" });
    const redirect = new Error("NEXT_REDIRECT");
    mocks.authorize.mockRejectedValue(redirect);
    await expect(updateShipmentDetails("shipment-1", null, null, "date", {}, form)).rejects.toBe(redirect);
  });
});
