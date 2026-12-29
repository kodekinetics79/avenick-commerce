import { beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import {
  SellerApprovalEvidenceError,
  SellerNotPendingError,
  SellerNotRejectedError,
  approveSeller,
  rejectSeller,
  reopenSellerApplication,
} from "../services/admin";

const run = integrationSuite();
const stamp = `seller-reopen-${Date.now()}`;
let adminId = "";
let seq = 0;

async function user(role: "ADMIN" | "SELLER_OWNER") {
  seq += 1;
  return db.user.create({ data: { email: `${stamp}-${seq}@example.test`, firstName: "Reopen", lastName: role, role, status: "ACTIVE" } });
}
async function applicant(status: "PENDING_REVIEW" | "ACTIVE") {
  const owner = await user("SELLER_OWNER");
  const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: `${stamp}-${seq}`, crNumber: `${stamp}-${seq}`, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status } });
  return { owner, seller };
}
const statusOf = async (id: string) => (await db.sellerProfile.findUniqueOrThrow({ where: { id } })).status;

run("reopening a rejected seller application", () => {
  beforeAll(async () => { adminId = (await user("ADMIN")).id; });

  it("returns a rejected seller to review, audited with the reason", async () => {
    const { seller } = await applicant("PENDING_REVIEW");
    await rejectSeller(seller.id, adminId, "Wrong CR number");
    await expect(reopenSellerApplication(seller.id, adminId, "  CR number corrected  "))
      .resolves.toMatchObject({ id: seller.id, status: "PENDING_REVIEW" });
    const audit = await db.auditLog.findMany({ where: { entityType: "SellerProfile", entityId: seller.id, action: "STATUS_CHANGE" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorId: adminId, before: { status: "REJECTED" }, after: { status: "PENDING_REVIEW", reason: "CR number corrected" } });
  });

  it("still requires the normal approval evidence afterwards", async () => {
    const { seller } = await applicant("PENDING_REVIEW");
    await rejectSeller(seller.id, adminId, "Incomplete");
    await expect(approveSeller(seller.id, adminId)).rejects.toThrow(SellerNotPendingError);
    await reopenSellerApplication(seller.id, adminId, "Appeal accepted");
    await expect(approveSeller(seller.id, adminId)).rejects.toThrow(SellerApprovalEvidenceError);
    await expect(statusOf(seller.id)).resolves.toBe("PENDING_REVIEW");
  });

  it("needs a reason, an admin, and a rejected seller", async () => {
    const { owner, seller } = await applicant("PENDING_REVIEW");
    await rejectSeller(seller.id, adminId, "No");
    await expect(reopenSellerApplication(seller.id, adminId, "   ")).rejects.toThrow(/reason/);
    await expect(reopenSellerApplication(seller.id, owner.id, "Let me back in")).rejects.toThrow(/admin authority/);
    await expect(statusOf(seller.id)).resolves.toBe("REJECTED");

    const { seller: active } = await applicant("ACTIVE");
    await expect(reopenSellerApplication(active.id, adminId, "Not rejected")).rejects.toThrow(SellerNotRejectedError);
    await expect(statusOf(active.id)).resolves.toBe("ACTIVE");
    expect(await db.auditLog.count({ where: { entityId: active.id } })).toBe(0);
  });
});
