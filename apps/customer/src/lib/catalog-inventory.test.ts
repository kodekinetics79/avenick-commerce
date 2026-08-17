import { describe, expect, it } from "vitest";
import { catalogAvailableQty } from "./catalog-inventory";

describe("catalogAvailableQty", () => {
  it.each([
    ["direct-only stock", { inventory: [{ qty: 5, reservedQty: 2 }] }, 3],
    ["variant-only stock", { variants: [{ inventory: [{ qty: 4, reservedQty: 1 }] }] }, 3],
    ["variant stock carrying both database ids is represented once", { inventory: [], variants: [{ inventory: [{ qty: 4, reservedQty: 1 }] }] }, 3],
    ["fully reserved stock", { inventory: [{ qty: 3, reservedQty: 3 }] }, 0],
    ["mixed direct and variant stock", { inventory: [{ qty: 2, reservedQty: 1 }], variants: [{ inventory: [{ qty: 5, reservedQty: 2 }] }] }, 4],
    ["no active variant rows returned", { inventory: [] }, 0],
  ])("calculates %s", (_label, product, expected) => {
    expect(catalogAvailableQty(product)).toBe(expected);
  });
});
