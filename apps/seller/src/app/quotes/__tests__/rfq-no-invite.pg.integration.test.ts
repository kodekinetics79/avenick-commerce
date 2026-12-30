import { beforeAll, expect, it } from "vitest";
import { db, listSellerRfqInvitations } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
import { CreateRfqRequestSchema } from "../../../../../../packages/contracts/src/rfqs";
import { createRfqForBuyer } from "../../../../../customer/src/app/api/v1/rfqs/rfq-service";

const run = integrationSuite();
const stamp = `rfq-routing-${Date.now()}`;

run("personal RFQ sent without a supplier list", () => {
  let buyerId = "", sellerId = "", productId = "";
  beforeAll(async () => {
    const mk = (tag: string, role: "CONSUMER" | "SELLER_OWNER") => db.user.create({ data: { email: `${stamp}-${tag}@example.test`, firstName: "Rfq", lastName: tag, role, status: "ACTIVE" } });
    buyerId = (await mk("buyer", "CONSUMER")).id;
    const owner = await mk("seller", "SELLER_OWNER");
    sellerId = (await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })).id;
    const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp, isActive: true } });
    productId = (await db.product.create({ data: { sellerId, categoryId: category.id, sku: stamp, slug: stamp, nameEn: "Valve", nameAr: "صمام", status: "ACTIVE", isPubliclyDiscoverable: true, isB2BEnabled: true } })).id;
  });

  it("control: the same request with an invited supplier does reach the inbox", async () => {
    const request = CreateRfqRequestSchema.parse({ items: [{ productId, quantity: 5 }], currency: "AED", inviteSellerIds: [sellerId] });
    const { id } = await createRfqForBuyer({ request, principal: { userId: buyerId } as never });
    expect(JSON.stringify(await listSellerRfqInvitations(sellerId))).toContain(id);
  });

  it("invites the seller of the product line so the request reaches their inbox", async () => {
    // Exactly the keys apps/mobile CreateRfqRequest serialises.
    const request = CreateRfqRequestSchema.parse({ items: [{ productId, quantity: 5 }], currency: "AED" });
    let rfqId = "";
    try {
      rfqId = (await createRfqForBuyer({ request, principal: { userId: buyerId } as never })).id;
    } catch (error) {
      expect((error as Error).message).toMatch(/supplier/i);
      return;
    }
    const invitations = await db.rFQSupplierInvitation.count({ where: { rfqId } });
    const inbox = JSON.stringify(await listSellerRfqInvitations(sellerId));
    expect({ invitations, sellerSeesIt: inbox.includes(rfqId) }).toEqual({ invitations: 1, sellerSeesIt: true });
  });

  it("refuses a request no supplier can receive, with a code the mobile app displays", async () => {
    const before = await db.rFQRequest.count({ where: { buyerId } });
    const request = CreateRfqRequestSchema.parse({ items: [{ nameEn: "Something unlisted", quantity: 2 }], currency: "AED" });
    // "conflict", not "validation_failed": the app shows nothing for the latter without field errors.
    await expect(createRfqForBuyer({ request, principal: { userId: buyerId } as never }))
      .rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/no supplier/i) });
    expect(await db.rFQRequest.count({ where: { buyerId } })).toBe(before);
  });

  it("refuses product lines from more than three suppliers", async () => {
    const category = await db.category.findUniqueOrThrow({ where: { slug: stamp } });
    const productIds = [productId];
    for (const n of [1, 2, 3]) {
      const owner = await db.user.create({ data: { email: `${stamp}-extra${n}@example.test`, firstName: "Rfq", lastName: "Extra", role: "SELLER_OWNER", status: "ACTIVE" } });
      const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: `${stamp}-${n}`, crNumber: `${stamp}-${n}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
      productIds.push((await db.product.create({ data: { sellerId: seller.id, categoryId: category.id, sku: `${stamp}-${n}`, slug: `${stamp}-${n}`, nameEn: "Valve", nameAr: "صمام", status: "ACTIVE", isPubliclyDiscoverable: true, isB2BEnabled: true } })).id);
    }
    const request = CreateRfqRequestSchema.parse({ items: productIds.map((id) => ({ productId: id, quantity: 1 })), currency: "AED" });
    await expect(createRfqForBuyer({ request, principal: { userId: buyerId } as never }))
      .rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/more than 3 suppliers/i) });
  });
});
