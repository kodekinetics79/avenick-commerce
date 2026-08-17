import { describe, expect, it } from "vitest";
import { parseCatalogQuery } from "./catalog-query";

const parse = (query: string) => parseCatalogQuery(new URLSearchParams(query));

describe("parseCatalogQuery", () => {
  it("applies safe defaults and accepts two-decimal half-open ranges", () => {
    expect(parse("minPrice=49.99&maxPrice=50.00")).toEqual({
      ok: true,
      page: 1,
      limit: 24,
      minPrice: 49.99,
      maxPrice: 50,
      search: undefined,
    });
  });

  it.each([
    "page=0",
    "page=1.5",
    "page=10001",
    "limit=0",
    "limit=101",
    "minPrice=-1",
    "minPrice=1.001",
    "minPrice=1e3",
    "minPrice=200&maxPrice=200",
    "minPrice=201&maxPrice=200",
    "maxPrice=0",
    "maxPrice=1000000001",
  ])("rejects unsafe or non-canonical query: %s", (query) => {
    expect(parse(query).ok).toBe(false);
  });

  it("trims and bounds search input", () => {
    expect(parse("search=%20helmet%20")).toMatchObject({ ok: true, search: "helmet" });
    expect(parse(`search=${"x".repeat(201)}`).ok).toBe(false);
  });
});
