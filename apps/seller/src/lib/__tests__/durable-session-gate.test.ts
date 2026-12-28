import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  seller: vi.fn(),
  membership: vi.fn(),
}));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", () => ({
  db: {
    user: { findUnique: mocks.user },
    sellerProfile: { findUnique: mocks.seller },
    sellerMembership: { findUnique: mocks.membership },
  },
  DOCUMENT_UPLOAD_SELLER_STATUSES: ["PENDING_REVIEW", "ACTIVE"],
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));

import { getServerSellerContext } from "../seller-server";
import { getSellerAccountState, requireSellerSession } from "../auth";

const cutoff = new Date("2026-12-26T12:00:00Z");
const at = cutoff.getTime() / 1000;
const seller = { id: "seller", status: "ACTIVE", deletedAt: null };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.seller.mockResolvedValue(seller);
  mocks.membership.mockResolvedValue({
    userId: "actor",
    sellerId: "seller",
    isActive: true,
    permissions: ["orders.view"],
    seller,
  });
});

describe.each(["SELLER_OWNER", "SELLER_STAFF"])("seller durable session: %s", (role) => {
  beforeEach(() => {
    mocks.user.mockResolvedValue({
      id: "actor",
      role,
      status: "ACTIVE",
      deletedAt: null,
      sessionsValidAfter: cutoff,
    });
  });

  it.each([at - 1, undefined])(
    "refuses revoked or undated sessions (authAt=%s) at all three gates",
    async (authAt) => {
      mocks.auth.mockResolvedValue({ user: { id: "actor", role }, authAt });
      expect(await getServerSellerContext()).toBeNull();
      expect(await getSellerAccountState()).toBeNull();
      await expect(requireSellerSession()).rejects.toThrow("REDIRECT /login");
      expect(mocks.seller).not.toHaveBeenCalled();
      expect(mocks.membership).not.toHaveBeenCalled();
    },
  );

  it.each(["fresh", "no-cutoff"])("preserves %s access at all three gates", async (kind) => {
    mocks.auth.mockResolvedValue({
      user: { id: "actor", role },
      ...(kind === "fresh" ? { authAt: at + 1 } : {}),
    });
    if (kind === "no-cutoff")
      mocks.user.mockResolvedValue({
        id: "actor",
        role,
        status: "ACTIVE",
        deletedAt: null,
        sessionsValidAfter: null,
      });
    expect(await getServerSellerContext()).toMatchObject({ userId: "actor", sellerId: "seller" });
    expect(await getSellerAccountState()).toMatchObject({ user: { id: "actor" }, seller });
    expect(await requireSellerSession()).toMatchObject({ userId: "actor", seller });
    expect(mocks.user).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ sessionsValidAfter: true }) }),
    );
  });
});
