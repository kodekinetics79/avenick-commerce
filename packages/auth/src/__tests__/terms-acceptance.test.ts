import { beforeEach, describe, expect, it, vi } from "vitest";
import { TERMS_VERSION } from "@avenick/types/schemas";

const h = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn() }));
vi.mock("@avenick/database", () => ({ db: { user: h } }));

import { acceptCurrentTerms, needsTermsAcceptance } from "../terms-acceptance";

const session = { user: { id: "user-1" }, authAt: 2_000 };
const account = { id: "user-1", role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null, termsVersion: null as string | null };

beforeEach(() => {
  h.findUnique.mockReset().mockResolvedValue(account);
  h.update.mockReset().mockResolvedValue({});
});

describe("needsTermsAcceptance", () => {
  it.each([null, "2025-01-01"])("asks a signed-in account that accepted %s", async (termsVersion) => {
    h.findUnique.mockResolvedValue({ ...account, termsVersion });
    await expect(needsTermsAcceptance(session)).resolves.toBe(true);
    expect(h.findUnique.mock.calls[0]![0].where).toEqual({ id: "user-1" });
  });

  it("leaves an account on the current version alone", async () => {
    h.findUnique.mockResolvedValue({ ...account, termsVersion: TERMS_VERSION });
    await expect(needsTermsAcceptance(session)).resolves.toBe(false);
  });

  it("does not read anything for a visitor who is not signed in", async () => {
    await expect(needsTermsAcceptance(null)).resolves.toBe(false);
    expect(h.findUnique).not.toHaveBeenCalled();
  });

  it("stays quiet rather than breaking the page when the database is unreachable", async () => {
    h.findUnique.mockRejectedValue(new Error("connection refused"));
    await expect(needsTermsAcceptance(session)).resolves.toBe(false);
  });
});

describe("acceptCurrentTerms", () => {
  it("records the current version and time for the signed-in account", async () => {
    await expect(acceptCurrentTerms(session)).resolves.toBe(true);
    expect(h.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { termsVersion: TERMS_VERSION, termsAcceptedAt: expect.any(Date) },
    });
  });

  it.each([
    ["signed out", null, account, undefined],
    ["suspended", session, { ...account, status: "SUSPENDED" }, undefined],
    ["deleted", session, { ...account, deletedAt: new Date() }, undefined],
    ["signed in before a session revocation", session, { ...account, sessionsValidAfter: new Date(3_000_000) }, undefined],
    ["outside the portal's roles", session, account, ["SELLER_OWNER"]],
  ] as const)("writes nothing for an account that is %s", async (_label, identity, row, roles) => {
    h.findUnique.mockResolvedValue(row);
    await expect(acceptCurrentTerms(identity, roles)).resolves.toBe(false);
    expect(h.update).not.toHaveBeenCalled();
  });
});
