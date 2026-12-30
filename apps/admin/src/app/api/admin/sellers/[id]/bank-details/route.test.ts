import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), reveal: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", () => ({
  db: { user: { findUnique: mocks.user } },
  UserRole: { ADMIN: "ADMIN", SUPER_ADMIN: "SUPER_ADMIN" },
  revealSellerBankDetails: mocks.reveal,
}));
// The real guard, so the role rule is exercised rather than assumed.
vi.mock("@avenick/auth", async () => ({
  ...(await vi.importActual<typeof import("@avenick/auth/api")>("@avenick/auth/api")),
  ADMIN_ROLES: ["ADMIN", "SUPER_ADMIN"],
}));
import * as route from "./route";

const sellerId = "cseller000000000000000001";
const details = { iban: "SA0380000000608010167519", bankName: "Example Bank", accountName: "Example Supplier", updatedAt: "2026-01-01T00:00:00.000Z" };
const call = () => route.POST(
  new NextRequest(`http://admin.test/api/admin/sellers/${sellerId}/bank-details`, { method: "POST" }),
  { params: Promise.resolve({ id: sellerId }) },
);
const signedInAs = (role: string) => mocks.user.mockResolvedValue({ role, status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "cadmin0000000000000000001" } });
  signedInAs("ADMIN");
  mocks.reveal.mockResolvedValue(details);
});

describe("seller bank details reveal", () => {
  it("answers POST only", () => {
    expect(Object.keys(route).filter((key) => /^(GET|HEAD|PUT|PATCH|DELETE)$/.test(key))).toEqual([]);
  });
  it("returns the account to an admin, uncacheable, naming the admin as actor", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).data).toEqual(details);
    expect(mocks.reveal).toHaveBeenCalledWith({ sellerId, actorId: "cadmin0000000000000000001" });
  });
  it("refuses a non-admin before reading anything", async () => {
    signedInAs("SELLER_OWNER");
    expect((await call()).status).toBe(403);
    mocks.auth.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    expect(mocks.reveal).not.toHaveBeenCalled();
  });
  it("reveals nothing when the audited read fails", async () => {
    mocks.reveal.mockRejectedValue(new Error("audit unavailable"));
    const response = await call();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain(details.iban);
  });
  it("says when there is no account to show", async () => {
    mocks.reveal.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
  });
});
