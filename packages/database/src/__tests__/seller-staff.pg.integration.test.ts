import { afterAll, beforeAll, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { requireCurrentSellerActor } from "../services/checkout-invariants";
import { eraseUserData, exportUserData } from "../services/data-rights";
import {
  acceptSellerStaffInvitation,
  inviteSellerStaff,
  listSellerTeam,
  previewSellerStaffInvitation,
  removeSellerStaff,
  restoreSellerStaff,
  revokeSellerStaffInvitation,
  updateSellerStaffPermissions,
  SellerStaffError,
} from "../services/seller-staff";

const run = integrationSuite();
const stamp = `staff-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const sellerIds: string[] = [];
let ownerId = "";
let sellerId = "";
let otherOwnerId = "";
let otherSellerId = "";

const address = (label: string) => `${label}-${stamp}@example.test`;
const PASSWORD = "Staff-Passw0rd";

async function makeStore(label: string) {
  const owner = await db.user.create({
    data: { email: address(`owner-${label}`), firstName: "Store", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" },
  });
  const seller = await db.sellerProfile.create({
    data: { userId: owner.id, businessNameEn: `${label}-${stamp}`, crNumber: `${label}-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" },
  });
  sellerIds.push(seller.id);
  return { ownerId: owner.id, sellerId: seller.id };
}

async function invite(email: string, permissions = ["orders.view"]) {
  return inviteSellerStaff({ sellerId, actorId: ownerId, email, permissions });
}

function accept(token: string) {
  return acceptSellerStaffInvitation({
    token, firstName: "New", lastName: "Staff", password: PASSWORD, language: "EN", termsVersion: "test-terms",
  });
}

async function codeOf(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(SellerStaffError);
  return (error as SellerStaffError).code;
}

const actAs = (actorId: string, permission: string, seller = sellerId) =>
  db.$transaction((tx) => requireCurrentSellerActor(tx, actorId, seller, permission));

