import { describe, expect, it } from "vitest";
import { DEMO_BID_SOURCE_QUOTE_PRODUCTS } from "../services/demo-quote-supplier-selection";

describe("demo supplier selection", () => {
  it("publishes one reviewed quote candidate in every selected category", () => {
    expect(DEMO_BID_SOURCE_QUOTE_PRODUCTS.map((row) => row.family)).toEqual([
      "Batteries & Power",
      "Filtration & Water Treatment",
      "Instrumentation & Sensors",
      "Valves & Flow Control",
      "Test & Measurement",
      "Mechanical Parts",
      "Electrical & Automation",
    ]);
    expect(new Set(DEMO_BID_SOURCE_QUOTE_PRODUCTS.map((row) => row.sku)).size).toBe(DEMO_BID_SOURCE_QUOTE_PRODUCTS.length);
    expect(new Set(DEMO_BID_SOURCE_QUOTE_PRODUCTS.map((row) => `${row.manufacturer}:${row.partNumber}`)).size).toBe(DEMO_BID_SOURCE_QUOTE_PRODUCTS.length);
  });

  it("keeps every row quote-only with no invented price, stock or consumer channel", () => {
    for (const row of DEMO_BID_SOURCE_QUOTE_PRODUCTS) {
      expect(row.description.length).toBeGreaterThan(30);
      expect(row.nameAr.trim().length).toBeGreaterThan(0);
      expect(row.unitPriceSAR).toBeNull();
      expect(row.stockAvailable).toBeNull();
      expect(row.isB2CEnabled).toBe(false);
      expect(row.sku.startsWith("DEMO-QUOTE-")).toBe(true);
    }
  });
});
