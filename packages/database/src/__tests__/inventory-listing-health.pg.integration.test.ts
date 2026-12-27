import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../index";
import { adjustInventory, getSellerInventory } from "../services/inventory";
import { generateProductIssues } from "../services/listing-health";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const created = { users: [] as string[], sellers: [] as string[], products: [] as string[], warehouses: [] as string[] };
let ownerId = "";
let sellerId = "";
let categoryId = "";
let productId = "";
let stockId = "";

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  const owner = await db.user.create({
    data: {
      email: `inventory-health-owner-${stamp}@example.test`,
      firstName: "Inventory",
      lastName: "Owner",
      role: "SELLER_OWNER",
      status: "ACTIVE",
    },
  });
  ownerId = owner.id;
  created.users.push(owner.id);
  const seller = await db.sellerProfile.create({
    data: {
      userId: owner.id,
      businessNameEn: `Inventory Health ${stamp}`,
      crNumber: `INVH-${stamp}`,
      type: "DISTRIBUTOR",
      country: "AE",
      city: "Dubai",
      status: "ACTIVE",
    },
  });
  sellerId = seller.id;
  created.sellers.push(seller.id);
  const category = await db.category.create({
    data: { nameEn: `Inventory ${stamp}`, nameAr: `Inventory ${stamp}`, slug: `inventory-health-${stamp}` },
  });
  categoryId = category.id;
  const product = await db.product.create({
    data: {
      sellerId: seller.id,
      categoryId: category.id,
      sku: `INVH-${stamp}`,
      slug: `inventory-health-${stamp}`,
      nameEn: "Inventory health product",
      nameAr: "منتج صحة المخزون",
      descriptionEn: "A long enough English description for listing health.",
      descriptionAr: "وصف عربي كافٍ لصحة القائمة.",
      status: "ACTIVE",
      isB2CEnabled: true,
      prices: { create: { type: "B2C", currency: "AED", price: 100 } },
    },
  });
  productId = product.id;
  created.products.push(product.id);
  const warehouse = await db.warehouse.create({
    data: {
      sellerId,
      nameEn: `Inventory Health Warehouse ${stamp}`,
      type: "SELLER",
      country: "AE",
      city: "Dubai",
    },
  });
  created.warehouses.push(warehouse.id);
  const location = await db.inventoryLocation.create({ data: { warehouseId: warehouse.id, code: "MAIN" } });
  const stock = await db.inventoryStock.create({
    data: { productId, locationId: location.id, qty: 0, reservedQty: 0 },
  });
  stockId = stock.id;
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { sellerId } });
  await db.inventoryMovement.deleteMany({ where: { stockId } });
  await db.inventoryStock.deleteMany({ where: { id: stockId } });
  await db.inventoryLocation.deleteMany({ where: { warehouse: { sellerId } } });
  await db.warehouse.deleteMany({ where: { id: { in: created.warehouses } } });
  await db.product.deleteMany({ where: { id: { in: created.products } } });
  await db.category.deleteMany({ where: { id: categoryId } });
  await db.sellerProfile.deleteMany({ where: { id: { in: created.sellers } } });
  await db.user.deleteMany({ where: { id: { in: created.users } } });
});

run("inventory adjustment refresh", () => {
  it("records an owner replenishment and removes the generated NO_STOCK issue", async () => {
    expect(await adjustInventory(stockId, 7, "IN", ownerId, `receive-${stamp}`, "Weekly replenishment")).toBe(7);
    expect(await db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } })).toMatchObject({
      qty: 7,
      reservedQty: 0,
    });
    expect(
      await db.productIssue.count({ where: { productId, issueType: "NO_STOCK", resolvedAt: null } }),
    ).toBe(0);
    expect(
      await db.inventoryMovement.count({ where: { stockId, type: "IN", qty: 7, createdBy: ownerId } }),
    ).toBe(1);
    expect(
      await db.auditLog.count({
        where: { sellerId, entityType: "InventoryStock", entityId: stockId, actorId: ownerId },
      }),
    ).toBe(1);
  });
  it("rejects a stale stock form and a retried receipt without moving stock twice", async () => {
    await db.inventoryStock.update({ where: { id: stockId }, data: { qty: 10, reservedQty: 0 } });
    expect(await adjustInventory(stockId, 2, "IN", ownerId, "receipt", undefined, 10)).toBe(12);
    await expect(adjustInventory(stockId, 2, "IN", ownerId, "receipt", undefined, 10)).rejects.toThrow(/changed|reload/i);
    await expect(adjustInventory(stockId, 10, "ADJUSTMENT", ownerId, undefined, undefined, 10)).rejects.toThrow(/changed|reload/i);
    expect((await db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } })).qty).toBe(12);
  });

  it("does not report a committed receipt as failed when its derived health refresh fails", async () => {
    await db.inventoryStock.update({ where: { id: stockId }, data: { qty: 10, reservedQty: 0 } });
    // Only the derived snapshot write fails; stock and audit writes use real PostgreSQL.
    const fault = vi.spyOn(db.listingHealthSnapshot, "create").mockImplementationOnce(() => { throw new Error("snapshot unavailable"); });
    try {
      await expect(adjustInventory(stockId, 2, "IN", ownerId, "health-fault")).resolves.toBe(12);
      expect((await db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } })).qty).toBe(12);
    } finally { fault.mockRestore(); }
  });

  it("filters the requested product before the inventory page limit", async () => {
    const target = await db.product.create({ data: { sellerId, categoryId, sku: `INV-TARGET-${stamp}`, slug: `inv-target-${stamp}`, nameEn: "Target", nameAr: "Target" } });
    created.products.push(target.id);
    const current = await db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } });
    const stock = await db.inventoryStock.create({ data: { productId: target.id, locationId: current.locationId, qty: 999 } });
    try {
      expect((await getSellerInventory(sellerId, { limit: 1, productId: target.id })).map((row) => row.id)).toEqual([stock.id]);
      expect(await getSellerInventory(sellerId, { limit: 1, productId: "unowned-product" })).toEqual([]);
    } finally { await db.inventoryStock.delete({ where: { id: stock.id } }); }
  });

  it("does not duplicate generated issues when post-commit refreshes overlap", async () => {
    await Promise.all(Array.from({ length: 6 }, () => generateProductIssues(productId)));
    const issues = await db.productIssue.findMany({ where: { productId, resolvedAt: null } });
    expect(issues.map((issue) => issue.issueType)).toEqual(["MISSING_IMAGES"]);
  });

});
