import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withZatcaMessages } from "@avenick/utils/zatca-messages";
import shared from "../../../../../packages/utils/src/zatca-messages/en.json";
import own from "../../../messages/en.json";

/** The portal's words with the shared invoicing ones, as i18n/request.ts serves them. */
const en = { ...own, sellerInvoicing: withZatcaMessages(own.sellerInvoicing, "en") as typeof own.sellerInvoicing & typeof shared };

const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), owner: vi.fn(), membership: vi.fn(), profile: vi.fn(), state: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", async () => {
  const actual = await vi.importActual<typeof import("@avenick/database")>("@avenick/database");
  return {
    ...actual,
    db: {
      user: { findUnique: mocks.user },
      sellerProfile: { findUnique: mocks.owner },
      sellerMembership: { findUnique: mocks.membership },
    },
    getTaxProfile: mocks.profile,
    getOnboardingState: mocks.state,
    testIssuingAllowed: () => false,
  };
});
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { withZatcaMessages } = await import("@avenick/utils/zatca-messages");
  const own = (await import("../../../messages/en.json")).default;
  const messages = { ...own, sellerInvoicing: withZatcaMessages(own.sellerInvoicing, "en") as typeof own.sellerInvoicing };
  return {
    getLocale: async () => "en",
    getTranslations: async (namespace: "sellerInvoicing") => createTranslator({ locale: "en", messages, namespace }),
  };
});

import InvoicingPage from "./page";

const copy = en.sellerInvoicing;
const seller = { id: "seller-1", userId: "owner-1", status: "ACTIVE", deletedAt: null, businessNameEn: "Example Supplier", tier: "STANDARD" };

function signIn(as: "owner" | string[]) {
  const id = as === "owner" ? "owner-1" : "staff-1";
  const role = as === "owner" ? "SELLER_OWNER" : "SELLER_STAFF";
  mocks.auth.mockResolvedValue({ user: { id, role } });
  mocks.user.mockResolvedValue({ id, role, status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  mocks.owner.mockResolvedValue(seller);
  mocks.membership.mockResolvedValue({ userId: id, sellerId: seller.id, isActive: true, permissions: as === "owner" ? [] : as, seller });
}

const unit = { environment: "SANDBOX", serial: "1-x", certificateExpiresAt: null, lastError: null, activatedAt: null };
const state = (over: Record<string, unknown> = {}) => ({ status: "PROFILE_COMPLETE", profileIssues: [], unit: null, checks: [], renewal: null, ...over });
const render = async () =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{await InvoicingPage()}</NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.clearAllMocks();
  signIn("owner");
  mocks.profile.mockResolvedValue(null);
  mocks.state.mockResolvedValue(state());
});
afterEach(() => vi.unstubAllGlobals());

describe("e-invoicing setup", () => {
  it("refuses staff without settings.manage before the profile is read", async () => {
    signIn(["finance.view"]);
    await expect(InvoicingPage()).rejects.toThrow("redirect:/forbidden");
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.state).not.toHaveBeenCalled();
  });

  it("reads only the session's supplier, says what is unproven and what is missing", async () => {
    mocks.state.mockResolvedValue(state({ status: "NOT_STARTED", profileIssues: [{ field: "profile", message: "The supplier has no tax profile" }] }));
    const html = await render();
    expect(mocks.profile).toHaveBeenCalledWith("seller-1");
    expect(mocks.state.mock.calls.map((call) => call[0])).toEqual(["seller-1", "seller-1", "seller-1"]);
    expect(html).toContain(copy.setup.unproven.slice(0, 40));
    expect(html).toContain(copy.setup.missingTitle);
    // No unit can be connected yet.
    expect(html).not.toContain('name="otp"');
    for (const name of ["legalNameAr", "vatNumber", "thirdPartyAccepted", "paymentTerms", "bankDetails", "footerNote", "branchName"]) {
      expect(html).toContain(`name="${name}"`);
    }
    expect(html).not.toContain('name="logoUrl"');
  });

  it("gives only the account owner the one-time code field, empty and unremembered", async () => {
    const owner = await render();
    const inputs = owner.match(/<input[^>]*name="otp"[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(3);
    for (const input of inputs) {
      expect(input).toMatch(/autocomplete="off"/i);
      expect(input).not.toContain("value=");
    }

    signIn(["settings.manage"]);
    const staff = await render();
    expect(staff).not.toContain('name="otp"');
    expect(staff).toContain(copy.unit.ownerOnly);
  });

  it("names the step of a failed compliance check in the reader's words, and keeps the authority's", async () => {
    const checks = [{ code: "X-1", message: "Standard invoice: Example words of the authority" }];
    mocks.state.mockImplementation(async (_: string, environment: string) =>
      environment === "PRODUCTION" ? state({ checks }) : state(),
    );
    expect(await render()).toContain(`X-1 ${copy.service.stepStandardInvoice}: Example words of the authority`);
  });

  it("shows a stopped renewal with its unsent documents and a way to resume it", async () => {
    mocks.state.mockImplementation(async (_: string, environment: string) =>
      environment === "PRODUCTION"
        ? state({ status: "ACTIVE", unit: { ...unit, environment, lastError: "Renewal stopped" }, renewal: { status: "COMPLIANCE_ISSUED", unsent: 2 } })
        : state(),
    );
    const html = await render();
    expect(html).toContain(copy.unit.renewalTitle);
    expect(html).toContain(copy.unit.resume);
    expect(html).toContain("Renewal stopped");
    expect(html).toContain('name="replaceActive"');
    expect(html).toContain(copy.unit.replaceWarning);
  });
});
