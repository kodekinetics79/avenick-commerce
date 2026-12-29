import { beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { isSellerRegistrationConflictError, registerSeller } from "../services/seller-registration";
import { inviteSellerStaff } from "../services/seller-staff";
import { releaseUnacceptedInvite } from "../services/unaccepted-invite";
import { lockUserCommerceRows } from "../services/checkout-invariants";

/**
 * An invitation nobody accepted must not hold an email address against the
 * person who owns it, and the release must never reach an account that is
 * anything more than that invitation.
 */
const run = integrationSuite();
const stamp = `unaccepted-invite-${Date.now()}`;
let seq = 0;
const next = () => `${stamp}-${(seq += 1)}`;
const email = () => `${next()}@example.test`;

async function account(data: Record<string, unknown> = {}) {
  return db.user.create({
    data: { email: email(), firstName: "Invite", lastName: "Audit", role: "CONSUMER", status: "ACTIVE", passwordHash: "set", ...data } as never,
  });
}

async function sellerOrg() {
  const owner = await account({ role: "SELLER_OWNER" });
  const seller = await db.sellerProfile.create({
    data: { userId: owner.id, businessNameEn: next(), crNumber: next(), type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" },
  });
  return { sellerId: seller.id, ownerId: owner.id };
}

/** A real staff invitation, made by the service the portal uses. */
async function staffInvite() {
  const org = await sellerOrg();
  const address = email();
  const invite = await inviteSellerStaff({
    sellerId: org.sellerId, actorId: org.ownerId, email: address, firstName: "Sara", lastName: "Staff", permissions: ["dashboard.view"],
  });
  return { ...org, ...invite, email: address };
}

async function company(admin: Record<string, unknown> | null = {}) {
  const created = await db.company.create({
    data: { nameEn: next(), crNumber: next(), industry: "OTHER", size: "SMALL", country: "SA", city: "Riyadh", status: "ACTIVE" },
  });
  if (admin) {
    const user = await account(admin);
    await db.companyMember.create({ data: { userId: user.id, companyId: created.id, role: "COMPANY_ADMIN" } });
  }
  return created;
}

/** What the company team page writes when it invites a colleague. */
async function companyInvitee(companyId: string, data: Record<string, unknown> = {}) {
  const user = await account({ status: "PENDING", passwordHash: null, ...data });
  await db.companyMember.create({ data: { userId: user.id, companyId, role: "COMPANY_APPROVER" } });
  return user;
}

const release = (address: string) => db.$transaction((tx) => releaseUnacceptedInvite(tx, address));
const exists = async (id: string) => (await db.user.count({ where: { id } })) === 1;

const application = (address: string) => ({
  businessNameEn: next(), crNumber: next(), type: "DISTRIBUTOR" as const, country: "SA" as const, city: "Riyadh",
  firstName: "Real", lastName: "Owner", email: address, language: "EN" as const, passwordHash: "registrant-hash", termsVersion: "2026-01-01",
});

run("unaccepted invitations do not hold an email address", () => {
  beforeAll(async () => { await db.$connect(); });

  it("lets the owner of an invited address apply as a seller, with nothing from the invitation", async () => {
    const invite = await staffInvite();

    const result = await registerSeller(application(invite.email));

    expect(result.userId).not.toBe(invite.userId);
    expect(await exists(invite.userId)).toBe(false);
    const user = await db.user.findUniqueOrThrow({
      where: { email: invite.email },
      include: { sellerMemberships: true, companyMember: true, sellerProfile: true },
    });
    expect(user).toMatchObject({ id: result.userId, role: "SELLER_OWNER", passwordHash: "registrant-hash" });
    expect(user.sellerMemberships).toEqual([]);
    expect(user.companyMember).toBeNull();
    expect(user.sellerProfile?.id).toBe(result.sellerId);
    expect(await db.sellerMembership.count({ where: { sellerId: invite.sellerId } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityType: "SellerMembership", entityId: invite.membershipId, action: "DELETE" } })).toBe(1);
  });

  it("keeps the invitation when the application then fails", async () => {
    const invite = await staffInvite();
    const taken = application(email());
    await registerSeller(taken);

    await expect(registerSeller({ ...application(invite.email), crNumber: taken.crNumber })).rejects.toSatisfy(isSellerRegistrationConflictError);

    expect(await exists(invite.userId)).toBe(true);
    expect(await db.sellerMembership.count({ where: { sellerId: invite.sellerId } })).toBe(1);
  });

  it("releases a company team invitation, including a withdrawn one", async () => {
    const { id } = await company();
    const invitee = await companyInvitee(id);
    const withdrawn = await companyInvitee(id);
    await db.companyMember.update({ where: { userId: withdrawn.id }, data: { isActive: false } });

    await expect(release(invitee.email)).resolves.toBe(true);
    await expect(release(withdrawn.email)).resolves.toBe(true);

    expect(await exists(invitee.id)).toBe(false);
    expect(await exists(withdrawn.id)).toBe(false);
    expect(await db.companyMember.count({ where: { companyId: id } })).toBe(1);
  });

  it("reports a free address as free", async () => {
    await expect(release(email())).resolves.toBe(true);
  });

  it("waits for an acceptance in flight and then leaves the account alone", async () => {
    const invite = await staffInvite();
    let commit!: () => void;
    let written!: () => void;
    const held = new Promise<void>((resolve) => { commit = resolve; });
    const updated = new Promise<void>((resolve) => { written = resolve; });
    const acceptance = db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: invite.userId }, data: { status: "ACTIVE", passwordHash: "set" } });
      written();
      await held;
    });
    await updated;
    const releasing = release(invite.email);
    await new Promise((resolve) => setTimeout(resolve, 300));
    commit();
    await acceptance;

    await expect(releasing).resolves.toBe(false);
    expect(await exists(invite.userId)).toBe(true);
    expect(await db.sellerMembership.count({ where: { sellerId: invite.sellerId } })).toBe(1);
  });

  // Registration is anonymous, so it must not be able to lock a real user's account.
  it("takes no lock on an account that is not an invitation", async () => {
    const real = await account({ status: "ACTIVE", passwordHash: "set" });
    await db.$transaction(
      async (holder) => {
        await lockUserCommerceRows(holder, [real.id]);
        await holder.$queryRaw`SELECT id FROM "User" WHERE id = ${real.id} FOR UPDATE`;
        const outcome = await Promise.race([
          release(real.email),
          new Promise((resolve) => setTimeout(() => resolve("blocked"), 4000)),
        ]);
        expect(outcome).toBe(false);
      },
      { timeout: 30000 },
    );
  });

  it("never touches an account that is more than an unaccepted invitation", async () => {
    const { id } = await company();
    const withPassword = await companyInvitee(id, { passwordHash: "set" });
    const active = await companyInvitee(id, { status: "ACTIVE" });
    const suspended = await companyInvitee(id, { status: "SUSPENDED" });
    const verified = await companyInvitee(id, { emailVerified: new Date() });
    const erased = await companyInvitee(id, { deletedAt: new Date() });
    const admin = await companyInvitee(id, { role: "ADMIN" });
    const withOrder = await companyInvitee(id);
    await db.order.create({
      data: { orderNumber: next(), userId: withOrder.id, type: "B2C", currency: "SAR", subtotal: 1, vatAmount: 0, shippingAmount: 0, total: 1, shippingAddress: {} } as never,
    });
    const withAddress = await companyInvitee(id);
    await db.address.create({
      data: { userId: withAddress.id, label: "Home", line1: "1", city: "Riyadh", country: "SA" },
    });
    const noInvitation = await account({ status: "PENDING", passwordHash: null });
    // The only member of a company an administrator opened for them.
    const founderCompany = await company(null);
    const founder = await companyInvitee(founderCompany.id);
    // A seller owner opened by an administrator, waiting to set a password.
    const sellerOwner = await account({ role: "SELLER_OWNER", status: "PENDING", passwordHash: null });
    await db.sellerProfile.create({
      data: { userId: sellerOwner.id, businessNameEn: next(), crNumber: next(), type: "DISTRIBUTOR", country: "SA", city: "Riyadh" },
    });

    for (const user of [withPassword, active, suspended, verified, erased, admin, withOrder, withAddress, noInvitation, founder, sellerOwner]) {
      await expect(release(user.email), user.email).resolves.toBe(false);
      expect(await exists(user.id), user.email).toBe(true);
    }
    await expect(registerSeller(application(withPassword.email))).rejects.toMatchObject({ field: "email" });
  });
});
