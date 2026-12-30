import { beforeEach, describe, expect, it, vi } from "vitest";
import { SELLER_STAFF_PERMISSIONS } from "../../../../../../packages/database/src/services/seller-staff";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), invite: vi.fn(), remove: vi.fn(), rate: vi.fn(), send: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireSellerSession: mocks.session }));
vi.mock("@/lib/staff-invitation-email", () => ({ sendStaffInvitationEmail: mocks.send }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
  getLocale: async () => "en",
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
vi.mock("@avenick/auth/rate-limit", () => ({ RATE_LIMITS: { sellerStaffInvite: {} }, checkRateLimit: mocks.rate }));
vi.mock("@avenick/database", () => ({
  SellerStaffError: class extends Error {
    constructor(public code: string) { super(code); }
  },
  inviteSellerStaff: mocks.invite,
  removeSellerStaff: mocks.remove,
  revokeSellerStaffInvitation: vi.fn(),
  restoreSellerStaff: vi.fn(),
  updateSellerStaffPermissions: vi.fn(),
}));

import { inviteStaffAction, removeStaffAction } from "../actions";
import { PERMISSION_GROUPS } from "../permission-groups";

const asOwner = () => mocks.session.mockResolvedValue({ userId: "owner", seller: { id: "store", userId: "owner" } });
const form = (email = "new@example.test", permissions = ["orders.view"]) => {
  const data = new FormData();
  data.set("email", email);
  data.set("title", "Warehouse");
  for (const permission of permissions) data.append("permissions", permission);
  return data;
};

beforeEach(() => {
  vi.resetAllMocks();
  asOwner();
  mocks.rate.mockResolvedValue({ ok: true });
  mocks.invite.mockResolvedValue({ token: "t".repeat(64), email: "new@example.test", sellerNameEn: "Store", sellerNameAr: null });
  mocks.send.mockResolvedValue(false);
});

describe("team actions", () => {
  it("offers every grantable permission exactly once", () => {
    const offered = PERMISSION_GROUPS.flatMap((group) => group.permissions);
    expect([...offered].sort()).toEqual([...SELLER_STAFF_PERMISSIONS].sort());
  });

  it("returns the link token and says whether an email went out", async () => {
    expect(await inviteStaffAction(form())).toEqual({ ok: true, token: "t".repeat(64), email: "new@example.test", emailed: false });
    expect(mocks.invite).toHaveBeenCalledWith({
      sellerId: "store", actorId: "owner", email: "new@example.test", title: "Warehouse", permissions: ["orders.view"],
    });
  });

  it("refuses staff before touching the team", async () => {
    mocks.session.mockResolvedValue({ userId: "staff", seller: { id: "store", userId: "owner" } });
    expect(await inviteStaffAction(form())).toEqual({ ok: false, error: "errors.NOT_OWNER" });
    expect(await removeStaffAction("membership")).toEqual({ ok: false, error: "errors.NOT_OWNER" });
    expect(mocks.invite).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("stops at the rate limit and at a malformed address", async () => {
    expect(await inviteStaffAction(form("not-an-email"))).toMatchObject({ ok: false, error: "errors.INVALID_INPUT" });
    mocks.rate.mockResolvedValue({ ok: false });
    expect(await inviteStaffAction(form())).toEqual({ ok: false, error: "errors.rateLimited" });
    expect(mocks.invite).not.toHaveBeenCalled();
  });
});
