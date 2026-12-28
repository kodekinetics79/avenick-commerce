import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
import { POST } from "./route";
const run = integrationSuite();
const stamp = `support-scope-${Date.now()}`;
let userId = "", sellerUserId = "", sellerId = "", companyId = "", categoryId = "", productId = "", orderId = "";
run("support reference routing observes commercial ownership", () => {
  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `${stamp}@example.test`, firstName: "Former", lastName: "Buyer", role: "COMPANY_BUYER", status: "ACTIVE" } }); userId = user.id;
    const sellerUser = await db.user.create({ data: { email: `${stamp}-seller@example.test`, firstName: "Seller", lastName: "Audit", role: "SELLER_OWNER", status: "ACTIVE" } }); sellerUserId = sellerUser.id;
    const seller = await db.sellerProfile.create({ data: { userId: sellerUserId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } }); sellerId = seller.id;
    const company = await db.company.create({ data: { nameEn: stamp, crNumber: stamp, industry: "MANUFACTURING", size: "SMALL", country: "AE", city: "Dubai", status: "ACTIVE", members: { create: { userId, role: "COMPANY_BUYER", isActive: false } } } }); companyId = company.id;
    const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } }); categoryId = category.id;
    const product = await db.product.create({ data: { sellerId, categoryId, sku: stamp, slug: stamp, nameEn: stamp, nameAr: stamp } }); productId = product.id;
    const order = await db.order.create({ data: { userId, companyId, orderNumber: stamp, type: "B2B", status: "DELIVERED", subtotal: 100, vatAmount: 5, total: 105, shippingAddress: {}, items: { create: { productId, sellerId, sku: stamp, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "DELIVERED" } } } }); orderId = order.id;
    mocks.auth.mockResolvedValue({ user: { id: userId } });
  });
  afterAll(async () => {
    await db.supportTicket.deleteMany({ where: { userId } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.companyMember.deleteMany({ where: { userId } });
    await db.company.deleteMany({ where: { id: companyId } });
    await db.sellerProfile.deleteMany({ where: { id: sellerId } });
    await db.user.deleteMany({ where: { id: { in: [userId, sellerUserId] } } });
  });
  it("does not route a former member's ticket into the company's seller queue", async () => {
    const response = await POST(new NextRequest("http://localhost/api/support", { method: "POST", body: JSON.stringify({ subject: "Delivery issue", description: "Former member reference", orderRef: stamp }) }));
    expect(response.status).toBe(200);
    const ticket = await db.supportTicket.findFirstOrThrow({ where: { userId } });
    expect(ticket.sellerId).toBeNull();
    expect((await response.json()).data.sellerId).toBeNull();
  });
});
