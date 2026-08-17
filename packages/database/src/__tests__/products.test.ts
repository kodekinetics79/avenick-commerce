import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildCatalogPriceWhere, buildInStockCatalogSqlWhere, buildProductListWhere } from "../services/products";

describe("buildProductListWhere", () => {
  it("filters on the active quantity-one B2C AED price", () => {
    const where = buildProductListWhere({ b2c: true, minPrice: 50, maxPrice: 200 });

    expect(where).toMatchObject({
      deletedAt: null,
      isB2CEnabled: true,
      prices: {
        some: {
          isActive: true,
          currency: "AED",
          type: "B2C",
          minQty: { lte: 1 },
          AND: [
            { OR: [{ maxQty: null }, { maxQty: { gte: 1 } }] },
            { price: { gte: 50, lt: 200 } },
          ],
        },
      },
    });
  });

  it("supports an open-ended upper range", () => {
    const where = buildProductListWhere({ b2c: true, minPrice: 500 });

    expect(where.prices).toMatchObject({
      some: { AND: expect.arrayContaining([{ price: { gte: 500 } }]) },
    });
  });

  it("does not constrain prices unless a range was requested", () => {
    const where = buildProductListWhere({ b2c: true });

    expect(where).not.toHaveProperty("prices");
  });

  it("uses the identical predicate for the returned display price", () => {
    const params = { b2c: true, currency: "AED" as const, minPrice: 50, maxPrice: 200 };
    const where = buildProductListWhere(params);

    expect(where.prices).toEqual({ some: buildCatalogPriceWhere(params) });
  });

  it("keeps currencies and sales channels isolated", () => {
    expect(buildCatalogPriceWhere({ b2c: true, currency: "AED" })).toMatchObject({ type: "B2C", currency: "AED" });
    expect(buildCatalogPriceWhere({ b2b: true, currency: "SAR" })).toMatchObject({ type: "B2B", currency: "SAR" });
  });
});

describe("buildInStockCatalogSqlWhere", () => {
  it("keeps availability aggregation and catalog predicates inside PostgreSQL", () => {
    const clause = buildInStockCatalogSqlWhere({
      b2c: true,
      categorySlug: "safety-ppe",
      search: "helmet",
      minPrice: 50,
      maxPrice: 200,
    });
    const sql = clause.sql.replace(/\s+/g, " ");

    expect(sql).toContain('SUM(stock.qty - stock."reservedQty")');
    expect(sql).toContain('stock."productId" = p.id AND stock."variantId" IS NULL');
    expect(sql).toContain('variant."productId" = p.id AND variant."isActive" = true');
    expect(sql).toContain('EXISTS ( SELECT 1 FROM "Category"');
    expect(sql).toContain('EXISTS ( SELECT 1 FROM "ProductPrice"');
    expect(sql).toContain('pp.price >= ?');
    expect(sql).toContain('pp.price < ?');
    expect(clause.values).toEqual(expect.arrayContaining(["safety-ppe", "%helmet%", "AED", "B2C", 50, 200]));
  });

  it("uses aggregate availability so reserved-only rows fail and variant rows participate", () => {
    const sql = buildInStockCatalogSqlWhere({ inStock: true }).sql.replace(/\s+/g, " ");

    expect(sql).toContain('COALESCE(( SELECT SUM(stock.qty - stock."reservedQty")');
    expect(sql).toContain('LEFT JOIN "ProductVariant" variant');
    expect(sql).toContain('stock."variantId" IS NULL');
    expect(sql).toContain('), 0) > 0');
  });
});

describe("catalog display-price database invariant", () => {
  it("rejects overlapping active quantity-one product and variant prices", () => {
    const sql = readFileSync(
      resolve(__dirname, "../../prisma/migrations/20260730234500_enforce_catalog_display_price_uniqueness/migration.sql"),
      "utf8",
    );

    expect(sql).toContain('CREATE UNIQUE INDEX "ProductPrice_active_unit_product_channel_currency_key"');
    expect(sql).toContain('CREATE UNIQUE INDEX "ProductPrice_active_unit_variant_channel_currency_key"');
    expect(sql.match(/"minQty" <= 1/g)).toHaveLength(4);
    expect(sql.match(/"maxQty" IS NULL OR "maxQty" >= 1/g)).toHaveLength(4);
  });
});
