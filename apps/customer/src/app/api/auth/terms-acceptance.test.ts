import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { TERMS_VERSION } from "@avenick/types/schemas";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  companyFind: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@avenick/auth/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@avenick/auth/rate-limit")>()),
  checkRateLimit: async () => ({ ok: true, resetAt: Date.now() + 1000 }),
  clientIpFrom: () => "127.0.0.1",
}));
vi.mock("@avenick/database", () => ({
  db: {
    user: { findUnique: mocks.findUnique, create: mocks.create },
    company: { findUnique: mocks.companyFind },
    $transaction: mocks.transaction,
  },
  UserRole: { CONSUMER: "CONSUMER", COMPANY_ADMIN: "COMPANY_ADMIN", COMPANY_BUYER: "COMPANY_BUYER", COMPANY_APPROVER: "COMPANY_APPROVER", ADMIN: "ADMIN", SUPER_ADMIN: "SUPER_ADMIN", SELLER_OWNER: "SELLER_OWNER", SELLER_STAFF: "SELLER_STAFF" },
  UserStatus: { PENDING: "PENDING", ACTIVE: "ACTIVE" },
  CompanyStatus: { PENDING_VERIFICATION: "PENDING_VERIFICATION", ACTIVE: "ACTIVE", SUSPENDED: "SUSPENDED" },
  AuditAction: { CREATE: "CREATE", UPDATE: "UPDATE" },
}));
vi.mock("bcryptjs", () => ({ default: { hash: async () => "hashed" } }));
vi.mock("@avenick/observability", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));
vi.mock("@avenick/utils/portal-config", () => ({ selfOrigin: () => "https://shop.example" }));
vi.mock("@/lib/email", () => ({
  mailDeliveryConfigured: () => ({ ok: true }),
  sendAlreadyRegisteredNotice: async () => {},
  sendJoinVerificationEmail: async () => ({ sent: true }),
}));
vi.mock("@/lib/email-verification", () => ({ mintEmailVerificationToken: () => "token" }));

import { POST as consumer } from "./register/consumer/route";
import { POST as business } from "./register/business/route";
import { POST as join } from "./register/join/route";
import { POST as redeem } from "./invite/redeem/route";
import { mintInviteToken } from "@/lib/invite-token";

const person = { firstName: "Test", lastName: "Person", email: "someone@buyer.example", password: "Password1", language: "EN" };
const UID = "cinvitee0000001";

const cases = [
  { name: "consumer registration", handler: consumer, body: () => person, write: mocks.create },
  {
    name: "business registration",
    handler: business,
    body: () => ({ ...person, companyNameEn: "Test Trading", crNumber: "1010123456", industry: "OTHER", companySize: "SMALL", country: "SA", city: "Riyadh" }),
    write: mocks.create,
  },
  { name: "company join", handler: join, body: () => ({ ...person, crNumber: "1010123456", country: "SA" }), write: mocks.create },
  {
    name: "invite acceptance",
    handler: redeem,
    body: () => ({ token: mintInviteToken({ uid: UID, passwordHash: null }), password: "Password1" }),
    write: mocks.updateMany,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_SECRET", "test-signing-secret-that-is-long-enough");
  mocks.create.mockResolvedValue({ id: "user" });
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation(async (run: (tx: unknown) => unknown) =>
    run({
      user: { create: mocks.create, updateMany: mocks.updateMany },
      company: { create: async () => ({ status: "PENDING_VERIFICATION" }) },
      companyJoinRequest: { create: async () => ({}) },
      auditLog: { create: async () => ({}) },
    }),
  );
});
afterEach(() => vi.unstubAllEnvs());

describe.each(cases)("$name requires acceptance of the Terms and Privacy Policy", ({ name, handler, body, write }) => {
  beforeEach(() => {
    mocks.companyFind.mockResolvedValue(
      name === "company join" ? { id: "company", nameEn: "Buyer", status: "ACTIVE", emailDomains: ["buyer.example"] } : null,
    );
    mocks.findUnique.mockResolvedValue(
      name === "invite acceptance"
        ? {
            id: UID, passwordHash: null, role: "CONSUMER", status: "PENDING", deletedAt: null, emailVerified: null,
            companyMember: { role: "COMPANY_BUYER", isActive: true, companyId: "company", company: { id: "company", status: "ACTIVE", deletedAt: null } },
          }
        : null,
    );
  });
  const post = (extra: Record<string, unknown>) =>
    handler(new NextRequest("http://localhost/api/auth", { method: "POST", body: JSON.stringify({ ...body(), ...extra }) }));

  it.each([{}, { acceptTerms: false }, { acceptTerms: "true" }])("refuses %j and writes nothing", async (extra) => {
    const response = await post(extra);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("accept the Terms and Privacy Policy");
    expect(write).not.toHaveBeenCalled();
  });

  it("records which version was accepted and when", async () => {
    expect((await post({ acceptTerms: true })).status).toBe(200);
    const { data } = write.mock.calls[0]![0];
    expect(TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(data.termsVersion).toBe(TERMS_VERSION);
    expect(data.termsAcceptedAt).toBeInstanceOf(Date);
  });
});
