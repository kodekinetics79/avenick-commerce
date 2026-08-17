import { describe, expect, it } from "vitest";
import { catalogHref, legacySearchHref, normalizeCatalogState, paginationItems, toCatalogApiQuery } from "./catalog-state";

describe("catalog state", () => {
  it("keeps only supported canonical state", () => {
    expect(normalizeCatalogState({ search: "  خوذة & helmet  ", sort: "price_asc", page: "0", inStock: "true" })).toEqual({
      search: "خوذة & helmet",
      category: undefined,
      inStock: undefined,
      minPrice: undefined,
      maxPrice: undefined,
      sort: undefined,
      page: undefined,
    });
  });

  it("preserves unrelated filters and resets page on a facet change", () => {
    const href = catalogHref({ search: "safety & PPE", category: "safety-ppe", inStock: "1", page: "8" }, { minPrice: "50", maxPrice: "200" });
    expect(href).toBe("/products?search=safety+%26+PPE&category=safety-ppe&inStock=1&minPrice=50&maxPrice=200");
  });

  it("preserves state for page-only navigation", () => {
    expect(catalogHref({ category: "office", sort: "name_asc" }, { page: "3" })).toBe("/products?category=office&sort=name_asc&page=3");
  });

  it("maps canonical state to the backend contract", () => {
    expect(toCatalogApiQuery({ search: "قفازات", category: "safety", inStock: "1", minPrice: "50", maxPrice: "200", sort: "name_asc", page: "2" })).toBe(
      "page=2&limit=24&b2c=true&search=%D9%82%D9%81%D8%A7%D8%B2%D8%A7%D8%AA&categorySlug=safety&inStock=true&minPrice=50&maxPrice=200&sort=name_asc",
    );
  });

  it("handles duplicate params and rejects ranges the API would reject", () => {
    expect(normalizeCatalogState({ search: ["helmet", "ignored"], page: ["8", "9"] })).toMatchObject({ search: "helmet", page: "8" });
    expect(normalizeCatalogState({ minPrice: "500", maxPrice: "50" })).toMatchObject({ minPrice: undefined, maxPrice: undefined });
    expect(normalizeCatalogState({ maxPrice: "0" }).maxPrice).toBeUndefined();
    expect(normalizeCatalogState({ minPrice: "1000000001" }).minPrice).toBeUndefined();
  });

  it("canonicalizes hostile and duplicate legacy search values without throwing", () => {
    expect(legacySearchHref(["  خوذة & helmet + 100%  ", "ignored"])).toBe(
      "/products?search=%D8%AE%D9%88%D8%B0%D8%A9+%26+helmet+%2B+100%25",
    );
    expect(legacySearchHref("x".repeat(250))).toBe(`/products?search=${"x".repeat(200)}`);
    expect(legacySearchHref("   ")).toBeUndefined();
  });

  it.each([
    [1, 12, [1, 2, "ellipsis-end", 12]],
    [7, 12, [1, "ellipsis-start", 6, 7, 8, "ellipsis-end", 12]],
    [8, 12, [1, "ellipsis-start", 7, 8, 9, "ellipsis-end", 12]],
    [12, 12, [1, "ellipsis-start", 11, 12]],
  ])("builds an accessible page window for page %s", (current, total, expected) => {
    expect(paginationItems(current as number, total as number)).toEqual(expected);
  });
});
