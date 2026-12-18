import { describe, expect, it } from "vitest";
import { shipmentFormError } from "../form-state";

describe("seller shipment feedback", () => {
  it("gives sellers an actionable category for stale and ineligible work", () => {
    expect(shipmentFormError(new Error("Shipment details have changed; refresh and try again"))).toBe("changed");
    expect(shipmentFormError(new Error("A shipment already exists for this seller and order"))).toBe("changed");
    expect(shipmentFormError(new Error("Advance order fulfillment before recording this shipment status"))).toBe("ineligible");
    expect(shipmentFormError(new Error("Shipment details can only be updated before pickup on an active order"))).toBe("ineligible");
    expect(shipmentFormError(new Error("Current seller permission required: shipments.manage"))).toBe("permission");
  });
  it("does not return raw internal error details", () => {
    expect(shipmentFormError(new Error("database connection string is secret"))).toBe("unknown");
    expect(shipmentFormError(null)).toBe("unknown");
  });
});
