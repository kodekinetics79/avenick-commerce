import { beforeEach, describe, expect, it, vi } from "vitest";
import { sellerLandingRoute } from "../seller-home";
import { sellerHasPermission } from "../seller-permissions";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), user: vi.fn(), seller: vi.fn(), membership: vi.fn(),
}));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));
vi.mock("@avenick/database", () => ({
  DOCUMENT_UPLOAD_SELLER_STATUSES: ["ACTIVE", "PENDING_REVIEW"],
  db: {
    user: { findUnique: mocks.user }, sellerProfile: { findUnique: mocks.seller },
    sellerMembership: { findUnique: mocks.membership },
  },
}));
import {
  getSellerAccountState, requireSellerSession, requireSellerPermission,
  requireSellerActionPermission, requireSellerAnyPermission,
  requireSellerActionAnyPermission, requireSellerPermissions, ONBOARDING_SELLER_STATUSES,
} from "../auth";
import { getServerSellerContext } from "../seller-server";

const user = { id: "staff", email: "staff@test.invalid", firstName: "Staff", lastName: "Member", role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null };
const seller = { id: "organization", userId: "owner", status: "ACTIVE", deletedAt: null };
const membership = { userId: "staff", sellerId: "organization", title: "Staff", isActive: true, permissions: ["documents.view"], seller };

beforeEach(() => {
  vi.resetAllMocks();
  // JWT deliberately claims owner: durable role/membership must win.
  mocks.auth.mockResolvedValue({ user: { id: "staff", role: "SELLER_OWNER" } });
  mocks.user.mockResolvedValue(user);
  mocks.seller.mockResolvedValue(seller);
  mocks.membership.mockResolvedValue(membership);
});

describe("Task 2 durable access boundaries", () => {
  it("uses current staff permissions rather than a stale owner JWT", async () => {
    expect((await requireSellerSession()).membership.permissions).toEqual(["documents.view"]);
    const context = await getServerSellerContext();
    expect(context?.sellerId).toBe("organization");
    expect(sellerHasPermission(context!, "finance.view")).toBe(false);
  });

  it.each(["SELLER_OWNER", "SELLER_STAFF"])("denies inactive/deleted/missing durable %s accounts", async (role) => {
    for (const current of [null, { ...user, role, status: "SUSPENDED" }, { ...user, role, status: "PENDING_VERIFICATION" }, { ...user, role, deletedAt: new Date() }, { ...user, role: "CONSUMER" }]) {
      mocks.user.mockResolvedValue(current);
      await expect(requireSellerSession()).rejects.toThrow("redirect:/login");
      expect(await getServerSellerContext()).toBeNull();
      expect(await getSellerAccountState()).toBeNull();
    }
  });

  it("denies a missing staff membership", async () => {
    mocks.membership.mockResolvedValue(null);
    await expect(requireSellerSession()).rejects.toThrow("redirect:/login");
    expect(await getServerSellerContext()).toBeNull();
    expect(await getSellerAccountState()).toBeNull();
  });

  it("denies a revoked staff membership and explains it without disclosing the organization", async () => {
    mocks.membership.mockResolvedValue({ ...membership, isActive: false });
    await expect(requireSellerSession()).rejects.toThrow("redirect:/pending");
    expect(await getServerSellerContext()).toBeNull();
    expect(await getSellerAccountState()).toMatchObject({ seller: null, membership: null, accessRemoved: true });
  });

  it.each(["SELLER_OWNER", "SELLER_STAFF"])("restricts non-active %s organizations without looping the pending resolver", async (role) => {
    mocks.user.mockResolvedValue({ ...user, role });
    for (const status of ["PENDING_REVIEW", "SUSPENDED", "REJECTED"]) {
      const organization = { ...seller, status };
      mocks.seller.mockResolvedValue(organization);
      mocks.membership.mockResolvedValue({ ...membership, seller: organization });
      await expect(requireSellerSession()).rejects.toThrow("redirect:/pending");
      expect(await getServerSellerContext()).toBeNull();
      expect((await getSellerAccountState())?.seller?.status).toBe(status);
      if (status === "PENDING_REVIEW") {
        expect((await requireSellerSession({ allowedSellerStatuses: ONBOARDING_SELLER_STATUSES })).seller.status).toBe(status);
      } else {
        await expect(requireSellerSession({ allowedSellerStatuses: ONBOARDING_SELLER_STATUSES })).rejects.toThrow("redirect:/pending");
      }
    }
  });

  it("rejects a deleted organization while the pending resolver reports no organization", async () => {
    mocks.membership.mockResolvedValue({ ...membership, seller: { ...seller, deletedAt: new Date() } });
    await expect(requireSellerSession()).rejects.toThrow("redirect:/login");
    expect(await getServerSellerContext()).toBeNull();
    expect((await getSellerAccountState())?.seller).toBeNull();
  });

  it("rechecks permission revocation on every call and preserves page/action denial contracts", async () => {
    await requireSellerPermission("documents.view");
    await requireSellerAnyPermission(["documents.manage", "documents.view"]);
    await requireSellerActionAnyPermission(["documents.manage", "documents.view"]);
    mocks.membership.mockResolvedValue({ ...membership, permissions: [] });
    await expect(requireSellerPermission("documents.view")).rejects.toThrow("redirect:/forbidden");
    await expect(requireSellerAnyPermission(["documents.view"])).rejects.toThrow("redirect:/forbidden");
    await expect(requireSellerPermissions(["documents.view", "documents.manage"])).rejects.toThrow("redirect:/forbidden");
    await expect(requireSellerActionPermission("documents.view")).rejects.toThrow("Seller permission required");
    await expect(requireSellerActionAnyPermission(["documents.view"])).rejects.toThrow("Seller permission required");
  });

  it("gives a durable owner wildcard access even if the JWT still says staff", async () => {
    mocks.user.mockResolvedValue({ ...user, role: "SELLER_OWNER" });
    mocks.auth.mockResolvedValue({ user: { id: user.id, role: "SELLER_STAFF" } });
    expect((await requireSellerPermissions(["settings.manage", "finance.view"])).membership.permissions).toEqual(["*"]);
  });

  it("sends an owner without an organization to the existing account-status explanation", async () => {
    mocks.user.mockResolvedValue({ ...user, role: "SELLER_OWNER" });
    mocks.seller.mockResolvedValue(null);
    await expect(requireSellerSession()).rejects.toThrow("redirect:/pending");
    expect((await getSellerAccountState())?.seller).toBeNull();
    expect(await getServerSellerContext()).toBeNull();
  });

  it.each([
    ["analytics.view", "/analytics"], ["settings.manage", "/settings"],
    ["shipments.view", "/shipments"], ["shipments.manage", "/shipments"],
    ["returns.view", "/returns"], ["returns.manage", "/returns"],
  ])("lands %s-only staff on their authorized page", (permission, destination) => {
    expect(sellerLandingRoute([permission])).toBe(destination);
  });
});
