import bcrypt from "bcryptjs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { recordProductComplianceDocument } from "../services/product-compliance";
import { getApprovedPublicProductDocument } from "../services/products";
import { reviewProductCompliance } from "../services/admin";
import { parseSellerBankDetails, updateSellerSettings } from "../services/seller-settings";

const run = integrationSuite();
const stamp = `task6-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const ids = { users: [] as string[], sellers: [] as string[], products: [] as string[] };
let owner = "", otherOwner = "", staff = "", admin = "", seller = "", otherSeller = "", product = "", category = "";
const bank = { iban: "SA0380000000608010167519", bankName: "Task Six Test Bank", accountName: "Task Six Test Supplier" };
const currentPassword = "task six owner password";
const profile = { businessNameEn: "Updated Task Six Supplier", businessNameAr: null, description: "Profile update", descriptionAr: null, city: "Dubai" };
const input = () => ({ sellerId: seller, actorId: owner, productId: product, type: "DATASHEET" as const,
  fileKey: `private/sellers/${seller}/product-documents/upload-aabbccddeeff.pdf`, fileName: "data.pdf", fileSize: 100,
  mimeType: "application/pdf", validFrom: new Date("2026-01-01"), validUntil: new Date("2099-01-01"), countries: ["AE", "AE"] as const,
});

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  vi.stubEnv("PII_ENCRYPTION_KEYS", JSON.stringify({ test: Buffer.alloc(32, 7).toString("base64") }));
  vi.stubEnv("PII_ENCRYPTION_ACTIVE_KEY_ID", "test");
  for (const [label, role] of [["owner", "SELLER_OWNER"], ["other", "SELLER_OWNER"], ["staff", "SELLER_STAFF"], ["admin", "ADMIN"]] as const) {
    ids.users.push((await db.user.create({ data: { email: `${stamp}-${label}@test.invalid`, firstName: "Task", lastName: "Six", role, status: "ACTIVE", passwordHash: await bcrypt.hash(currentPassword, 4) } })).id);
  }
  [owner, otherOwner, staff, admin] = ids.users;
  for (const userId of [owner, otherOwner]) {
    ids.sellers.push((await db.sellerProfile.create({ data: { userId, businessNameEn: stamp, crNumber: `${stamp}-${userId}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })).id);
  }
  [seller, otherSeller] = ids.sellers;
  await db.sellerMembership.create({ data: { userId: staff, sellerId: seller, isActive: true, permissions: ["*"] } });
  category = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
  product = (await db.product.create({ data: { sellerId: seller, categoryId: category, sku: stamp, slug: stamp, nameEn: stamp, nameAr: stamp, status: "ACTIVE" } })).id;
  ids.products.push(product);
});
afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { actorId: { in: ids.users } } });
  await db.productComplianceDocument.deleteMany({ where: { productId: { in: ids.products } } });
  await db.product.deleteMany({ where: { id: { in: ids.products } } });
  if (category) await db.category.delete({ where: { id: category } });
  await db.sellerMembership.deleteMany({ where: { userId: { in: ids.users } } });
  await db.sellerProfile.deleteMany({ where: { id: { in: ids.sellers } } });
  await db.user.deleteMany({ where: { id: { in: ids.users } } });
  vi.unstubAllEnvs();
});