run("seller staff", () => {
  beforeAll(async () => {
    ({ ownerId, sellerId } = await makeStore("main"));
    ({ ownerId: otherOwnerId, sellerId: otherSellerId } = await makeStore("other"));
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await db.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
    await db.user.deleteMany({ where: { email: { endsWith: `${stamp}@example.test` } } });
  });

  it("turns an invitation into a staff login with exactly the chosen permissions", async () => {
    const email = address("first");
    const issued = await invite(email.toUpperCase(), ["orders.view", "inventory.view"]);
    const stored = await db.sellerInvitation.findUniqueOrThrow({ where: { id: issued.invitationId } });
    expect(stored.email).toBe(email);
    expect(stored.tokenHash).not.toContain(issued.token);
    expect(await previewSellerStaffInvitation(issued.token)).toMatchObject({ email });

    const { userId } = await accept(issued.token);

    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { sellerMemberships: true } });
    expect(user).toMatchObject({ email, role: "SELLER_STAFF", status: "ACTIVE", termsVersion: "test-terms" });
    expect(user.termsAcceptedAt).toBeInstanceOf(Date);
    expect(await bcrypt.compare(PASSWORD, user.passwordHash!)).toBe(true);
    expect(user.sellerMemberships).toMatchObject([
      { sellerId, isActive: true, permissions: ["orders.view", "inventory.view"] },
    ]);
    await expect(actAs(userId, "orders.view")).resolves.toBeTruthy();
    await expect(actAs(userId, "settings.manage")).rejects.toThrow(/permission required/);
    await expect(actAs(userId, "orders.view", otherSellerId)).rejects.toThrow(/permission required/);
  });

  it("makes each link single use, even when two requests race", async () => {
    const issued = await invite(address("race"));
    const results = await Promise.allSettled([accept(issued.token), accept(issued.token)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await codeOf(accept(issued.token))).toBe("INVITE_UNUSABLE");
    expect(await previewSellerStaffInvitation(issued.token)).toBeNull();
  });

  it("refuses expired, revoked, replaced, unknown and closed-store links", async () => {
    const expired = await invite(address("expired"));
    await db.sellerInvitation.update({ where: { id: expired.invitationId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await codeOf(accept(expired.token))).toBe("INVITE_UNUSABLE");

    const revoked = await invite(address("revoked"));
    await revokeSellerStaffInvitation({ sellerId, actorId: ownerId, invitationId: revoked.invitationId });
    expect(await codeOf(accept(revoked.token))).toBe("INVITE_UNUSABLE");

    const replaced = await invite(address("replaced"));
    const current = await invite(address("replaced"));
    expect(await codeOf(accept(replaced.token))).toBe("INVITE_UNUSABLE");
    expect(await codeOf(accept("not-a-token"))).toBe("INVITE_UNUSABLE");

    await db.sellerProfile.update({ where: { id: sellerId }, data: { status: "SUSPENDED" } });
    expect(await codeOf(accept(current.token))).toBe("INVITE_UNUSABLE");
    await db.sellerProfile.update({ where: { id: sellerId }, data: { status: "ACTIVE" } });
    await expect(accept(current.token)).resolves.toMatchObject({ userId: expect.any(String) });
  });

  it("never takes over or re-roles an account that already exists", async () => {
    const email = address("consumer");
    const consumer = await db.user.create({
      data: { email, firstName: "Real", lastName: "Buyer", role: "CONSUMER", status: "ACTIVE", passwordHash: "original" },
    });
    // The same answer as for a new address: the owner learns nothing here.
    const issued = await invite(email.toUpperCase());
    expect(issued.token).toBeTruthy();

    expect(await codeOf(accept(issued.token))).toBe("INVITE_UNUSABLE");

    const after = await db.user.findUniqueOrThrow({ where: { id: consumer.id }, include: { sellerMemberships: true } });
    expect(after).toMatchObject({ role: "CONSUMER", passwordHash: "original", sellerMemberships: [] });
    expect((await db.sellerInvitation.findUniqueOrThrow({ where: { id: issued.invitationId } })).acceptedAt).toBeNull();
  });

  it("accepts only real, grantable permissions", async () => {
    for (const permissions of [["*"], ["team.manage"], ["orders.view", "payouts.bank"], [""], [], ["support.manage"], ["pricing.manage"]]) {
      expect(await codeOf(invite(address("perm"), permissions)), permissions.join()).toBe("INVALID_INPUT");
    }
  });

  it("keeps team management with the owner of that store", async () => {
    const issued = await invite(address("manager"), ["settings.manage"]);
    const { userId: staffId } = await accept(issued.token);
    const membership = await db.sellerMembership.findUniqueOrThrow({ where: { userId: staffId } });
    const pending = await invite(address("pending"));

    for (const actorId of [staffId, otherOwnerId]) {
      const base = { sellerId, actorId };
      expect(await codeOf(inviteSellerStaff({ ...base, email: address("x"), permissions: ["orders.view"] }))).toBe("NOT_OWNER");
      expect(await codeOf(removeSellerStaff({ ...base, membershipId: membership.id }))).toBe("NOT_OWNER");
      expect(await codeOf(revokeSellerStaffInvitation({ ...base, invitationId: pending.invitationId }))).toBe("NOT_OWNER");
      expect(await codeOf(listSellerTeam(base))).toBe("NOT_OWNER");
    }
    // Another owner cannot reach this store's rows through their own store.
    const other = { sellerId: otherSellerId, actorId: otherOwnerId };
    expect(await codeOf(removeSellerStaff({ ...other, membershipId: membership.id }))).toBe("NOT_FOUND");
    expect(await codeOf(revokeSellerStaffInvitation({ ...other, invitationId: pending.invitationId }))).toBe("NOT_FOUND");
    expect(await codeOf(updateSellerStaffPermissions({ ...other, membershipId: membership.id, permissions: ["orders.view"] }))).toBe("NOT_FOUND");
  });

  it("changes permissions, removes a member with their sessions, and restores them", async () => {
    const email = address("removed");
    const { userId } = await accept((await invite(email)).token);
    const { id: membershipId } = await db.sellerMembership.findUniqueOrThrow({ where: { userId } });
    expect(await codeOf(invite(email))).toBe("ALREADY_MEMBER");

    await updateSellerStaffPermissions({ sellerId, actorId: ownerId, membershipId, permissions: ["finance.view"] });
    await expect(actAs(userId, "finance.view")).resolves.toBeTruthy();
    await expect(actAs(userId, "orders.view")).rejects.toThrow(/permission required/);

    const before = new Date();
    await removeSellerStaff({ sellerId, actorId: ownerId, membershipId });
    const removed = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(removed.sessionsValidAfter!.getTime()).toBeGreaterThanOrEqual(before.getTime());
    await expect(actAs(userId, "finance.view")).rejects.toThrow(/permission required/);
    expect(await codeOf(invite(email))).toBe("REMOVED_MEMBER");

    await restoreSellerStaff({ sellerId, actorId: ownerId, membershipId });
    await expect(actAs(userId, "finance.view")).resolves.toBeTruthy();

    const team = await listSellerTeam({ sellerId, actorId: ownerId });
    expect(team.members.find((m) => m.id === membershipId)).toMatchObject({ email, isActive: true, permissions: ["finance.view"] });

    const actions = await db.auditLog.findMany({ where: { entityType: "SellerMembership", entityId: membershipId } });
    expect(actions.map((a) => a.action).sort()).toEqual(["CREATE", "STATUS_CHANGE", "STATUS_CHANGE", "UPDATE"]);
    // Invitation and membership audit rows outlive an erasure, so they carry no address.
    const rows = await db.auditLog.findMany({ where: { sellerId } });
    expect(JSON.stringify(rows.map((r) => [r.before, r.after]))).not.toContain("@");
  });

  it("exports and erases the invitations that hold a person's address", async () => {
    const email = address("forgotten");
    const issued = await invite(email);
    const { userId } = await accept(issued.token);
    const exported = await exportUserData(userId, userId);
    expect(exported.sellerInvitations).toMatchObject([{ email, sellerId, permissions: ["orders.view"] }]);
    expect(JSON.stringify(exported)).not.toContain("tokenHash");

    const admin = await db.user.create({
      data: { email: address("eraser"), firstName: "Platform", lastName: "Admin", role: "SUPER_ADMIN", status: "ACTIVE" },
    });
    await eraseUserData(userId, admin.id);
    expect(await db.sellerInvitation.count({ where: { email } })).toBe(0);
  });

  it("drops a store's open invitations when its owner is erased", async () => {
    const store = await makeStore("closing");
    await inviteSellerStaff({ sellerId: store.sellerId, actorId: store.ownerId, email: address("waiting"), permissions: ["orders.view"] });
    const admin = await db.user.create({
      data: { email: address("eraser-two"), firstName: "Platform", lastName: "Admin", role: "SUPER_ADMIN", status: "ACTIVE" },
    });
    await eraseUserData(store.ownerId, admin.id);
    expect(await db.sellerInvitation.count({ where: { sellerId: store.sellerId } })).toBe(0);
  });
});
