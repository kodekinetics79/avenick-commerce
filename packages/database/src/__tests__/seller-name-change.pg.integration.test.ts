import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { decideSellerNameChange, updateSellerSettings, SellerNameChangeError } from "../services/seller-settings";

const run = integrationSuite();
const stamp = `rename-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const userIds: string[] = [];
let adminId = "";
let ownerId = "";
let sellerId = "";
const OLD = { businessNameEn: `Old ${stamp}`, businessNameAr: "الاسم القديم" };
const NEW = { businessNameEn: `New ${stamp}`, businessNameAr: "الاسم الجديد" };

async function user(label: string, role: "SUPER_ADMIN" | "SELLER_OWNER") {
  const row = await db.user.create({
    data: { email: `${label}-${stamp}@example.test`, firstName: "Re", lastName: "Name", role, status: "ACTIVE" },
  });
  userIds.push(row.id);
  return row.id;
}

const save = (names: { businessNameEn: string; businessNameAr: string | null }, city = "Dubai") =>
  updateSellerSettings({ sellerId, actorId: ownerId, profile: { ...names, description: null, descriptionAr: null, city } });
const row = () => db.sellerProfile.findUniqueOrThrow({ where: { id: sellerId } });
const decide = (decision: "approve" | "reject", expected: typeof NEW, actorId = adminId) =>
  decideSellerNameChange({ sellerId, actorId, decision, expected });

run("renaming a seller under review", () => {
  beforeAll(async () => {
    adminId = await user("admin", "SUPER_ADMIN");
    ownerId = await user("owner", "SELLER_OWNER");
    sellerId = (await db.sellerProfile.create({
      data: { userId: ownerId, ...OLD, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" },
    })).id;
  });

  beforeEach(async () => {
    await db.sellerProfile.update({
      where: { id: sellerId },
      data: { ...OLD, city: "Dubai", pendingBusinessNameEn: null, pendingBusinessNameAr: null, nameChangeRequestedAt: null },
    });
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { sellerId } });
    await db.sellerProfile.deleteMany({ where: { id: sellerId } });
    await db.notification.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("holds a live seller's new name for approval and saves the rest at once", async () => {
    const result = await save(NEW, "Sharjah");

    expect(result).toMatchObject({ pendingApproval: true });
    expect(await row()).toMatchObject({
      ...OLD, city: "Sharjah", pendingBusinessNameEn: NEW.businessNameEn, pendingBusinessNameAr: NEW.businessNameAr,
    });
    expect((await row()).nameChangeRequestedAt).toBeInstanceOf(Date);
  });

  it("keeps the request while other fields are saved, and withdraws it on the old name", async () => {
    await save(NEW);
    const { nameChangeRequestedAt } = await row();
    expect((await save(NEW, "Ajman")).changed).toEqual(["city"]);
    expect((await row()).nameChangeRequestedAt).toEqual(nameChangeRequestedAt);

    await save(OLD);
    expect(await row()).toMatchObject({ ...OLD, pendingBusinessNameEn: null, nameChangeRequestedAt: null });
  });

  it("applies an approved name, audits it and tells the owner", async () => {
    await save(NEW);
    await decide("approve", NEW);

    expect(await row()).toMatchObject({ ...NEW, pendingBusinessNameEn: null, pendingBusinessNameAr: null, nameChangeRequestedAt: null });
    const audit = await db.auditLog.findFirstOrThrow({ where: { sellerId, action: "APPROVE" } });
    expect(audit).toMatchObject({ actorId: adminId, entityType: "SellerProfile", before: OLD, after: NEW });
    expect(await db.notification.findFirstOrThrow({ where: { userId: ownerId } })).toMatchObject({ type: "COMPLIANCE" });
  });

  it("keeps the old name on rejection and records the reason", async () => {
    await save(NEW);
    await decideSellerNameChange({ sellerId, actorId: adminId, decision: "reject", expected: NEW, reason: "Not on the registration" });

    expect(await row()).toMatchObject({ ...OLD, pendingBusinessNameEn: null, nameChangeRequestedAt: null });
    const audit = await db.auditLog.findFirstOrThrow({ where: { sellerId, action: "REJECT" } });
    expect(audit).toMatchObject({ after: { ...OLD, requested: NEW, reason: "Not on the registration" } });
  });

  it("decides only the name the admin was shown, and only for an admin", async () => {
    await save(NEW);
    await save({ ...NEW, businessNameEn: `Newer ${stamp}` });
    const stale = await decide("approve", NEW).catch((error: unknown) => error);
    expect(stale).toBeInstanceOf(SellerNameChangeError);
    expect((await row()).businessNameEn).toBe(OLD.businessNameEn);
    await expect(decide("approve", { ...NEW, businessNameEn: `Newer ${stamp}` }, ownerId)).rejects.toThrow(/admin authority/);
    expect((await row()).pendingBusinessNameEn).toBe(`Newer ${stamp}`);
  });
});
