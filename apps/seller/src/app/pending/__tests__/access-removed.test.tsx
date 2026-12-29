import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

const mocks = vi.hoisted(() => ({ locale: "en" as "en" | "ar", user: vi.fn(), membership: vi.fn() }));

vi.mock("@/lib/auth-instance", () => ({ auth: async () => ({ user: { id: "staff" } }), signOut: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));
vi.mock("@avenick/database", () => ({
  DOCUMENT_UPLOAD_SELLER_STATUSES: ["ACTIVE", "PENDING_REVIEW"],
  db: {
    user: { findUnique: mocks.user },
    sellerMembership: { findUnique: mocks.membership },
    sellerProfile: { findUnique: vi.fn() },
    auditLog: { findFirst: vi.fn() },
  },
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getTranslations: async (namespace: "sellerRelations") =>
      createTranslator({ locale: mocks.locale, messages: mocks.locale === "ar" ? ar : en, namespace }),
  };
});

import RootPage from "../../page";
import PendingPage from "../page";

const seller = { id: "organization", userId: "owner", status: "ACTIVE", deletedAt: null, businessNameEn: "Acme" };

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.user.mockResolvedValue({ id: "staff", email: "staff@test.invalid", firstName: "S", lastName: "T", role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null });
  mocks.membership.mockResolvedValue({ userId: "staff", sellerId: "organization", title: null, isActive: false, permissions: ["orders.view"], seller });
});
afterEach(() => vi.unstubAllGlobals());

describe("a removed staff member signing in again", () => {
  it("is sent to the account page instead of back to the sign-in form", async () => {
    await expect(RootPage()).rejects.toThrow("redirect:/pending");
  });

  it.each(["en", "ar"] as const)("is told in %s that their access was removed", async (locale) => {
    mocks.locale = locale;
    const html = renderToStaticMarkup(await PendingPage()).replaceAll("&#x27;", "'");
    const copy = (locale === "ar" ? ar : en).sellerRelations.pending;
    expect(html).toContain(copy.removed.title);
    expect(html).toContain(copy.removed.body);
    expect(html).toContain(copy.signOut);
    expect(html).not.toContain(copy.noOrg.title);
  });
});
