import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimitStore } from "@avenick/auth/rate-limit";
import { NextRequest } from "next/server";
import { db, lockUserCommerceRows, Prisma, secureCreateOrder } from "@avenick/database";

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { GET as getSellerOrders } from "@/app/api/seller/orders/route";
import { importProductsCsv, updateProduct } from "@/app/products/actions";
import { integrationSuite, integrationDbEnabled } from "@avenick/database/testing";

const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const created = { users: [] as string[], sellers: [] as string[], products: [] as string[] };
let categoryId = "";
let orderId = "";
let buyerId = "";
let fulfillmentStaffId = "";
let catalogStaffId = "";
let sellerAOwnerId = "";
let sellerBOwnerId = "";
let sellerAId = "";
let sellerBId = "";
let productASku = "";
let productAId = "";
let stockId = "";
let locationId = "";
let warehouseId = "";

function sessionFor(userId: string) {
  authMock.mockResolvedValue({ user: { id: userId } });
}

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  const [buyer, ownerA, staffFulfillment, staffCatalog, ownerB] = await Promise.all([
    db.user.create({ data: { email: `api-buyer-${stamp}@example.test`, firstName: "API", lastName: "Buyer", role: "CONSUMER", status: "ACTIVE" } }),
    db.user.create({ data: { email: `api-seller-a-owner-${stamp}@example.test`, firstName: "Seller A", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } }),
    db.user.create({ data: { email: `api-seller-a-fulfillment-${stamp}@example.test`, firstName: "Seller A", lastName: "Fulfillment", role: "SELLER_STAFF", status: "ACTIVE" } }),
    db.user.create({ data: { email: `api-seller-a-catalog-${stamp}@example.test`, firstName: "Seller A", lastName: "Catalog", role: "SELLER_STAFF", status: "ACTIVE" } }),
    db.user.create({ data: { email: `api-seller-b-owner-${stamp}@example.test`, firstName: "Seller B", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } }),
  ]);
  created.users.push(buyer.id, ownerA.id, staffFulfillment.id, staffCatalog.id, ownerB.id);
  buyerId = buyer.id;
  fulfillmentStaffId = staffFulfillment.id;
  catalogStaffId = staffCatalog.id;
  sellerAOwnerId = ownerA.id;
  sellerBOwnerId = ownerB.id;

  const [sellerA, sellerB] = await Promise.all([
    db.sellerProfile.create({ data: { userId: ownerA.id, businessNameEn: `API Seller A ${stamp}`, crNumber: `API-A-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } }),
    db.sellerProfile.create({ data: { userId: ownerB.id, businessNameEn: `API Seller B ${stamp}`, crNumber: `API-B-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } }),
  ]);
  created.sellers.push(sellerA.id, sellerB.id);
  sellerAId = sellerA.id;
  sellerBId = sellerB.id;
  await Promise.all([
    db.sellerMembership.create({ data: { userId: staffFulfillment.id, sellerId: sellerA.id, title: "Fulfillment specialist", permissions: ["orders.view", "orders.fulfill"], isActive: true } }),
    db.sellerMembership.create({ data: { userId: staffCatalog.id, sellerId: sellerA.id, title: "Catalog specialist", permissions: ["catalog.view", "catalog.manage"], isActive: true } }),
  ]);

  const category = await db.category.create({ data: { nameEn: `API ${stamp}`, nameAr: `API ${stamp}`, slug: `api-${stamp}` } });
  categoryId = category.id;
  const [productA, productB] = await Promise.all([
    db.product.create({ data: { sellerId: sellerA.id, categoryId, sku: `API-A-${stamp}`, slug: `api-a-${stamp}`, nameEn: "Seller A line", nameAr: "Seller A line", status: "ACTIVE", isB2CEnabled: true } }),
    db.product.create({ data: { sellerId: sellerB.id, categoryId, sku: `API-B-${stamp}`, slug: `api-b-${stamp}`, nameEn: "Seller B line", nameAr: "Seller B line", status: "ACTIVE" } }),
  ]);
  created.products.push(productA.id, productB.id);
  productAId = productA.id;
  productASku = productA.sku;
  const warehouse = await db.warehouse.create({ data: {
    sellerId: sellerA.id, nameEn: `API Warehouse ${stamp}`, type: "SELLER", country: "AE", city: "Dubai",
  } });
  warehouseId = warehouse.id;
  const location = await db.inventoryLocation.create({ data: { warehouseId: warehouse.id, code: "MAIN" } });
  locationId = location.id;
  const stock = await db.inventoryStock.create({ data: {
    productId: productA.id, locationId: location.id, qty: 10, reservedQty: 4,
  } });
  stockId = stock.id;
  const order = await db.order.create({ data: {
    orderNumber: `API-JOURNEY-${stamp}`, userId: buyer.id, type: "B2C", status: "CONFIRMED", currency: "AED",
    subtotal: 300, vatAmount: 15, total: 315, shippingAddress: { line1: "Test", city: "Dubai", country: "AE" },
    items: { create: [
      { productId: productA.id, sellerId: sellerA.id, sku: productA.sku, nameEn: productA.nameEn, nameAr: productA.nameAr, quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "CONFIRMED" },
      { productId: productB.id, sellerId: sellerB.id, sku: productB.sku, nameEn: productB.nameEn, nameAr: productB.nameAr, quantity: 1, unitPrice: 200, vatAmount: 10, total: 210, status: "CONFIRMED" },
    ] },
  } });
  orderId = order.id;
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  if (orderId) await db.order.deleteMany({ where: { id: orderId } });
  if (stockId) await db.inventoryStock.deleteMany({ where: { id: stockId } });
  if (locationId) await db.inventoryLocation.deleteMany({ where: { id: locationId } });
  if (warehouseId) await db.warehouse.deleteMany({ where: { id: warehouseId } });
  await db.product.deleteMany({ where: { id: { in: created.products } } });
  if (categoryId) await db.category.deleteMany({ where: { id: categoryId } });
  await db.sellerProfile.deleteMany({ where: { id: { in: created.sellers } } });
  await db.user.deleteMany({ where: { id: { in: created.users } } });
});

