import { describe, expect, it } from "vitest";
import { canAdvanceShipment } from "../services/shipment-policy";

describe("shipment event eligibility", () => {
  it("requires shipped seller lines before pickup or transit", () => {
    expect(canAdvanceShipment("PICKED_UP", "CONFIRMED", ["PROCESSING"])).toBe(false);
    expect(canAdvanceShipment("PICKED_UP", "CONFIRMED", ["SHIPPED"])).toBe(true);
    expect(canAdvanceShipment("IN_TRANSIT", "PROCESSING", ["SHIPPED", "PROCESSING"])).toBe(false);
  });
  it("cannot report delivery ahead of any seller line", () => {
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
