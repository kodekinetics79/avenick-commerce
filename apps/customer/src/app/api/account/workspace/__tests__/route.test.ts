import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  findUnique: vi.fn(),
  isSessionRevoked: vi.fn(() => false),
  sessionIssuedAtSeconds: vi.fn(() => 100),
}));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", () => ({ db: { user: { findUnique: mocks.findUnique } } }));
vi.mock("@avenick/auth/session-revocation", () => ({
  isSessionRevoked: mocks.isSessionRevoked,
  sessionIssuedAtSeconds: mocks.sessionIssuedAtSeconds,
}));

import { GET } from "../route";

const activeUser = {
  role: "CONSUMER",
  status: "ACTIVE",
  deletedAt: null,
  sessionsValidAfter: null,
  companyMember: {
    role: "COMPANY_BUYER",
    isActive: true,
    company: {
      id: "company-1",
      nameEn: "Acme Industrial",
      nameAr: null,
      status: "ACTIVE",
      deletedAt: null,
    },
  },
  companyJoinRequest: null,
};

describe("GET /api/account/workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isSessionRevoked.mockReturnValue(false);
    mocks.auth.mockResolvedValue({ user: { id: "buyer-1" } });
    mocks.findUnique.mockResolvedValue(activeUser);
  });

  it("requires an authenticated user", async () => {
    mocks.auth.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Authentication required",
    });
  });

  it("returns the durable active workspace projection, not a session role", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: {
        state: "active",
        company: { id: "company-1", nameEn: "Acme Industrial", nameAr: null },
      },
    });
    expect(mocks.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "buyer-1" } }),
    );
  });

  it("returns a safe pending projection for an application without a membership", async () => {
    mocks.findUnique.mockResolvedValue({
      ...activeUser,
      status: "PENDING",
      companyMember: null,
      companyJoinRequest: {
        status: "PENDING_ADMIN_APPROVAL",
        company: activeUser.companyMember.company,
      },
    });
    const response = await GET();
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { state: "pending" },
    });
  });

  it("refuses a session issued before the account's revocation cutoff", async () => {
    mocks.isSessionRevoked.mockReturnValue(true);
    const response = await GET();
    expect(response.status).toBe(401);
  });
});

it("returns a sanitized private response when the workspace database read fails", async () => {
  mocks.auth.mockResolvedValue({ user: { id: "buyer-1" } });
  mocks.findUnique.mockRejectedValueOnce(new Error("postgresql://internal/secret"));
  const response = await GET();
  expect(response.status).toBe(500);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ success: false, error: "Unable to load account workspace" });
});
