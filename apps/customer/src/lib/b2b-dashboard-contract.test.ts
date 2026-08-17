import { describe, expect, it } from "vitest";
import { toDashboardReorderItem } from "./b2b-dashboard-contract";

describe("B2B dashboard public contract", () => {
  it("allowlists reorder fields and strips internal commerce identifiers and prices", () => {
    const result = toDashboardReorderItem({
      id: "item_1",
      nameEn: "Helmet",
      nameAr: "خوذة",
      quantity: 4,
      sku: "PPE-1",
      product: { slug: "helmet", status: "ACTIVE" },
    });

    expect(Object.keys(result)).toEqual(["id", "nameEn", "nameAr", "quantity", "sku", "product"]);
    expect(Object.keys(result.product ?? {})).toEqual(["slug", "status"]);
  });
});