run("settings and product compliance PostgreSQL boundaries", () => {
  // T6-D1 was explicitly added to Task 3; keep its PostgreSQL regression active.
  it("withholds approved product evidence before validFrom", async () => {
    const created = await recordProductComplianceDocument({ ...input(), validFrom: new Date("2098-01-01") });
    try {
      await reviewProductCompliance(created.id, "APPROVED", admin);
      expect(await getApprovedPublicProductDocument(stamp, created.id, "B2B")).toBeNull();
    } finally {
      await db.auditLog.deleteMany({ where: { entityId: created.id } });
      await db.productComplianceDocument.delete({ where: { id: created.id } });
    }
  });
  it("encrypts every bank field and writes only a change marker to the audit", async () => {
    expect(await updateSellerSettings({ sellerId: seller, actorId: owner, bank, currentPassword })).toEqual({ changed: ["bankDetails"] });
    const row = await db.sellerProfile.findUniqueOrThrow({ where: { id: seller } });
    expect(row.bankDetails).toMatchObject({ version: 2 });
    for (const value of Object.values(bank)) expect(JSON.stringify(row.bankDetails)).not.toContain(value);
    expect(parseSellerBankDetails(row.bankDetails)).toMatchObject(bank);
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: seller, actorId: owner, entityType: "SellerProfile" } });
    expect(audit.before).toEqual({ bankDetails: "not configured" });
    expect(audit.after).toEqual({ bankDetails: "changed" });
    for (const value of Object.values(bank)) expect(JSON.stringify(audit)).not.toContain(value);
    const count = await db.auditLog.count({ where: { entityId: seller } });
    expect(await updateSellerSettings({ sellerId: seller, actorId: owner, bank, currentPassword })).toEqual({ changed: [] });
    expect(await db.auditLog.count({ where: { entityId: seller } })).toBe(count);
  });
  it("denies wildcard staff banking and applies neither part of a mixed profile/bank request", async () => {
    const before = await db.sellerProfile.findUniqueOrThrow({ where: { id: seller } });
    await expect(updateSellerSettings({ sellerId: seller, actorId: staff, profile, bank: { ...bank, bankName: "Forbidden" } })).rejects.toThrow(/only the seller owner/i);
    const after = await db.sellerProfile.findUniqueOrThrow({ where: { id: seller } });
    expect(after.businessNameEn).toBe(before.businessNameEn);
    expect(after.bankDetails).toEqual(before.bankDetails);
  });
  it("denies a foreign owner and invalid IBAN without changing the bank account", async () => {
    await expect(updateSellerSettings({ sellerId: seller, actorId: otherOwner, bank })).rejects.toThrow(/current seller/i);
    await expect(updateSellerSettings({ sellerId: seller, actorId: owner, bank: { ...bank, iban: "SA0000000000000000000000" } })).rejects.toThrow(/checksum/i);
    expect(parseSellerBankDetails((await db.sellerProfile.findUniqueOrThrow({ where: { id: seller } })).bankDetails)).toMatchObject(bank);
  });
  it("allows profile-only staff changes without modifying bank or platform identity fields", async () => {
    const before = await db.sellerProfile.findUniqueOrThrow({ where: { id: seller } });
    await updateSellerSettings({ sellerId: seller, actorId: staff, profile: { ...profile, status: "SUSPENDED", commissionRate: 0 } as typeof profile });
    const after = await db.sellerProfile.findUniqueOrThrow({ where: { id: seller } });
    expect(after.description).toBe(profile.description);
    // This store is ACTIVE, so its new name waits for review (seller-name-change suite).
    expect(after.businessNameEn).toBe(before.businessNameEn);
    expect(after.pendingBusinessNameEn).toBe(profile.businessNameEn);
    expect(after.bankDetails).toEqual(before.bankDetails);
    expect(after.status).toBe(before.status);
    expect(after.commissionRate).toEqual(before.commissionRate);
  });
  it("rechecks revoked staff settings and catalog permissions before persistence", async () => {
    await db.sellerMembership.update({ where: { userId: staff }, data: { permissions: ["documents.manage"] } });
    try {
      await expect(updateSellerSettings({ sellerId: seller, actorId: staff, profile: { ...profile, city: "Abu Dhabi" } })).rejects.toThrow(/settings.manage/);
      await expect(recordProductComplianceDocument({ ...input(), actorId: staff })).rejects.toThrow(/catalog.manage/);
      expect((await db.sellerProfile.findUniqueOrThrow({ where: { id: seller } })).city).toBe("Dubai");
      expect(await db.productComplianceDocument.count({ where: { productId: product } })).toBe(0);
    } finally {
      await db.sellerMembership.update({ where: { userId: staff }, data: { permissions: ["*"] } });
    }
  });
  it.each(["PENDING_REVIEW", "SUSPENDED"] as const)("denies %s sellers commercial settings and product authoring", async (status) => {
    await db.sellerProfile.update({ where: { id: seller }, data: { status } });
    try {
      await expect(updateSellerSettings({ sellerId: seller, actorId: owner, profile })).rejects.toThrow(/current seller/i);
      await expect(recordProductComplianceDocument(input())).rejects.toThrow(/current seller/i);
    } finally {
      await db.sellerProfile.update({ where: { id: seller }, data: { status: "ACTIVE" } });
    }
  });
  it("refuses cross-seller product IDs and keys", async () => {
    await expect(recordProductComplianceDocument({ ...input(), sellerId: otherSeller, actorId: otherOwner,
      fileKey: `private/sellers/${otherSeller}/product-documents/upload-aabbccddeeff.pdf`,
    })).rejects.toThrow("Product not found");
    await expect(recordProductComplianceDocument({ ...input(), fileKey: `private/sellers/${otherSeller}/product-documents/upload-aabbccddeeff.pdf` })).rejects.toThrow(/only files uploaded/i);
    expect(await db.productComplianceDocument.count({ where: { productId: product } })).toBe(0);
  });
  it("refuses invalid and reversed validity dates without a document or audit", async () => {
    const count = await db.auditLog.count({ where: { sellerId: seller } });
    await expect(recordProductComplianceDocument({ ...input(), validFrom: new Date("invalid") })).rejects.toThrow(/invalid/);
    await expect(recordProductComplianceDocument({ ...input(), validFrom: new Date("2099-02-01") })).rejects.toThrow(/must not be before/);
    expect(await db.productComplianceDocument.count({ where: { productId: product } })).toBe(0);
    expect(await db.auditLog.count({ where: { sellerId: seller } })).toBe(count);
  });
  it("implements pending authoring through admin approval with the reviewed key pinned", async () => {
    const created = await recordProductComplianceDocument(input());
    const pending = await db.productComplianceDocument.findUniqueOrThrow({ where: { id: created.id } });
    expect(pending).toMatchObject({ sellerId: seller, productId: product, status: "PENDING_REVIEW", reviewedFileUrl: null, countries: ["AE"] });
    await expect(reviewProductCompliance(created.id, "APPROVED", owner)).rejects.toThrow(/admin authority/i);
    const approved = await reviewProductCompliance(created.id, "APPROVED", admin);
    expect(approved).toMatchObject({ status: "APPROVED", reviewedFileUrl: input().fileKey });
    await expect(reviewProductCompliance(created.id, "REJECTED", admin, "Late decision")).rejects.toMatchObject({ name: "DocumentNotPendingError" });
    const audits = await db.auditLog.findMany({ where: { entityId: created.id }, orderBy: { createdAt: "asc" } });
    expect(audits.map((row) => row.action)).toEqual(["CREATE", "STATUS_CHANGE"]);
  });
});
