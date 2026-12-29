import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { db, inviteSellerStaff } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

/**
 * A pending invitation must not stop the owner of the address registering, and
 * registering must not hand them anything the invitation offered.
 */
const mail = vi.hoisted(() => ({ alreadyRegistered: vi.fn() }));
vi.mock("@/lib/email", () => ({
  mailDeliveryConfigured: () => ({ ok: true }), recipientRef: () => "local-audit",
  sendAlreadyRegisteredNotice: mail.alreadyRegistered,
  sendJoinVerificationEmail: async () => ({ sent: true }),
}));
vi.mock("@avenick/auth/rate-limit", async (original) => ({
  ...(await original<typeof import("@avenick/auth/rate-limit")>()),
  checkRateLimit: async () => ({ ok: true, resetAt: Date.now() + 1000 }),
}));
import { POST as consumer } from "./register/consumer/route";
import { POST as business } from "./register/business/route";
import { POST as join } from "./register/join/route";
import { POST as accept } from "./invite/redeem/route";
import { mintInviteToken } from "@/lib/invite-token";

const run = integrationSuite();
const stamp = `ia-${Date.now()}`; // short: a CR number is at most 30 characters
const domain = `${stamp}.test`;
const password = "LocalIdentity2026!";
const person = { firstName: "Real", lastName: "Owner", password, language: "EN", acceptTerms: true };
let seq = 0;
const next = () => `${stamp}-${(seq += 1)}`;
const request = (data: unknown) => new NextRequest("http://localhost/api/auth/audit", { method: "POST", body: JSON.stringify(data) });
let companyId = "";
const companyCr = `${stamp}-cr`;
let seller = { sellerId: "", ownerId: "" };

const registrations = [
  { name: "consumer", register: (email: string) => consumer(request({ ...person, email })) },
  {
    name: "business",
    register: (email: string) =>
      business(request({ ...person, email, companyNameEn: next(), crNumber: next(), industry: "OTHER", companySize: "SMALL", country: "AE", city: "Dubai" })),
  },
  {
    name: "company join",
    register: (email: string) => join(request({ ...person, email, crNumber: companyCr, country: "AE", requestedRole: "COMPANY_BUYER" })),
  },
];

const invitations = [
  {
    name: "a seller staff invitation",
    invite: async (email: string) =>
      (await inviteSellerStaff({ ...seller, actorId: seller.ownerId, email, firstName: "Sara", lastName: "Staff", permissions: ["dashboard.view"] })).userId,
  },
  {
    name: "a company team invitation",
    invite: async (email: string) =>
      (await db.user.create({
        data: { email, firstName: "Sam", lastName: "Invitee", role: "CONSUMER", status: "PENDING", companyMember: { create: { companyId, role: "COMPANY_ADMIN" } } },
      })).id,
  },
];

const answer = async (response: Response) => ({ status: response.status, body: await response.json() });

run("registering an address that holds a pending invitation", () => {
  vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });
  beforeAll(async () => {
    vi.stubEnv("AUTH_SECRET", "local-identity-test-secret");
    vi.stubEnv("NEXT_PUBLIC_CUSTOMER_PORTAL_URL", "http://localhost:13228");
    mail.alreadyRegistered.mockResolvedValue({ sent: true });
    const account = (role: "SELLER_OWNER" | "CONSUMER") =>
      db.user.create({ data: { email: `${next()}@example.test`, firstName: "Org", lastName: "Owner", role, status: "ACTIVE", passwordHash: "set" } });
    const owner = await account("SELLER_OWNER");
    const profile = await db.sellerProfile.create({
      data: { userId: owner.id, businessNameEn: next(), crNumber: next(), type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" },
    });
    seller = { sellerId: profile.id, ownerId: owner.id };
    const admin = await account("CONSUMER");
    companyId = (await db.company.create({
      data: {
        nameEn: stamp, crNumber: companyCr, industry: "OTHER", size: "SMALL", country: "AE", city: "Dubai", status: "ACTIVE",
        emailDomains: [domain], members: { create: { userId: admin.id, role: "COMPANY_ADMIN" } },
      },
    })).id;
  });
  afterAll(() => vi.unstubAllEnvs());

  describe.each(invitations)("$name", ({ invite }) => {
    it.each(registrations)("does not block $name registration and grants nothing", async ({ name, register }) => {
      const fresh = await answer(await register(`${next()}@${domain}`));
      expect(fresh).toMatchObject({ status: 200, body: { success: true } });
      const email = `${next()}@${domain}`;
      const invitedId = await invite(email);
      const link = mintInviteToken({ uid: invitedId, passwordHash: null });
      mail.alreadyRegistered.mockClear();

      expect(await answer(await register(email))).toEqual(fresh);

      expect(mail.alreadyRegistered).not.toHaveBeenCalled();
      const user = await db.user.findUniqueOrThrow({
        where: { email },
        include: { sellerMemberships: true, companyMember: true, companyJoinRequest: true },
      });
      expect(user.id).not.toBe(invitedId);
      expect(await db.user.count({ where: { id: invitedId } })).toBe(0);
      expect(await bcrypt.compare(password, user.passwordHash!)).toBe(true);
      expect(user.role).toBe("CONSUMER");
      expect(user.sellerMemberships).toEqual([]);
      // Only business registration makes a membership: of the company it just founded.
      expect(user.companyMember?.companyId).not.toBe(companyId);
      expect(Boolean(user.companyMember)).toBe(name === "business");
      expect(user.status).toBe(name === "company join" ? "PENDING" : "ACTIVE");
      expect((await accept(request({ token: link, password: "Attacker2026!!", acceptTerms: true }))).status).toBe(400);
    });
  });

  it.each(registrations)("$name registration leaves an accepted staff account untouched", async ({ register }) => {
    const email = `${next()}@${domain}`;
    const userId = await invitations[0]!.invite(email);
    await db.user.update({ where: { id: userId }, data: { status: "ACTIVE", passwordHash: "set" } });
    const fresh = await answer(await register(`${next()}@${domain}`));

    expect(await answer(await register(email))).toEqual(fresh);

    expect(await db.user.findUniqueOrThrow({ where: { email }, include: { sellerMemberships: true } }))
      .toMatchObject({ id: userId, role: "SELLER_STAFF", passwordHash: "set", sellerMemberships: [{ sellerId: seller.sellerId }] });
  });
});
