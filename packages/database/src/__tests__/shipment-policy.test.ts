import { describe, expect, it } from "vitest";
import { canAdvanceShipment } from "../services/shipment-policy";

describe("shipment event eligibility", () => {
  it("allows pickup to atomically advance unshipped lines and requires shipped lines for transit", () => {
    expect(canAdvanceShipment("PICKED_UP", "CONFIRMED", ["PROCESSING"])).toBe(true);
    expect(canAdvanceShipment("PICKED_UP", "CONFIRMED", ["SHIPPED"])).toBe(true);
    expect(canAdvanceShipment("IN_TRANSIT", "PROCESSING", ["SHIPPED", "PROCESSING"])).toBe(false);
  });
  it("allows delivery only from out-for-delivery or already delivered lines", () => {
    expect(canAdvanceShipment("DELIVERED", "SHIPPED", ["DELIVERED", "SHIPPED"])).toBe(false);
    expect(canAdvanceShipment("DELIVERED", "PROCESSING", ["DELIVERED"])).toBe(true);
  });
  it("fails closed for closed orders, unknown states, and missing lines", () => {
    expect(canAdvanceShipment("DELIVERED", "CANCELLED", ["DELIVERED"])).toBe(false);
    expect(canAdvanceShipment("DELIVERED", "SHIPPED", [])).toBe(false);
    expect(canAdvanceShipment("UNKNOWN", "SHIPPED", ["SHIPPED"])).toBe(false);
    expect(canAdvanceShipment("DELIVERED", "SHIPPED", ["RETURNED"])).toBe(false);
  });
});
