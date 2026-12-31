import { afterEach, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { createRFQ } from "../services/rfq";
const buyers: string[] = [];
let supplier: { userId: string; sellerId: string; categoryId: string } | undefined;
afterEach(async () => {
  if (!buyers.length) return;
  const { userId, sellerId, categoryId } = supplier!;
  await db.$transaction(async (tx) => {
    // Personal invitations are immutable records; this suite only runs on a disposable database.
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
    await tx.notification.deleteMany({ where: { userId } });
    await tx.auditLog.deleteMany({ where: { actorId: { in: buyers } } });
    await tx.rFQSupplierInvitation.deleteMany({ where: { sellerId } });
    await tx.rFQItem.deleteMany({ where: { rfq: { buyerId: { in: buyers } } } });
    await tx.rFQRequest.deleteMany({ where: { buyerId: { in: buyers } } });
    await tx.product.deleteMany({ where: { sellerId } });
    await tx.category.delete({ where: { id: categoryId } });
    await tx.sellerProfile.delete({ where: { id: sellerId } });
    await tx.user.deleteMany({ where: { id: { in: [userId, ...buyers.splice(0)] } } });
  });
});
async function publicSupplier() {
  const tag = `rfq-idem-${crypto.randomUUID()}`;
  const user = await db.user.create({ data: { email: `${tag}@example.test`, firstName: "Retry", lastName: "Seller", role: "SELLER_OWNER", status: "ACTIVE" } });
  const seller = await db.sellerProfile.create({ data: { userId: user.id, businessNameEn: tag, crNumber: tag, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
  const category = await db.category.create({ data: { nameEn: tag, nameAr: tag, slug: tag } });
  await db.product.create({ data: { sellerId: seller.id, categoryId: category.id, sku: tag, slug: tag, nameEn: tag, nameAr: tag, status: "ACTIVE", isB2BEnabled: true, isPubliclyDiscoverable: true } });
  return { userId: user.id, sellerId: seller.id, categoryId: category.id };
}
integrationSuite()("personal RFQ creation identity", () => {
  it("serializes concurrent retries, binds canonical intent and isolates buyers", async () => {
    for (let i = 0; i < 2; i++) {
      const user = await db.user.create({ data: { email: `rfq-idem-${crypto.randomUUID()}@example.test`, firstName: "Retry", lastName: "Buyer", role: "CONSUMER" } });
      buyers.push(user.id);
    }
    supplier = await publicSupplier();
    const input = { buyerId: buyers[0]!, creationKey: "personal-retry", inviteSellerIds: [supplier.sellerId], items: [{ nameEn: "Cement", quantity: 2 }] };
    const rows = await Promise.all([createRFQ(input), createRFQ(input)]);
    expect(rows[0].id).toBe(rows[1].id);
    expect(rows[0]).toMatchObject({ companyId: null, isPersonal: true, creationKey: null });
    expect(await db.rFQRequest.count({ where: { buyerId: buyers[0] } })).toBe(1);
    expect((await createRFQ({ ...input, items: [{ nameEn: " Cement ", quantity: 2 }] })).id).toBe(rows[0].id);
    for (const change of [{ notes: "changed" }, { currency: "USD" as const }, { items: [{ nameEn: "Cement", quantity: 3 }] },
      { requiredBy: new Date("2028-01-01") }, { responseDueAt: new Date("2028-01-01") }, { awardByAt: new Date("2028-02-01") }, { inviteSellerIds: ["different-seller"] }]) {
      await expect(createRFQ({ ...input, ...change })).rejects.toThrow("Idempotency-Key was already used for a different request");
    }
    expect((await createRFQ({ ...input, buyerId: buyers[1]! })).id).not.toBe(rows[0].id);
    // The additive CHECKs preserve NULL legacy rows but prohibit ambiguous provenance.
    await expect(db.rFQRequest.create({ data: { rfqNumber: crypto.randomUUID(), buyerId: buyers[0]!,
      buyerCreationKey: "forged-company", requestFingerprint: "a".repeat(64), isPersonal: false,
    } })).rejects.toThrow(/personal_scope/);
    await expect(db.rFQRequest.update({ where: { id: rows[0].id }, data: { buyerCreationKey: " " } })).rejects.toThrow(/buyer_creation_identity/);
    await expect(db.rFQRequest.update({ where: { id: rows[0].id }, data: { requestFingerprint: null } })).rejects.toThrow(/buyer_creation_identity/);
  });
});