integrationSuite()("seeded-role marketplace API journey", () => {
  beforeEach(() => {
    const buckets = new Map<string, { count: number; resetAt: number }>();
    setRateLimitStore({
      async incr(key, windowMs) {
        const now = Date.now();
        const bucket = buckets.get(key);
        if (!bucket || bucket.resetAt <= now) {
          const fresh = { count: 1, resetAt: now + windowMs };
          buckets.set(key, fresh);
          return fresh;
        }
        bucket.count++;
        return bucket;
      },
    });
  });

  async function productEditPayload(overrides: Record<string, unknown> = {}) {
    return {
      updatedAtAsLoaded: (await db.product.findUniqueOrThrow({ where: { id: productAId } })).updatedAt.toISOString(),
      sku: productASku,
      nameEn: "Seller A line",
      nameAr: "Seller A line",
      descriptionEn: "",
      descriptionAr: "",
      categoryId,
      brandId: null,
      origin: null,
      isB2CEnabled: true,
      isB2BEnabled: false,
      moq: 1,
      tags: [],
      images: [],
      ...overrides,
    };
  }

  async function setCatalogPermissions(permissions: string[]) {
    return db.$transaction(async (tx) => {
      await lockUserCommerceRows(tx, [catalogStaffId]);
      return tx.sellerMembership.update({ where: { userId: catalogStaffId }, data: { permissions } });
    });
  }

  async function runCsvCheckoutStockRace(first: "csv" | "checkout") {
    const price = await db.productPrice.create({ data: {
      productId: productAId,
      type: "B2C",
      currency: "AED",
      price: 100,
    } });
    await db.inventoryStock.update({ where: { id: stockId }, data: { qty: 10, reservedQty: 4 } });
    sessionFor(sellerAOwnerId);

    let releaseBlock!: () => void;
    let markLocked!: () => void;
    const release = new Promise<void>((resolve) => { releaseBlock = resolve; });
    const locked = new Promise<void>((resolve) => { markLocked = resolve; });
    const blocker = db.$transaction(async (tx) => {
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`inventory-stock:${stockId}`}))`,
      );
      markLocked();
      await release;
    });
    await locked;

    const csv = () => importProductsCsv([{ sku: productASku, stock: "5" }]);
    const checkout = () => secureCreateOrder({
      userId: buyerId,
      type: "B2C",
      currency: "AED",
      items: [{ productId: productAId, quantity: 3 }],
      shippingAddress: { line1: "Race", city: "Dubai", country: "AE" },
      paymentMethod: "BANK_TRANSFER",
      idempotencyKey: `stock-race-${first}-${stamp}`,
      requestFingerprint: `stock-race-${first}-${stamp}`,
    });

    let csvPromise: ReturnType<typeof csv>;
    let checkoutPromise: ReturnType<typeof checkout>;
    if (first === "csv") {
      csvPromise = csv();
      await new Promise((resolve) => setTimeout(resolve, 25));
      checkoutPromise = checkout();
    } else {
      checkoutPromise = checkout();
      await new Promise((resolve) => setTimeout(resolve, 25));
      csvPromise = csv();
    }
    releaseBlock();
    await blocker;

    const [csvOutcome, checkoutOutcome] = await Promise.allSettled([csvPromise, checkoutPromise]);
    try {
      if (csvOutcome.status === "rejected") throw csvOutcome.reason;
      const csvUpdated = csvOutcome.status === "fulfilled" && csvOutcome.value.updated === 1;
      const checkoutSucceeded = checkoutOutcome.status === "fulfilled";
      expect(csvUpdated && checkoutSucceeded).toBe(false);

      const stock = await db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } });
      expect(stock.reservedQty).toBeLessThanOrEqual(stock.qty);
      if (csvUpdated) expect(stock).toMatchObject({ qty: 5, reservedQty: 4 });
      if (checkoutSucceeded) expect(stock).toMatchObject({ qty: 10, reservedQty: 7 });
    } finally {
      if (checkoutOutcome.status === "fulfilled") {
        await db.order.deleteMany({ where: { id: checkoutOutcome.value.id } });
      }
      await db.inventoryStock.update({ where: { id: stockId }, data: { qty: 10, reservedQty: 4 } });
      await db.productPrice.deleteMany({ where: { id: price.id } });
    }
  }

  it("projects only Seller A lines to its fulfillment staff", async () => {
    sessionFor(fulfillmentStaffId);
    const response = await getSellerOrders(new NextRequest("http://seller.test/api/seller/orders"));
    expect(response.status).toBe(200);
    const body = await response.json();
    const order = body.orders.find((candidate: { id: string }) => candidate.id === orderId);
    expect(order).toMatchObject({ total: 105 });
    expect(order.items).toHaveLength(1);
    expect(order.items[0].sellerId).toBe(sellerAId);
    expect(JSON.stringify(order)).not.toContain(sellerBId);
  });

  it("denies the catalog-limited Seller A staff from the orders API", async () => {
    sessionFor(catalogStaffId);
    const response = await getSellerOrders(new NextRequest("http://seller.test/api/seller/orders"));
    expect(response.status).toBe(403);
  });

  it("denies catalog staff inventory fields and preserves the reservation floor for owners", async () => {
    sessionFor(catalogStaffId);
    await expect(importProductsCsv([{ sku: productASku, stock: "9" }]))
      .rejects.toThrow(/inventory\.manage/);

    sessionFor(sellerAOwnerId);
    const result = await importProductsCsv([{ sku: productASku, stock: "3" }]);
    expect(result).toMatchObject({ updated: 0, skipped: 1 });
    expect(result.errors[0]).toMatch(/below reserved quantity/);
    expect(await db.inventoryStock.findUnique({ where: { id: stockId } }))
      .toMatchObject({ qty: 10, reservedQty: 4 });
  });

  it("requeues approved material edits while price-only and inventory-only saves stay live", async () => {
    sessionFor(sellerAOwnerId);
    await db.product.update({
      where: { id: productAId },
      data: { status: "ACTIVE", publishedAt: new Date("2026-01-01"), isPubliclyDiscoverable: true, nameEn: "Seller A line" },
    });

    const material = await updateProduct(
      productAId,
      await productEditPayload({ nameEn: "Seller A changed line" }),
      "SAVE",
    );
    expect(material).toMatchObject({ ok: true, reviewRequired: true });
    await expect(db.product.findUniqueOrThrow({ where: { id: productAId } })).resolves.toMatchObject({
      nameEn: "Seller A changed line",
      status: "PENDING_REVIEW",
      publishedAt: null,
      isPubliclyDiscoverable: false,
    });

    const price = await db.productPrice.create({
      data: { productId: productAId, type: "B2C", currency: "AED", price: 100 },
    });
    await db.product.update({
      where: { id: productAId },
      data: { status: "ACTIVE", publishedAt: new Date("2026-01-02"), isPubliclyDiscoverable: true },
    });

    const priceOnly = await updateProduct(
      productAId,
      await productEditPayload({
        nameEn: "Seller A changed line",
        prices: [{ id: price.id, type: "B2C", currency: "AED", price: "125.00", minQty: 1, maxQty: null }],
      }),
      "SAVE",
    );
    expect(priceOnly).toMatchObject({ ok: true, reviewRequired: false });
    await expect(db.product.findUniqueOrThrow({ where: { id: productAId } })).resolves.toMatchObject({ status: "ACTIVE" });
    expect(Number((await db.productPrice.findUniqueOrThrow({ where: { id: price.id } })).price)).toBe(125);

    const inventoryOnly = await updateProduct(
      productAId,
      await productEditPayload({ nameEn: "Seller A changed line", stockQty: 9, stockQtyAsLoaded: 10 }),
      "SAVE",
    );
    expect(inventoryOnly).toMatchObject({ ok: true, reviewRequired: false });
    await expect(db.product.findUniqueOrThrow({ where: { id: productAId } })).resolves.toMatchObject({ status: "ACTIVE" });
    await expect(db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } })).resolves.toMatchObject({ qty: 9 });

    await db.productPrice.delete({ where: { id: price.id } });
    await db.inventoryStock.update({ where: { id: stockId }, data: { qty: 10 } });
    await db.product.update({
      where: { id: productAId },
      data: { nameEn: "Seller A line", status: "ACTIVE", publishedAt: null, isPubliclyDiscoverable: false },
    });
  });

  it("rejects a mixed CSV row when capability revocation wins after the session check", async () => {
    const price = await db.productPrice.create({ data: { productId: productAId, type: "B2C", currency: "AED", price: 100 } });
    await setCatalogPermissions(["catalog.view", "catalog.manage", "pricing.manage", "inventory.manage"]);
    sessionFor(catalogStaffId);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let checked!: () => void;
    const signal = new Promise<void>((resolve) => { checked = resolve; });
    const importing = importProductsCsv(
      [{ sku: productASku, nameEn: "Must not commit", price: "77", stock: "9" }],
      { afterSessionCheck: async () => { checked(); await held; } },
    );
    await signal;
    await setCatalogPermissions(["catalog.view", "catalog.manage"]);
    release();
    const result = await importing;
    expect(result).toMatchObject({ updated: 0, skipped: 1 });
    expect(result.errors[0]).toMatch(/pricing\.manage and inventory\.manage/);
    await expect(db.product.findUniqueOrThrow({ where: { id: productAId } })).resolves.toMatchObject({ nameEn: "Seller A line" });
    await expect(db.productPrice.findUniqueOrThrow({ where: { id: price.id } })).resolves.toMatchObject({ price: expect.anything() });
    expect(Number((await db.productPrice.findUniqueOrThrow({ where: { id: price.id } })).price)).toBe(100);
    await expect(db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } })).resolves.toMatchObject({ qty: 10 });
    await db.productPrice.delete({ where: { id: price.id } });
  });

  it("lets a mixed CSV row commit before later capability revocation", async () => {
    const price = await db.productPrice.create({ data: { productId: productAId, type: "B2C", currency: "AED", price: 100 } });
    await setCatalogPermissions(["catalog.view", "catalog.manage", "pricing.manage", "inventory.manage"]);
    sessionFor(catalogStaffId);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let locked!: () => void;
    const signal = new Promise<void>((resolve) => { locked = resolve; });
    const importing = importProductsCsv(
      [{ sku: productASku, nameEn: "Committed before revoke", price: "77", stock: "9" }],
      { afterActorLock: async () => { locked(); await held; } },
    );
    await signal;
    const revoke = setCatalogPermissions(["catalog.view", "catalog.manage"]);
    release();
    const [result] = await Promise.all([importing, revoke]);
    expect(result).toMatchObject({ updated: 1, skipped: 0 });
    await expect(db.product.findUniqueOrThrow({ where: { id: productAId } })).resolves.toMatchObject({
      nameEn: "Committed before revoke",
      status: "PENDING_REVIEW",
      publishedAt: null,
      isPubliclyDiscoverable: false,
    });
    expect(Number((await db.productPrice.findUniqueOrThrow({ where: { id: price.id } })).price)).toBe(77);
    await expect(db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } })).resolves.toMatchObject({ qty: 9 });
    await db.product.update({ where: { id: productAId }, data: { nameEn: "Seller A line", status: "ACTIVE" } });
    await db.inventoryStock.update({ where: { id: stockId }, data: { qty: 10 } });
    await db.productPrice.delete({ where: { id: price.id } });
  });

  it("requires pricing permission when enabling a channel would create a price", async () => {
    const sku = `API-CSV-CHANNEL-${stamp}`;
    const listing = await db.product.create({
      data: {
        sellerId: sellerAId, categoryId, sku, slug: sku.toLowerCase(),
        nameEn: "Channel authorization", nameAr: "Channel authorization",
        status: "DRAFT", isB2CEnabled: true, isB2BEnabled: false,
        prices: { create: { type: "B2C", currency: "AED", price: 100 } },
      },
    });
    try {
      await setCatalogPermissions(["catalog.view", "catalog.manage"]);
      sessionFor(catalogStaffId);
      const refused = await importProductsCsv([{ sku, isB2BEnabled: "true" }]);
      expect(refused).toMatchObject({ updated: 0, skipped: 1 });
      expect(refused.errors[0]).toMatch(/pricing\.manage/);
      expect(await db.product.findUniqueOrThrow({ where: { id: listing.id } }))
        .toMatchObject({ isB2BEnabled: false });
      expect(await db.productPrice.count({ where: { productId: listing.id } })).toBe(1);

      await setCatalogPermissions(["catalog.view", "catalog.manage", "pricing.manage"]);
      const allowed = await importProductsCsv([{ sku, isB2BEnabled: "true" }]);
      expect(allowed).toMatchObject({ updated: 1, skipped: 0 });
      expect(await db.product.findUniqueOrThrow({ where: { id: listing.id } }))
        .toMatchObject({ isB2BEnabled: true });
      expect(await db.productPrice.count({ where: { productId: listing.id } })).toBe(2);
    } finally {
      await setCatalogPermissions(["catalog.view", "catalog.manage"]);
      await db.product.delete({ where: { id: listing.id } });
    }
  });

  it("refuses ambiguous quantity tiers instead of modifying an arbitrary price", async () => {
    const sku = `API-CSV-TIERS-${stamp}`;
    const listing = await db.product.create({
      data: {
        sellerId: sellerAId, categoryId, sku, slug: sku.toLowerCase(),
        nameEn: "Tier authorization", nameAr: "Tier authorization",
        status: "DRAFT", isB2CEnabled: true, isB2BEnabled: false,
        prices: { create: [
          { type: "B2C", currency: "AED", minQty: 1, maxQty: 9, price: 100 },
          { type: "B2C", currency: "AED", minQty: 10, price: 80 },
        ] },
      },
    });
    try {
      sessionFor(sellerAOwnerId);
      const refused = await importProductsCsv([{ sku, price: "50", currency: "AED" }]);
      expect(refused).toMatchObject({ updated: 0, skipped: 1 });
      expect(refused.errors[0]).toMatch(/quantity tiers/);
      const prices = await db.productPrice.findMany({ where: { productId: listing.id }, orderBy: { minQty: "asc" } });
      expect(prices.map((row) => Number(row.price))).toEqual([100, 80]);
    } finally {
      await db.product.delete({ where: { id: listing.id } });
    }
  });

  it("serializes CSV first against checkout without violating reserved stock", async () => {
    await runCsvCheckoutStockRace("csv");
  });

  it("serializes checkout first against CSV without violating reserved stock", async () => {
    await runCsvCheckoutStockRace("checkout");
  });

  it("updates every active tier only on enabled channels from one priced CSV row", async () => {
    const product = await db.product.findUniqueOrThrow({ where: { sku: productASku } });
    const prices = await Promise.all([
      db.productPrice.create({ data: {
        productId: product.id, type: "B2C", currency: "AED", minQty: 1, maxQty: 9, price: 100,
      } }),
      db.productPrice.create({ data: {
        productId: product.id, type: "B2B", currency: "AED", minQty: 10, price: 80,
      } }),
    ]);

    try {
      sessionFor(sellerAOwnerId);
      const result = await importProductsCsv([{ sku: productASku, price: "1" }]);
      expect(result).toMatchObject({ updated: 1, skipped: 0 });

      const updated = await db.productPrice.findMany({
        where: { id: { in: prices.map((price) => price.id) } },
        orderBy: { minQty: "asc" },
      });
      // Product A enables B2C only. The B2B row is inactive as a commercial
      // identity for this listing, so it must not acquire the B2C price.
      expect(updated.map((price) => Number(price.price))).toEqual([1, 80]);
    } finally {
      await db.productPrice.deleteMany({ where: { id: { in: prices.map((price) => price.id) } } });
    }
  });

  it("fails closed when CSV stock spans location or variant identities", async () => {
    const product = await db.product.findUniqueOrThrow({ where: { sku: productASku } });
    const variant = await db.productVariant.create({ data: {
      productId: product.id,
      sku: `${productASku}-VARIANT`,
      nameEn: "Ambiguous variant",
      attributes: { size: "test" },
    } });
    const warehouse = await db.warehouse.create({ data: {
      sellerId: sellerAId,
      nameEn: `API Secondary Warehouse ${stamp}`,
      type: "SELLER",
      country: "AE",
      city: "Dubai",
    } });
    const location = await db.inventoryLocation.create({ data: { warehouseId: warehouse.id, code: "SECONDARY" } });
    const secondStock = await db.inventoryStock.create({ data: {
      productId: product.id,
      variantId: variant.id,
      locationId: location.id,
      qty: 25,
      reservedQty: 2,
    } });

    try {
      sessionFor(sellerAOwnerId);
      const result = await importProductsCsv([{ sku: productASku, stock: "99" }]);
      expect(result).toMatchObject({ updated: 0, skipped: 1 });
      expect(result.errors[0]).toMatch(/stock import is ambiguous/i);

      const unchanged = await db.inventoryStock.findMany({
        where: { id: { in: [stockId, secondStock.id] } },
        orderBy: { qty: "asc" },
      });
      expect(unchanged.map((stock) => stock.qty)).toEqual([10, 25]);
    } finally {
      await db.inventoryStock.deleteMany({ where: { id: secondStock.id } });
      await db.inventoryLocation.deleteMany({ where: { id: location.id } });
      await db.warehouse.deleteMany({ where: { id: warehouse.id } });
      await db.productVariant.deleteMany({ where: { id: variant.id } });
    }
  });

  it("projects only Seller B lines to the Seller B owner", async () => {
    sessionFor(sellerBOwnerId);
    const response = await getSellerOrders(new NextRequest("http://seller.test/api/seller/orders"));
    expect(response.status).toBe(200);
    const body = await response.json();
    const order = body.orders.find((candidate: { id: string }) => candidate.id === orderId);
    expect(order).toMatchObject({ total: 210 });
    expect(order.items).toHaveLength(1);
    expect(order.items[0].sellerId).toBe(sellerBId);
    expect(JSON.stringify(order)).not.toContain(sellerAId);
  });

  it("revokes API access immediately when fulfillment membership is removed", async () => {
    await db.sellerMembership.update({ where: { userId: fulfillmentStaffId }, data: { isActive: false } });
    sessionFor(fulfillmentStaffId);
    const response = await getSellerOrders(new NextRequest("http://seller.test/api/seller/orders"));
    expect(response.status).toBe(401);
  });
});
