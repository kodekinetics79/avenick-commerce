import bcrypt from "bcryptjs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A lost or expired confirmation mail used to strand the address: the account
 * existed, so applying again only said it was already registered, and nothing
 * else could post another link.
 *
 * Re-applying with the SAME password now posts it again. Anything else must
 * change nothing — this route is public, so writing the submitted password over
 * the stored one would hand a stranger the account — and every case must answer
 * identically, or the answer says which addresses have accounts.
 */
const mocks = vi.hoisted(() => ({
  company: vi.fn(),
  user: vi.fn(),
  write: vi.fn(),
  release: vi.fn(async () => false),
  mint: vi.fn(() => "fresh-token"),
  confirmation: vi.fn(async () => ({ sent: true })),
  notice: vi.fn(async () => ({ sent: true })),
}));

vi.mock("@avenick/database", () => {
  const db = {
    company: { findUnique: mocks.company },
    user: { findUnique: mocks.user, create: mocks.write, update: mocks.write, updateMany: mocks.write },
    companyJoinRequest: { create: mocks.write, update: mocks.write, updateMany: mocks.write },
    // A passwordless row is looked at inside a transaction, in case it is an
    // invitation nobody accepted; this one is not releasable.
    $transaction: async (run: (tx: unknown) => unknown) => run(db),
  };
  return { CompanyStatus: { SUSPENDED: "SUSPENDED" }, db, releaseUnacceptedInvite: mocks.release };
});
vi.mock("@avenick/auth/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }),
  clientIpFrom: () => "127.0.0.1",
  RATE_LIMITS: { companyJoinRequest: {} },
  readJsonBodyResult: async (request: Request) => ({ ok: true, data: await request.json() }),
}));
vi.mock("@avenick/observability", () => ({ log: { info: vi.fn(), error: vi.fn() } }));
vi.mock("@avenick/utils/portal-config", () => ({ selfOrigin: () => "https://shop.example.test" }));
vi.mock("@/lib/password-reset", () => ({ resolvePasswordResetSecret: () => "secret" }));
vi.mock("@/lib/email-verification", () => ({ mintEmailVerificationToken: mocks.mint }));
vi.mock("@/lib/email", () => ({
  mailDeliveryConfigured: () => ({ ok: true }),
  sendJoinVerificationEmail: mocks.confirmation,
  sendAlreadyRegisteredNotice: mocks.notice,
}));

import { POST } from "../route";

const PASSWORD = "Applicant-Passw0rd!";
let passwordHash: string;
beforeAll(async () => {
  passwordHash = await bcrypt.hash(PASSWORD, 4);
});

const applicant = () => ({
  id: "user-1",
  passwordHash,
  status: "PENDING",
  deletedAt: null,
  firstName: "Stored",
  companyJoinRequest: { companyId: "company-1", status: "PENDING_EMAIL_VERIFICATION" },
});

function apply(password = PASSWORD) {
  return POST(new Request("https://shop.example.test/api/auth/register/join", {
    method: "POST",
    body: JSON.stringify({
      crNumber: "1010101010", country: "SA", firstName: "Typed", lastName: "Again",
      email: "colleague@ostora.example", password, acceptTerms: true,
    }),
  }) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.company.mockResolvedValue({ id: "company-1", nameEn: "Ostora Trading", status: "ACTIVE", emailDomains: ["ostora.example"] });
  mocks.user.mockResolvedValue(applicant());
});

describe("applying again before the address is confirmed", () => {
  it("posts a fresh confirmation link to someone who knows the password, and writes nothing", async () => {
    const response = await apply();

    expect(response.status).toBe(200);
    expect(mocks.mint).toHaveBeenCalledWith("user-1");
    expect(mocks.confirmation).toHaveBeenCalledWith({
      to: "colleague@ostora.example",
      companyName: "Ostora Trading",
      verifyUrl: "https://shop.example.test/auth/confirm-email?token=fresh-token",
      firstName: "Stored",
    });
    expect(mocks.notice).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it.each([
    ["the password is different", () => ({}), "Somebody-Elses-Passw0rd!"],
    ["the account has no password", () => ({ passwordHash: null }), PASSWORD],
    ["the account is suspended", () => ({ status: "SUSPENDED" }), PASSWORD],
    ["the account is already active", () => ({ status: "ACTIVE" }), PASSWORD],
    ["the account is deleted", () => ({ deletedAt: new Date() }), PASSWORD],
    ["there is no join request", () => ({ companyJoinRequest: null }), PASSWORD],
    ["the request was already confirmed", () => ({ companyJoinRequest: { companyId: "company-1", status: "PENDING_ADMIN_APPROVAL" } }), PASSWORD],
    ["the request is for another company", () => ({ companyJoinRequest: { companyId: "company-2", status: "PENDING_EMAIL_VERIFICATION" } }), PASSWORD],
  ])("answers identically and posts no link when %s", async (_case, change, password) => {
    const resent = await (await apply()).json();
    vi.clearAllMocks();
    mocks.user.mockResolvedValue({ ...applicant(), ...change() });

    const response = await apply(password);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(resent);
    expect(mocks.confirmation).not.toHaveBeenCalled();
    expect(mocks.mint).not.toHaveBeenCalled();
    expect(mocks.notice).toHaveBeenCalledWith({ to: "colleague@ostora.example", source: "business" });
    expect(mocks.write).not.toHaveBeenCalled();
  });
});
