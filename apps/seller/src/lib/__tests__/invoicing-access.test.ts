import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  seller: vi.fn(),
  membership: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@avenick/database", () => ({
  db: {
    user: { findUnique: mocks.user },
    sellerProfile: { findUnique: mocks.seller },
    sellerMembership: { findUnique: mocks.membership },
  },
  DOCUMENT_UPLOAD_SELLER_STATUSES: ["ACTIVE"],
}));

import { invoicingActor } from "@/lib/invoicing-access";

const seller = { id: "cseller0001", userId: "cowner0001", status: "ACTIVE", deletedAt: null };
const account = (id: string, role: string) => ({ id, role, status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
const signIn = (id: string, role: string, tokenRole = role) => {
  mocks.auth.mockResolvedValue({ user: { id, role: tokenRole } });
  mocks.user.mockResolvedValue(account(id, role));
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.seller.mockResolvedValue(seller);
});

describe("who may sign or change tax records", () => {
  it("lets the account owner in, naming the supplier and the actor from the session", async () => {
    signIn("cowner0001", "SELLER_OWNER");
    expect(await invoicingActor()).toEqual({ supplierKey: "cseller0001", actorId: "cowner0001", isOwner: true });
  });

  it("lets staff with settings.manage in, but not as the owner", async () => {
    signIn("cstaff00001", "SELLER_STAFF");
    mocks.membership.mockResolvedValue({ userId: "cstaff00001", isActive: true, permissions: ["settings.manage"], seller });
    expect(await invoicingActor()).toEqual({ supplierKey: "cseller0001", actorId: "cstaff00001", isOwner: false });
  });

  it("refuses staff without settings.manage, whatever else they hold", async () => {
    signIn("cstaff00001", "SELLER_STAFF");
    mocks.membership.mockResolvedValue({ userId: "cstaff00001", isActive: true, permissions: ["finance.view"], seller });
    expect(await invoicingActor()).toEqual({ refused: true });
  });

  it("refuses a platform account", async () => {
    signIn("cadmin00001", "ADMIN");
    await expect(invoicingActor()).rejects.toThrow("redirect:/login");
  });

  it("refuses a platform session opened over a seller account", async () => {
    signIn("cowner0001", "SELLER_OWNER", "ADMIN");
    expect(await invoicingActor()).toEqual({ refused: true });
  });
});
