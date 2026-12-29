import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
const mail = vi.hoisted(() => ({ reset: vi.fn(), confirmation: vi.fn() }));
vi.mock("@/lib/email", () => ({
  mailDeliveryConfigured: () => ({ ok: true }), recipientRef: () => "local-audit",
  sendAlreadyRegisteredNotice: async () => ({ sent: true }),
  sendPasswordResetEmail: mail.reset, sendJoinVerificationEmail: mail.confirmation,
  sendJoinRequestPendingEmail: async () => ({ sent: true }),
}));
import { POST as consumer } from "./register/consumer/route";
import { POST as business } from "./register/business/route";
import { POST as join } from "./register/join/route";
import { POST as confirm } from "./register/join/verify/route";
import { POST as requestReset } from "./password-reset/request/route";
import { POST as reset } from "./password-reset/redeem/route";
import { POST as accept } from "./invite/redeem/route";
import { mintInviteToken } from "@/lib/invite-token";
import { mintEmailVerificationToken } from "@/lib/email-verification";

const run = integrationSuite();
const stamp = `identity-${Date.now()}`;
const password = "LocalIdentity2026!";
const firstName = "Identity", lastName = "Audit";
const ids: string[] = [];
let companyId = "", consumerId = "";
const request = (data: unknown) => new NextRequest("http://localhost/api/auth/audit", { method: "POST", body: JSON.stringify(data) });

run("customer registration, mailbox confirmation, invite and password recovery with PostgreSQL", () => {
  vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });
  beforeAll(() => {
    vi.stubEnv("AUTH_SECRET", "local-identity-test-secret");
    vi.stubEnv("NEXT_PUBLIC_CUSTOMER_PORTAL_URL", "http://localhost:13228");
    mail.reset.mockResolvedValue({ sent: true }); mail.confirmation.mockResolvedValue({ sent: true });
  });
  afterAll(async () => {
    const users = await db.user.findMany({ where: { email: { startsWith: stamp } }, select: { id: true } });
    ids.push(...users.map(user => user.id));
    await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await db.notification.deleteMany({ where: { userId: { in: ids } } });
    await db.companyJoinRequest.deleteMany({ where: { userId: { in: ids } } });
    await db.companyMember.deleteMany({ where: { userId: { in: ids } } });
    if (companyId) await db.company.delete({ where: { id: companyId } });
    await db.session.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    vi.unstubAllEnvs();
  });
  it("creates a consumer, preserves the password on duplicate registration, and records locale", async () => {
    const data = { email: `${stamp}-consumer@example.test`, password, firstName, lastName, language: "EN", acceptTerms: true };
    expect((await consumer(request(data))).status).toBe(200);
    const user = await db.user.findUniqueOrThrow({ where: { email: data.email } }); consumerId = user.id;
    expect(user).toMatchObject({ role: "CONSUMER", status: "ACTIVE", language: "EN" });
    expect(await bcrypt.compare(password, user.passwordHash!)).toBe(true);
    expect((await consumer(request({ ...data, password: "DifferentPassword2026!" }))).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash).toBe(user.passwordHash);
  });
  it("creates a pending-verification company and its active founder membership", async () => {
    const response = await business(request({ companyNameEn: stamp, crNumber: stamp, industry: "MANUFACTURING", companySize: "SMALL", country: "AE", city: "Dubai", firstName, lastName, email: `${stamp}-founder@audit-corp.test`, password, language: "EN", acceptTerms: true }));
    expect(response.status).toBe(200);
    const company = await db.company.findFirstOrThrow({ where: { nameEn: stamp }, include: { members: { include: { user: true } } } });
    companyId = company.id;
    expect(company.status).toBe("PENDING_VERIFICATION");
    expect(company.members[0]).toMatchObject({ role: "COMPANY_ADMIN", isActive: true, user: { status: "ACTIVE" } });
    await db.company.update({ where: { id: companyId }, data: { status: "ACTIVE", emailDomains: ["audit-corp.test"] } });
  });
  it("confirms a join request once without granting company membership", async () => {
    const email = `${stamp}-applicant@audit-corp.test`;
    expect((await join(request({ crNumber: stamp, country: "AE", email, firstName, lastName, password, requestedRole: "COMPANY_BUYER", acceptTerms: true }))).status).toBe(200);
    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { companyJoinRequest: true } });
    expect(user.companyJoinRequest?.status).toBe("PENDING_EMAIL_VERIFICATION");
    const token = mintEmailVerificationToken(user.id);
    expect((await confirm(request({ token }))).status).toBe(200);
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id }, include: { companyJoinRequest: true, companyMember: true } });
    expect(after.companyJoinRequest?.status).toBe("PENDING_ADMIN_APPROVAL");
    expect(after.emailVerified).not.toBeNull(); expect(after.companyMember).toBeNull();
    expect((await confirm(request({ token }))).status).toBe(400);
  });
  it("accepts a valid invitation once with the durable invited role", async () => {
    const user = await db.user.create({ data: { email: `${stamp}-invite@audit-corp.test`, firstName, lastName, status: "PENDING", role: "COMPANY_BUYER", companyMember: { create: { companyId, role: "COMPANY_BUYER", isActive: true } } } });
    const token = mintInviteToken({ uid: user.id, passwordHash: null });
    expect((await accept(request({ token, password, role: "SUPER_ADMIN", acceptTerms: true }))).status).toBe(200);
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after).toMatchObject({ role: "COMPANY_BUYER", status: "ACTIVE" });
    expect(await bcrypt.compare(password, after.passwordHash!)).toBe(true);
    expect((await accept(request({ token, password, acceptTerms: true }))).status).toBe(400);
  });
  it("requests locally mocked reset mail, updates the password, revokes sessions and rejects replay", async () => {
    await db.session.create({ data: { userId: consumerId, token: stamp, expiresAt: new Date(Date.now() + 60000) } });
    expect((await requestReset(request({ email: `${stamp}-consumer@example.test` }))).status).toBe(200);
    const token = new URL(mail.reset.mock.calls[0]![0].resetUrl).searchParams.get("token");
    expect((await reset(request({ token, password: "ChangedIdentity2026!" }))).status).toBe(200);
    const user = await db.user.findUniqueOrThrow({ where: { id: consumerId } });
    expect(await bcrypt.compare("ChangedIdentity2026!", user.passwordHash!)).toBe(true);
    expect(user.sessionsValidAfter).not.toBeNull();
    expect(await db.session.count({ where: { userId: consumerId } })).toBe(0);
    expect((await reset(request({ token, password }))).status).toBe(400);
    expect((await requestReset(request({ email: `${stamp}-absent@example.test` }))).status).toBe(200);
  });
});
