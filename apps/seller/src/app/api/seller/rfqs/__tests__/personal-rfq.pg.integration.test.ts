import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  acceptPersonalSupplierQuote, countSellerActionableRfqInvitations, createRFQ, db, getRFQForBuyer,
} from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

const auth = vi.hoisted(() => ({ context: vi.fn() }));
vi.mock("@/lib/seller-server", () => ({ getServerSellerContext: auth.context, sellerHasPermission: () => true }));
import { GET as inbox } from "../route";
import { POST as submit } from "../[id]/quotes/route";

const run = integrationSuite();
const stamp = `personal-api-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const users: string[] = [];
let buyerId = "";
let sellerId = "";
let ownerId = "";
let otherSellerId = "";
let otherOwnerId = "";
let productId = "";
let categoryId = "";

run("consumer personal RFQ through the existing seller invitation API", () => {
  beforeAll(async () => {
    for (const role of ["CONSUMER", "SELLER_OWNER", "SELLER_OWNER"] as const) {
      const user = await db.user.create({ data: { email: `${stamp}-${users.length}@example.test`, firstName: "Personal", lastName: "API", role, status: "ACTIVE" } });
      users.push(user.id);
    }
    [buyerId, ownerId, otherOwnerId] = users as [string, string, string];
    for (const userId of [ownerId, otherOwnerId]) {
      const seller = await db.sellerProfile.create({ data: {
        userId, businessNameEn: `Public supplier ${userId}`, crNumber: `${stamp}-${userId}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE",
      } });
      if (userId === ownerId) sellerId = seller.id; else otherSellerId = seller.id;
    }
    const category = await db.category.create({ data: { nameEn: stamp, nameAr: "قطع", slug: stamp, isActive: true } });
    categoryId = category.id;
    const product = await db.product.create({ data: {
      sellerId, categoryId, sku: stamp, slug: stamp, nameEn: "Personal pump", nameAr: "مضخة", status: "ACTIVE", isPubliclyDiscoverable: true, isB2BEnabled: true,
    } });
    productId = product.id;
  });

  afterAll(async () => {
    if (!users.length) return;
    await db.$transaction(async (tx) => {
      // Disposable PostgreSQL only; preserve production immutability guards.
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      await tx.notification.deleteMany({ where: { userId: { in: users } } });
      await tx.auditLog.deleteMany({ where: { actorId: { in: users } } });
      await tx.rFQQuoteItem.deleteMany({ where: { quote: { rfq: { buyerId } } } });
      await tx.rFQQuote.deleteMany({ where: { rfq: { buyerId } } });
      await tx.rFQSupplierInvitation.deleteMany({ where: { rfq: { buyerId } } });
      await tx.rFQItem.deleteMany({ where: { rfq: { buyerId } } });
      await tx.rFQRequest.deleteMany({ where: { buyerId } });
      if (productId) await tx.product.delete({ where: { id: productId } });
      if (categoryId) await tx.category.delete({ where: { id: categoryId } });
      await tx.sellerProfile.deleteMany({ where: { userId: { in: users } } });
      await tx.user.deleteMany({ where: { id: { in: users } } });
    });
  });

  it("delivers a consumer invitation, accepts only the invited seller response, and awards without a PO", async () => {
    const rfq = await createRFQ({ buyerId, inviteSellerIds: [sellerId], items: [{ nameEn: "Pump", quantity: 2, productId }] });
    const context = (id: string, userId: string) => ({ userId, seller: { id, businessNameEn: "Supplier", tier: "STANDARD" } });
    auth.context.mockResolvedValue(context(sellerId, ownerId));
    const listed = await (await inbox()).json();
    expect(listed.data.inbox.some((row: { rfq: { id: string } }) => row.rfq.id === rfq.id)).toBe(true);
    expect(await countSellerActionableRfqInvitations(sellerId)).toBe(1);
    const payload = {
      rfqId: rfq.id, submissionKey: stamp,
      items: [{ rfqItemId: rfq.items[0]!.id, productId, unitPrice: 12.3456, vatRate: 5 }],
      freightAmount: 5, freightVatRate: 5, validUntil: new Date(Date.now() + 86_400_000).toISOString(), leadTimeDays: 7, paymentTermsDays: 0,
    };
    const request = () => new Request(`http://localhost/api/seller/rfqs/${rfq.id}/quotes`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    });
    const params = { params: Promise.resolve({ id: rfq.id }) };
    auth.context.mockResolvedValue(context(otherSellerId, otherOwnerId));
    expect((await submit(request(), params)).status).toBe(404);
    auth.context.mockResolvedValue(context(sellerId, ownerId));
    const response = await submit(request(), params);
    expect(response.status).toBe(201);
    const { data: quote } = await response.json();
    expect(await countSellerActionableRfqInvitations(sellerId)).toBe(0);
    const buyerRead = await getRFQForBuyer({ rfqId: rfq.id, buyerId });
    expect(buyerRead).toMatchObject({ status: "QUOTED", quoteVersion: 1 });
    expect(buyerRead!.supplierQuotes[0]!.id).toBe(quote.id);
    expect(Number(buyerRead!.supplierQuotes[0]!.items[0]!.unitPrice)).toBe(12.3456);
    await acceptPersonalSupplierQuote({ rfqId: rfq.id, quoteId: quote.id, buyerId, expectedFingerprint: quote.commercialFingerprint });
    expect(await db.purchaseOrder.count({ where: { sourceRfqQuoteId: quote.id } })).toBe(0);
    expect(await getRFQForBuyer({ rfqId: rfq.id, buyerId })).toMatchObject({ status: "ACCEPTED", acceptedQuoteId: quote.id });
  });
});
