import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite, integrationDbEnabled } from "../testing/integration-db";
import { createShippingZone, upsertShippingRate, quoteShipping } from "../services/shipping-zones";
const run = integrationSuite();
const stamp = `admin-shipping-${Date.now()}`;
let actorId = "";
const zones: string[] = [];
beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  actorId = (await db.user.create({ data: { email: `${stamp}@test.invalid`, role: "ADMIN", status: "ACTIVE", firstName: "Audit", lastName: "Admin" } })).id;
});
afterAll(async () => {
  if (!actorId) return;
  await db.auditLog.deleteMany({ where: { actorId } });
  await db.shippingRate.deleteMany({ where: { zoneId: { in: zones } } });
  await db.shippingZone.deleteMany({ where: { id: { in: zones } } });
  await db.user.delete({ where: { id: actorId } });
});
run("admin shipping evidence and buyer connectivity", () => {
  it("records administrator, before and after tariff evidence atomically", async () => {
    // Inactive: suites running at the same time share this database, and one
    // active zone makes their orders to every other country fail.
    const zone = await createShippingZone({ code: stamp, nameEn: stamp, nameAr: stamp, countries: ["ZZ"], fallbackPrice: 10, freeOverSubtotal: null, etaMinDays: 1, etaMaxDays: 3, isActive: false, sortOrder: 999 }, actorId);
    zones.push(zone.id);
    const input = { zoneId: zone.id, currency: "AED" as const, minWeightKg: 0, maxWeightKg: null, price: 12, isActive: true };
    const rate = await upsertShippingRate(null, input, actorId);
    await upsertShippingRate(rate.id, { ...input, price: 18 }, actorId);
    const audit = await db.auditLog.findMany({ where: { actorId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    expect(audit.map(a => [a.entityType, a.action])).toEqual([["ShippingZone", "CREATE"], ["ShippingRate", "CREATE"], ["ShippingRate", "UPDATE"]]);
    expect(audit[2]?.before).toMatchObject({ price: "12" });
    expect(audit[2]?.after).toMatchObject({ price: 18 });
    const stored = await db.shippingRate.findUniqueOrThrow({ where: { id: rate.id } });
    expect(Number(stored.price)).toBe(18);
    // Active only inside a transaction that is rolled back.
    const rollback = new Error("rollback");
    await expect(db.$transaction(async (tx) => {
      await tx.shippingZone.update({ where: { id: zone.id }, data: { isActive: true } });
      const buyerQuote = await quoteShipping({ country: "ZZ", currency: "AED", subtotal: 100, lines: [{ quantity: 1, weightKg: 2 }] }, tx);
      expect(buyerQuote.price).toBe(18);
      throw rollback;
    })).rejects.toBe(rollback);
  });
  it("refuses a revoked administrator without a configuration or evidence write", async () => {
    await db.user.update({ where: { id: actorId }, data: { status: "SUSPENDED" } });
    await expect(upsertShippingRate(null, { zoneId: zones[0]!, currency: "USD", minWeightKg: 0, maxWeightKg: null, price: 1, isActive: true }, actorId)).rejects.toThrow();
    expect(await db.shippingRate.count({ where: { zoneId: zones[0], currency: "USD" } })).toBe(0);
    expect(await db.auditLog.count({ where: { actorId } })).toBe(3);
  });
});
