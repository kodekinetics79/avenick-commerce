import { beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { requireCurrentSellerActor } from "../services/checkout-invariants";
import { inviteSellerStaff, listSellerStaff, removeSellerStaff } from "../services/seller-staff";

const run = integrationSuite();
const stamp = `seller-staff-${Date.now()}`;
let adminId = "";
let seq = 0;

type Role = "ADMIN" | "SELLER_OWNER" | "SELLER_STAFF" | "CONSUMER";
async function user(role: Role) {
  seq += 1;
  return db.user.create({
    data: { email: `${stamp}-${seq}@example.test`, firstName: "Staff", lastName: role, role, status: "ACTIVE", passwordHash: "set" },
  });
}
async function company() {
  const owner = await user("SELLER_OWNER");
  const seller = await db.sellerProfile.create({
    data: { userId: owner.id, businessNameEn: `${stamp}-${seq}`, crNumber: `${stamp}-${seq}`, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" },
  });
  return { sellerId: seller.id, ownerId: owner.id, ownerEmail: owner.email };
}
const invite = (sellerId: string, actorId: string, email: string, permissions = ["orders.view"]) =>
  inviteSellerStaff({ sellerId, actorId, email, firstName: "Sara", lastName: "Staff", permissions });
const freshEmail = () => `${stamp}-invitee-${(seq += 1)}@example.test`;
/** What accepting the invitation does to the account. */
const accept = (userId: string) => db.user.update({ where: { id: userId }, data: { status: "ACTIVE", passwordHash: "set" } });
const canAct = (userId: string, sellerId: string) =>
  db.$transaction((tx) => requireCurrentSellerActor(tx, userId, sellerId, "orders.view"));

run("seller staff management", () => {
  beforeAll(async () => { adminId = (await user("ADMIN")).id; });

  it("lets the owner invite a staff member with the chosen permissions", async () => {
    const { sellerId, ownerId } = await company();
    const email = freshEmail();
    const result = await invite(sellerId, ownerId, `  ${email.toUpperCase()}  `, ["orders.view", "orders.view", "rfqs.view"]);
    expect(result).toMatchObject({ email, needsInvitation: true });
    const created = await db.user.findUniqueOrThrow({ where: { email }, include: { sellerMemberships: true } });
    expect(created).toMatchObject({ role: "SELLER_STAFF", status: "PENDING", passwordHash: null });
    expect(created.sellerMemberships).toMatchObject([{ sellerId, isActive: true, permissions: ["orders.view", "rfqs.view"] }]);
    expect(await db.auditLog.count({ where: { entityType: "SellerMembership", entityId: result.membershipId, actorId: ownerId } })).toBe(1);
    await expect(listSellerStaff({ sellerId, actorId: ownerId })).resolves.toMatchObject([{ email, state: "INVITED" }]);
  });

  it("refuses staff, other sellers and consumers, and lets a platform admin manage", async () => {
    const { sellerId, ownerId } = await company();
    const other = await company();
    const member = await invite(sellerId, ownerId, freshEmail());
    await accept(member.userId);
    await db.sellerMembership.update({ where: { userId: member.userId }, data: { permissions: ["*"] } });
    const consumer = await user("CONSUMER");

    for (const actorId of [member.userId, other.ownerId, consumer.id]) {
      await expect(invite(sellerId, actorId, freshEmail())).rejects.toMatchObject({ code: "NOT_AUTHORIZED" });
      await expect(removeSellerStaff({ sellerId, actorId, membershipId: member.membershipId })).rejects.toMatchObject({ code: "NOT_AUTHORIZED" });
      await expect(listSellerStaff({ sellerId, actorId })).rejects.toMatchObject({ code: "NOT_AUTHORIZED" });
    }
    await expect(invite(sellerId, adminId, freshEmail())).resolves.toMatchObject({ needsInvitation: true });
  });

  it("grants only named permissions", async () => {
    const { sellerId, ownerId } = await company();
    for (const permissions of [[], ["*"], ["orders.view", "payouts.manage"]]) {
      await expect(invite(sellerId, ownerId, freshEmail(), permissions)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(await db.sellerMembership.count({ where: { sellerId } })).toBe(0);
  });

  it("never converts an existing account", async () => {
    const { sellerId, ownerId, ownerEmail } = await company();
    const other = await company();
    const theirs = await invite(other.sellerId, other.ownerId, freshEmail());
    const consumer = await user("CONSUMER");
    const theirEmail = (await db.user.findUniqueOrThrow({ where: { id: theirs.userId } })).email;

    for (const email of [consumer.email, ownerEmail, other.ownerEmail, theirEmail]) {
      await expect(invite(sellerId, ownerId, email)).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
    }
    expect((await db.user.findUniqueOrThrow({ where: { id: consumer.id } })).role).toBe("CONSUMER");
    expect(await db.sellerMembership.findUniqueOrThrow({ where: { userId: theirs.userId } })).toMatchObject({ sellerId: other.sellerId });
    expect(await db.sellerMembership.count({ where: { sellerId } })).toBe(0);
  });

  it("cuts a removed member off at once, and only within the seller's own team", async () => {
    const { sellerId, ownerId } = await company();
    const other = await company();
    const member = await invite(sellerId, ownerId, freshEmail());
    await accept(member.userId);
    await expect(canAct(member.userId, sellerId)).resolves.toBeTruthy();

    await expect(removeSellerStaff({ sellerId: other.sellerId, actorId: other.ownerId, membershipId: member.membershipId }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    await removeSellerStaff({ sellerId, actorId: ownerId, membershipId: member.membershipId });

    await expect(canAct(member.userId, sellerId)).rejects.toThrow(/seller permission required/);
    expect(await db.sellerMembership.findUniqueOrThrow({ where: { id: member.membershipId } })).toMatchObject({ isActive: false });
    expect((await db.user.findUniqueOrThrow({ where: { id: member.userId } })).sessionsValidAfter).not.toBeNull();
    await expect(listSellerStaff({ sellerId, actorId: ownerId })).resolves.toMatchObject([{ state: "REMOVED" }]);
  });

  it("re-invites a pending or removed member without creating a second account", async () => {
    const { sellerId, ownerId } = await company();
    const email = freshEmail();
    const first = await invite(sellerId, ownerId, email);
    await expect(invite(sellerId, ownerId, email, ["rfqs.view"])).resolves.toMatchObject({ userId: first.userId, needsInvitation: true });

    await accept(first.userId);
    await expect(invite(sellerId, ownerId, email, ["finance.view"])).rejects.toMatchObject({ code: "ALREADY_MEMBER" });
    expect((await db.sellerMembership.findUniqueOrThrow({ where: { userId: first.userId } })).permissions).toEqual(["rfqs.view"]);

    await removeSellerStaff({ sellerId, actorId: ownerId, membershipId: first.membershipId });
    await expect(invite(sellerId, ownerId, email)).resolves.toMatchObject({ userId: first.userId, needsInvitation: false });
    await expect(canAct(first.userId, sellerId)).resolves.toBeTruthy();
  });

  it("deletes a never-accepted account on removal, so the address is free and the old link is dead", async () => {
    const { sellerId, ownerId } = await company();
    const email = freshEmail();
    const invited = await invite(sellerId, ownerId, email);

    await removeSellerStaff({ sellerId, actorId: ownerId, membershipId: invited.membershipId });

    // The emailed link is bound to this user id, which no longer exists.
    expect(await db.user.findUnique({ where: { id: invited.userId } })).toBeNull();
    expect(await db.sellerMembership.count({ where: { sellerId } })).toBe(0);
    await expect(listSellerStaff({ sellerId, actorId: ownerId })).resolves.toEqual([]);
    await expect(db.auditLog.findFirstOrThrow({ where: { entityType: "SellerMembership", entityId: invited.membershipId, action: "DELETE" } }))
      .resolves.toMatchObject({ actorId: ownerId, after: { userId: invited.userId, accountDeleted: true } });

    const again = await invite(sellerId, ownerId, email);
    expect(again).toMatchObject({ needsInvitation: true });
    expect(again.userId).not.toBe(invited.userId);
    await removeSellerStaff({ sellerId, actorId: ownerId, membershipId: again.membershipId });
    // Self-registration creates its own row under the same address.
    await expect(db.user.create({ data: { email, firstName: "Sara", lastName: "Buyer", role: "CONSUMER", status: "ACTIVE" } }))
      .resolves.toMatchObject({ role: "CONSUMER" });
  });

  it.each([
    ["accepted", async (userId: string) => { await accept(userId); }],
    ["a pending account that already has a password", async (userId: string) => {
      await db.user.update({ where: { id: userId }, data: { passwordHash: "set" } });
    }],
    ["no longer pending", async (userId: string) => {
      await db.user.update({ where: { id: userId }, data: { status: "SUSPENDED" } });
    }],
    ["also a company member", async (userId: string) => {
      const firm = await db.company.create({ data: { nameEn: `${stamp}-${(seq += 1)}`, industry: "OTHER", size: "SMALL", country: "SA", city: "Riyadh", status: "ACTIVE" } });
      await db.companyMember.create({ data: { userId, companyId: firm.id, role: "COMPANY_BUYER" } });
    }],
  ])("keeps the account on removal when it is %s", async (_name, change) => {
    const { sellerId, ownerId } = await company();
    const member = await invite(sellerId, ownerId, freshEmail());
    await change(member.userId);

    await removeSellerStaff({ sellerId, actorId: ownerId, membershipId: member.membershipId });

    expect(await db.user.findUnique({ where: { id: member.userId } })).not.toBeNull();
    expect(await db.sellerMembership.findUniqueOrThrow({ where: { id: member.membershipId } })).toMatchObject({ isActive: false });
  });

  it("never touches an account that has another role", async () => {
    const { sellerId, ownerId } = await company();
    const member = await invite(sellerId, ownerId, freshEmail());
    await db.user.update({ where: { id: member.userId }, data: { role: "CONSUMER" } });

    await expect(removeSellerStaff({ sellerId, actorId: ownerId, membershipId: member.membershipId }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await db.user.findUnique({ where: { id: member.userId } })).not.toBeNull();
  });
});
