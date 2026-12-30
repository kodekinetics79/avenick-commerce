import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyInviteToken } from "@avenick/auth/invite-token";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  invite: vi.fn(),
  remove: vi.fn(),
  rateLimit: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireSellerSession: mocks.session }));
vi.mock("@avenick/database", () => ({
  SellerStaffError: class extends Error {
    constructor(readonly code: string) { super(code); }
  },
  inviteSellerStaff: mocks.invite,
  removeSellerStaff: mocks.remove,
}));
vi.mock("@avenick/auth/rate-limit", () => ({
  RATE_LIMITS: { sellerStaffInvite: { name: "seller-staff-invite" } }, checkRateLimit: mocks.rateLimit,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn().mockResolvedValue((key: string) => key),
  getLocale: vi.fn().mockResolvedValue("en"),
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
import { SellerStaffError } from "@avenick/database";
import { inviteStaffAction, removeStaffAction } from "./actions";

function form(values: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) for (const item of [value].flat()) data.append(key, item);
  return data;
}
const invitation = () => form({
  email: "new@example.test", firstName: "Sara", lastName: "Staff", title: "Buyer", permissions: ["orders.view", "rfqs.view"],
});
const created = { membershipId: "seat1", userId: "cstaff0001", email: "new@example.test", needsInvitation: true, firstName: "Sara", sellerNameEn: "Acme", sellerNameAr: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_SECRET", "test-signing-secret-that-is-long-enough");
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("RESEND_FROM_EMAIL", "Avenick <no-reply@example.test>");
  vi.stubEnv("NEXT_PUBLIC_CUSTOMER_PORTAL_URL", "https://shop.example.test");
  vi.stubEnv("NEXT_PUBLIC_SELLER_PORTAL_URL", "https://seller.example.test");
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ id: "email_1" }) });
  mocks.session.mockResolvedValue({ seller: { id: "cseller0001" }, userId: "cowner0001", userRole: "SELLER_OWNER" });
  mocks.rateLimit.mockResolvedValue({ ok: true });
  mocks.invite.mockResolvedValue(created);
  mocks.remove.mockResolvedValue({ userId: "cstaff0001" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("inviting staff", () => {
  it("creates the seat for the session's own seller and mails a working setup link", async () => {
    expect(await inviteStaffAction({}, invitation())).toEqual({ ok: true, message: "team.invited" });
    expect(mocks.invite).toHaveBeenCalledWith({
      sellerId: "cseller0001", actorId: "cowner0001", email: "new@example.test",
      firstName: "Sara", lastName: "Staff", title: "Buyer", permissions: ["orders.view", "rfqs.view"],
    });
    const body = JSON.parse(mocks.fetch.mock.calls[0]![1].body);
    expect(body.to).toEqual(["new@example.test"]);
    const token = /accept-invite\?token=([^"&]+)/.exec(body.html)![1]!;
    expect(verifyInviteToken(decodeURIComponent(token))).toMatchObject({ ok: true, payload: { uid: "cstaff0001" } });
  });

  it("refuses staff before anything is written or counted", async () => {
    mocks.session.mockResolvedValue({ seller: { id: "cseller0001" }, userId: "cstaff0009", userRole: "SELLER_STAFF" });
    expect(await inviteStaffAction({}, invitation())).toEqual({ error: "team.errors.NOT_AUTHORIZED" });
    expect(await removeStaffAction({}, form({ membershipId: "seat1" }))).toEqual({ error: "team.errors.NOT_AUTHORIZED" });
    expect(mocks.invite).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.rateLimit).not.toHaveBeenCalled();
  });

  it("creates nothing when this deployment cannot send the invitation", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect(await inviteStaffAction({}, invitation())).toEqual({ error: "team.errors.emailUnavailable" });
    expect(mocks.invite).not.toHaveBeenCalled();
  });

  it("says so when the seat was saved but the mail was refused", async () => {
    mocks.fetch.mockResolvedValue({ ok: false, json: async () => ({}) });
    expect(await inviteStaffAction({}, invitation())).toEqual({ error: "team.errors.notSent" });
  });

  it("mails nothing to a member who already has a password", async () => {
    mocks.invite.mockResolvedValue({ ...created, needsInvitation: false });
    expect(await inviteStaffAction({}, invitation())).toEqual({ ok: true, message: "team.restored" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("states the service's refusal", async () => {
    mocks.invite.mockRejectedValue(new SellerStaffError("EMAIL_TAKEN", "taken"));
    expect(await inviteStaffAction({}, invitation())).toEqual({ error: "team.errors.EMAIL_TAKEN" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("is rate limited per seller", async () => {
    mocks.rateLimit.mockResolvedValue({ ok: false });
    expect(await inviteStaffAction({}, invitation())).toEqual({ error: "team.errors.rateLimited" });
    expect(mocks.rateLimit).toHaveBeenCalledWith({ name: "seller-staff-invite" }, "cseller0001");
    expect(mocks.invite).not.toHaveBeenCalled();
  });
});

describe("removing staff", () => {
  it("removes only from the session's own seller", async () => {
    expect(await removeStaffAction({}, form({ membershipId: "seat1", sellerId: "cforeign01" }))).toEqual({ ok: true, message: "team.removed" });
    expect(mocks.remove).toHaveBeenCalledWith({ sellerId: "cseller0001", actorId: "cowner0001", membershipId: "seat1" });
  });
});
