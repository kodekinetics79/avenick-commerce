import bcrypt from "bcryptjs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { encryptSellerBankDetails, parseSellerBankDetails, updateSellerSettings } from "../services/seller-settings";
import { getSettlementBoard } from "../services/settlements";
import { setPayoutStatus } from "../services/finance";

const run = integrationSuite();
const stamp = `payout-account-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "the owner's current password";
const bank = { iban: "SA0380000000608010167519", bankName: "Payout Test Bank", accountName: "Payout Test Supplier" };
let owner = "", seller = "", admin = "";

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  vi.stubEnv("PII_ENCRYPTION_KEYS", JSON.stringify({ test: Buffer.alloc(32, 7).toString("base64") }));
  vi.stubEnv("PII_ENCRYPTION_ACTIVE_KEY_ID", "test");
  owner = (await db.user.create({ data: { email: `${stamp}@test.invalid`, firstName: "Payout", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE", passwordHash: await bcrypt.hash(password, 4) } })).id;
  admin = (await db.user.create({ data: { email: `${stamp}-admin@test.invalid`, firstName: "Payout", lastName: "Admin", role: "ADMIN", status: "ACTIVE" } })).id;
  seller = (await db.sellerProfile.create({ data: { userId: owner, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" } })).id;
});
afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { actorId: { in: [owner, admin] } } });
  await db.sellerPayout.deleteMany({ where: { sellerId: seller } });
  await db.sellerProfile.deleteMany({ where: { id: seller } });
  await db.user.deleteMany({ where: { id: { in: [owner, admin] } } });
  vi.unstubAllEnvs();
});

const stored = async () => (await db.sellerProfile.findUniqueOrThrow({ where: { id: seller } })).bankDetails;

run("payout account changes", () => {
  it("refuses a change without the owner's current password, leaving nothing behind", async () => {
    for (const currentPassword of [undefined, "", "not the password"]) {
      await expect(updateSellerSettings({ sellerId: seller, actorId: owner, bank, currentPassword }))
        .rejects.toMatchObject({ name: "SellerPasswordMismatchError" });
    }
    expect(await stored()).toBeNull();
    expect(await db.auditLog.count({ where: { entityId: seller } })).toBe(0);
  });

  it("saves with the right password", async () => {
    expect(await updateSellerSettings({ sellerId: seller, actorId: owner, bank, currentPassword: password }))
      .toEqual({ changed: ["bankDetails"] });
    expect(parseSellerBankDetails(await stored())).toMatchObject(bank);
  });

  it("tells whoever pays when the account changed, and whether that was recent, without the account", async () => {
    const payout = await db.sellerPayout.create({ data: { sellerId: seller, amount: "10.00", currency: "SAR", status: "PENDING", periodFrom: new Date("2026-01-01"), periodTo: new Date("2026-01-31") } });
    const row = async () => (await getSettlementBoard({ page: 1, limit: 1000 })).payouts.find((entry) => entry.id === payout.id)!;

    const fresh = await row();
    expect(fresh.bankDetailsChangedRecently).toBe(true);
    expect(fresh.bankDetailsChangedAt).toBe(parseSellerBankDetails(await stored())!.updatedAt);
    expect(JSON.stringify(fresh)).not.toContain(bank.iban);

    await db.sellerProfile.update({ where: { id: seller }, data: { bankDetails: encryptSellerBankDetails(bank, "2026-01-02T00:00:00.000Z") as object } });
    expect(await row()).toMatchObject({ bankDetailsChangedAt: "2026-01-02T00:00:00.000Z", bankDetailsChangedRecently: false, bankDetailsChangedSinceTransferStarted: false });

    // The account moving while a transfer is in flight is the case to stop at.
    await setPayoutStatus({ payoutId: payout.id, status: "PROCESSING", actorId: admin });
    expect(await row()).toMatchObject({ bankDetailsChangedSinceTransferStarted: false });
    await updateSellerSettings({ sellerId: seller, actorId: owner, currentPassword: password, bank: { ...bank, bankName: "Another Bank" } });
    expect(await row()).toMatchObject({ bankDetailsChangedSinceTransferStarted: true, bankDetailsChangedRecently: true });
  });
});
