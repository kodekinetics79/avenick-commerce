import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  documents: vi.fn(),
  products: vi.fn(),
  orders: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireSellerAnyPermission: mocks.context }));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () =>
    createTranslator({ locale: "en", messages: en, namespace: "sellerRelations" }),
}));
vi.mock("@avenick/database", () => ({
  SELLER_DOCUMENT_TYPES: ["COMMERCIAL_REGISTRATION", "TRADE_LICENSE", "VAT_CERTIFICATE"],
  SELLER_DOCUMENT_TYPE_LABELS: {},
  SUPERSEDED_REJECTION_REASON: "Superseded",
  documentMissingRequiredExpiry: (doc: { type: string; expiryDate: Date | null }) =>
    doc.type === "TRADE_LICENSE" && !doc.expiryDate,
  db: {
    sellerDocument: { findMany: mocks.documents },
    product: { count: mocks.products },
    orderItem: { count: mocks.orders },
  },
}));
import OnboardingPage from "../page";

const seller = {
  id: "seller",
  userId: "owner",
  businessNameEn: "Supplier",
  businessNameAr: null,
  description: null,
  logo: null,
  vatNumber: null,
  bankDetails: null,
  tier: "STANDARD",
  status: "ACTIVE",
};
const context = (permissions: string[], userId = "staff") => ({
  seller,
  userId,
  membership: { permissions },
});
const render = async () =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {await OnboardingPage()}
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("React", React);
  mocks.documents.mockResolvedValue([]);
  mocks.products.mockResolvedValue(3);
  mocks.orders.mockResolvedValue(7);
  mocks.context.mockResolvedValue(context(["documents.view"]));
});
afterEach(() => vi.unstubAllGlobals());

describe("onboarding capability-aware actions", () => {
  it("does not offer upload links to document viewers", async () => {
    const html = await render();
    expect(html).toContain('href="/documents"');
    expect(html).not.toContain('href="/documents?upload=1"');
    expect(html).not.toContain('href="/settings"');
    expect(html).not.toContain('href="/products"');
    expect(html).not.toContain('href="/orders"');
  });

  it("does not query or disclose other capabilities' readiness to document-only staff", async () => {
    const html = await render();
    expect(mocks.products).not.toHaveBeenCalled();
    expect(mocks.orders).not.toHaveBeenCalled();
    expect(html.includes("7 order lines")).toBe(false);
    expect(html.includes("3 products")).toBe(false);
    expect(html.includes("Payout details")).toBe(false);
    expect(html.includes("Overall progress")).toBe(false);
  });

  it("preserves upload and workflow links for the owner", async () => {
    mocks.context.mockResolvedValue(context(["*"], "owner"));
    const html = await render();
    expect(html).toContain('href="/documents?upload=1"');
    expect(html).toContain('href="/settings"');
    expect(html).toContain('href="/products"');
    expect(html).toContain('href="/orders"');
    expect(html).toContain("7 order lines received to date.");
    expect(html).toContain("3 active of 3 products in your catalogue.");
    expect(html).toContain("Overall progress");
    expect(mocks.products).toHaveBeenCalledWith({
      where: { sellerId: "seller", deletedAt: null, status: "ACTIVE" },
    });
    expect(mocks.orders).toHaveBeenCalledWith({ where: { sellerId: "seller" } });
  });

  it("preserves upload links for document managers", async () => {
    mocks.context.mockResolvedValue(context(["documents.manage"]));
    expect(await render()).toContain('href="/documents?upload=1"');
  });

  it("does not count APPROVED rows without a reviewer as approval evidence", async () => {
    mocks.documents.mockResolvedValue(
      ["COMMERCIAL_REGISTRATION", "TRADE_LICENSE"].map((type) => ({
        id: type,
        type,
        status: "APPROVED",
        reviewedBy: null,
        expiryDate: null,
        uploadedAt: new Date("2026-01-01"),
        fileName: `${type}.pdf`,
        rejectionReason: null,
      })),
    );
    const html = await render();
    expect(html.includes("0 of 2 required documents approved.")).toBe(true);
  });

  it("does not count an approval that has a reviewer but no recorded review time", async () => {
    mocks.documents.mockResolvedValue(
      ["COMMERCIAL_REGISTRATION", "TRADE_LICENSE"].map((type) => ({
        id: type,
        type,
        status: "APPROVED",
        reviewedBy: "admin-reviewer",
        reviewedAt: null,
        expiryDate: null,
        uploadedAt: new Date("2026-01-01"),
        fileName: `${type}.pdf`,
        rejectionReason: null,
      })),
    );
    const html = await render();
    expect(html.includes("0 of 2 required documents approved.")).toBe(true);
  });

  it("keeps reviewed approval evidence while a newer unreviewed row awaits review", async () => {
    mocks.documents.mockResolvedValue(
      ["COMMERCIAL_REGISTRATION", "TRADE_LICENSE"].flatMap((type) => [
        {
          id: type,
          type,
          status: "APPROVED",
          reviewedBy: "admin",
          reviewedAt: new Date("2026-01-01"),
          expiryDate: new Date("2099-01-01"),
          uploadedAt: new Date("2026-01-01"),
          fileName: `${type}.pdf`,
          rejectionReason: null,
        },
        {
          id: `${type}-new`,
          type,
          status: "APPROVED",
          reviewedBy: null,
          reviewedAt: null,
          expiryDate: null,
          uploadedAt: new Date("2026-02-01"),
          fileName: `${type}-new.pdf`,
          rejectionReason: null,
        },
      ]),
    );
    const html = await render();
    expect(html.includes("2 of 2 required documents approved.")).toBe(true);
    expect(html.includes("Renewal pending review")).toBe(true);
  });

  it("asks for an expiry date on an approved trade licence that has none", async () => {
    mocks.documents.mockResolvedValue(
      ["COMMERCIAL_REGISTRATION", "TRADE_LICENSE"].map((type) => ({
        id: type,
        type,
        status: "APPROVED",
        reviewedBy: "admin",
        reviewedAt: new Date("2026-01-01"),
        expiryDate: null,
        uploadedAt: new Date("2026-01-01"),
        fileName: `${type}.pdf`,
        rejectionReason: null,
      })),
    );
    const html = await render();
    expect(html.includes("1 of 2 required documents approved.")).toBe(true);
    expect(html.includes("Expiry date needed")).toBe(true);
  });
});
