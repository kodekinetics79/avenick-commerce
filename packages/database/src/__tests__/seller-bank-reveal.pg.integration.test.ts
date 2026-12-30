import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { encryptSellerBankDetails, revealSellerBankDetails } from "../services/seller-settings";

const run = integrationSuite();
const stamp = `bank-reveal-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const bank = { iban: "SA0380000000608010167519", bankName: "Reveal Test Bank", accountName: "Reveal Test Supplier" };
let owner = "", admin = "", seller = "";

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  vi.stubEnv("PII_ENCRYPTION_KEYS", JSON.stringify({ test: Buffer.alloc(32, 7).toString("base64") }));
  vi.stubEnv("PII_ENCRYPTION_ACTIVE_KEY_ID", "test");
  owner = (await db.user.create({ data: { email: `${stamp}@test.invalid`, firstName: "Reveal", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } })).id;
  admin = (await db.user.create({ data: { email: `${stamp}-admin@test.invalid`, firstName: "Reveal", lastName: "Admin", role: "ADMIN", status: "ACTIVE" } })).id;
  seller = (await db.sellerProfile.create({ data: { userId: owner, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE", bankDetails: encryptSellerBankDetails(bank) as object } })).id;
});
afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { actorId: { in: [owner, admin] } } });
  await db.sellerProfile.deleteMany({ where: { id: seller } });
  await db.user.deleteMany({ where: { id: { in: [owner, admin] } } });
  vi.unstubAllEnvs();
});

const reveals = () => db.auditLog.findMany({ where: { sellerId: seller, entityType: "SellerBankDetails" } });

run("revealing a seller's payout account", () => {
  it("is refused to anyone who is not a platform admin, without a trace of the account", async () => {
    await expect(revealSellerBankDetails({ sellerId: seller, actorId: owner })).rejects.toThrow(/admin authority/i);
    expect(await reveals()).toHaveLength(0);
  });

  it("returns nothing when the audit entry cannot be written", async () => {
    const transaction = db.$transaction.bind(db) as (work: (tx: object) => Promise<unknown>) => Promise<unknown>;
    const spy = vi.spyOn(db, "$transaction").mockImplementationOnce(((work: (tx: object) => Promise<unknown>) =>
      transaction((tx) => work(new Proxy(tx, {
        get: (target, key) => key === "auditLog" ? { create: () => Promise.reject(new Error("audit unavailable")) } : Reflect.get(target, key),
      })))) as never);
    try {
      await expect(revealSellerBankDetails({ sellerId: seller, actorId: admin })).rejects.toThrow("audit unavailable");
    } finally {
      spy.mockRestore();
    }
  });

  it("gives an admin the account and records who looked, at whose account and when, but not the account", async () => {
    await expect(revealSellerBankDetails({ sellerId: seller, actorId: admin })).resolves.toMatchObject(bank);
    const entries = await reveals();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorId: admin, sellerId: seller, entityId: seller, action: "VIEW" });
    expect(entries[0]!.createdAt).toBeInstanceOf(Date);
    for (const value of Object.values(bank)) expect(JSON.stringify(entries)).not.toContain(value);
  });
});
