import { afterEach, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { createRFQ } from "../services/rfq";
const buyers: string[] = [];
afterEach(async () => {
  if (!buyers.length) return;
  await db.auditLog.deleteMany({ where: { actorId: { in: buyers } } });
  await db.rFQRequest.deleteMany({ where: { buyerId: { in: buyers } } });
  await db.user.deleteMany({ where: { id: { in: buyers.splice(0) } } });
});
integrationSuite()("personal RFQ creation identity", () => {
  it("serializes concurrent retries, binds canonical intent and isolates buyers", async () => {
    for (let i = 0; i < 2; i++) {
      const user = await db.user.create({ data: { email: `rfq-idem-${crypto.randomUUID()}@example.test`, firstName: "Retry", lastName: "Buyer", role: "CONSUMER" } });
      buyers.push(user.id);
    }
    const input = { buyerId: buyers[0]!, creationKey: "personal-retry", items: [{ nameEn: "Cement", quantity: 2 }] };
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
