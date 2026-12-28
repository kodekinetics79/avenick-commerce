import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

const auth = vi.hoisted(() => ({ context: vi.fn() }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: auth.context }));
import { POST } from "./route";

const stamp = `reprice-audit-${Date.now()}`;
let ownerId: string, sellerId: string, categoryId: string, productId: string, warehouseId: string;
const reprice = (quantities: number[]) => POST(new Request("http://localhost/api/b2b/requisition-lists/reprice", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ items: quantities.map((quantity) => ({ productId, quantity })) }),
}));

integrationSuite()("requisition pricing of repeated product lines", () => {
  beforeAll(async () => {
    auth.context.mockResolvedValue({ companyId: "audit-company", company: { country: "AE" } });
    ownerId = (await db.user.create({ data: { email: `${stamp}@example.test`, firstName: "Audit", lastName: "Reprice", role: "SELLER_OWNER", status: "ACTIVE" } })).id;
    sellerId = (await db.sellerProfile.create({ data: { userId: ownerId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })).id;
    categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: "قطع", slug: stamp } })).id;
    productId = (await db.product.create({ data: { sellerId, categoryId, sku: stamp, slug: stamp, nameEn: "Audit pump", nameAr: "مضخة", status: "ACTIVE", isB2BEnabled: true,
      prices: { create: [{ type: "B2B", currency: "AED", price: 20, minQty: 1, maxQty: 4 }, { type: "B2B", currency: "AED", price: 15, minQty: 5 }] },
    } })).id;
    warehouseId = (await db.warehouse.create({ data: { nameEn: stamp, sellerId, type: "SELLER", country: "AE", city: "Dubai" } })).id;
    const location = await db.inventoryLocation.create({ data: { warehouseId, code: stamp } });
    await db.inventoryStock.create({ data: { productId, locationId: location.id, qty: 10 } });
  });
  afterAll(async () => {
    if (productId) await db.inventoryStock.deleteMany({ where: { productId } });
    if (warehouseId) await db.inventoryLocation.deleteMany({ where: { warehouseId } });
    if (warehouseId) await db.warehouse.delete({ where: { id: warehouseId } });
    if (productId) await db.product.delete({ where: { id: productId } });
    if (categoryId) await db.category.delete({ where: { id: categoryId } });
    if (sellerId) await db.sellerProfile.delete({ where: { id: sellerId } });
    if (ownerId) await db.user.delete({ where: { id: ownerId } });
  });
  it("refuses combined quantities beyond actual available inventory", async () => {
    const response = await reprice([6, 6]);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("Insufficient stock");
  });
  it("uses the combined cart quantity for volume pricing while preserving line correspondence", async () => {
    const response = await reprice([3, 3]);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.lines).toHaveLength(2);
    expect(data.lines.map((line: { qty: number; unitPrice: number }) => [line.qty, line.unitPrice])).toEqual([[3, 15], [3, 15]]);
  });
  it("refuses combined quantities above the downstream checkout limit", async () => {
    await db.inventoryStock.updateMany({ where: { productId }, data: { qty: 200000 } });
    expect((await reprice([60000, 60000])).status).toBe(409);
  });
  it("applies the minimum order quantity to the combined product selection", async () => {
    await db.product.update({ where: { id: productId }, data: { moq: 5 } });
    expect((await reprice([3, 3])).status).toBe(200);
    expect((await reprice([2, 2])).status).toBe(409);
  });
});
