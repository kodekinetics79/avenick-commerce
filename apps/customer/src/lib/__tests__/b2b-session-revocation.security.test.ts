import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  memberFindUnique: vi.fn(),
}));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/backend", () => ({
  cookieHeaderFromStore: vi.fn(() => ""),
  fetchBackendJsonWithCookies: vi.fn(),
}));
vi.mock("@avenick/database", () => ({
  db: { companyMember: { findUnique: mocks.memberFindUnique } },
}));

import { getB2BContext } from "../b2b";
import { getServerB2BContext } from "../b2b-server";

const CUTOFF = new Date("2026-12-09T12:00:00.000Z");
const member = {
  userId: "member-1",
  companyId: "company-1",
  role: "COMPANY_BUYER",
  isActive: true,
  company: { status: "ACTIVE", deletedAt: null },
  user: {
    role: "COMPANY_BUYER",
    status: "ACTIVE",
    deletedAt: null,
    sessionsValidAfter: CUTOFF,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.memberFindUnique.mockResolvedValue(member);
});

describe.each([
  ["server-component context", getServerB2BContext],
  ["form-action context", getB2BContext],
] as const)("%s", (_label, resolveContext) => {
  it("rejects a session issued before the password-reset cutoff", async () => {
    mocks.auth.mockResolvedValue({
      user: { id: "member-1" },
      authAt: Math.floor(Date.parse("2026-12-09T11:59:59.000Z") / 1000),
    });

    await expect(resolveContext()).resolves.toBeNull();
  });

  it("keeps an unrevoked member's company authority", async () => {
    mocks.auth.mockResolvedValue({
      user: { id: "member-1" },
      authAt: Math.floor(Date.parse("2026-12-09T12:00:01.000Z") / 1000),
    });

    await expect(resolveContext()).resolves.toMatchObject({
      userId: "member-1",
      companyId: "company-1",
    });
  });
});
