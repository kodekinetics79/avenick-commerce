import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

const mocks = vi.hoisted(() => ({ locale: "en", invoices: vi.fn(), empty: vi.fn(async () => []) }));
vi.mock("@/lib/auth", () => ({
  requireSellerPermission: async () => ({
    seller: { id: "seller", businessNameEn: "Supplier", tier: "STANDARD" },
    membership: { permissions: ["*"] },
  }),
}));
vi.mock("@/components/layout/seller-layout", () => ({ SellerLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@avenick/database", () => ({
  Prisma: { Decimal: class {} },
  getSellerReportTotals: async () => ({
    salesByCurrency: [], salesLineCount: 0, refundsByCurrency: [], returnCount: 0, commissionByCurrency: [],
    commissionCount: 0, pendingPayoutByCurrency: [], payoutCount: 0, invoiceCount: 0,
  }),
  getSellerRefundedByLine: async () => new Map(),
  SELLER_SALES_LINE_WHERE: () => ({}),
  db: {
    taxInvoice: { findMany: mocks.invoices },
    orderItem: { findMany: mocks.empty }, inventoryStock: { findMany: mocks.empty, count: async () => 0 },
    returnRequest: { findMany: mocks.empty }, sellerPayout: { findMany: mocks.empty },
    commission: { findMany: mocks.empty },
  },
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getLocale: async () => mocks.locale,
    getTranslations: async (namespace: "sellerRelations") => {
      const messages = (await import(`../../../../messages/${mocks.locale}.json`)).default;
      return createTranslator({ locale: mocks.locale, messages, namespace });
    },
  };
});
import InvoicesPage from "../page";
import ReportsPage from "../../reports/page";

const draft = {
  id: "i1", invoiceNo: null, currency: "SAR", totalAmount: 115, vatAmount: 15, issuedAt: null,
  signedXml: null, submissionStatus: "DRAFT",
  order: { orderNumber: "ORD-1", paymentStatus: "PAID", user: { firstName: "A", lastName: "B" }, company: null },
};
const messages = { en, ar } as const;
const render = async (node: React.ReactNode) => renderToStaticMarkup(
  <NextIntlClientProvider locale={mocks.locale} messages={messages[mocks.locale as "en" | "ar"]} timeZone="UTC">{node}</NextIntlClientProvider>,
);

beforeEach(() => { vi.stubGlobal("React", React); mocks.locale = "en"; mocks.invoices.mockResolvedValue([draft]); });
afterEach(() => vi.unstubAllGlobals());

it.each(["en", "ar"] as const)("says in %s that e-invoicing is not connected and the records are drafts", async (locale) => {
  mocks.locale = locale;
  const copy = messages[locale].sellerRelations.invoices;
  const html = await render(await InvoicesPage());
  expect(copy.notConnected).toBeTruthy();
  expect(html).toContain(copy.notConnected);
  expect(html).toContain(copy.issueYourself);
  expect(html).toContain(copy.status.DRAFT);
  // No accepted record exists, so no "accepted tax invoices" figure is offered.
  expect(html).not.toContain(copy.accepted);
});

it("repeats it where the reports page lists the records", async () => {
  const html = await render(await ReportsPage());
  expect(html).toContain("E-invoicing is not connected");
  expect(html).not.toMatch(/Tax invoice report|submission states/);
});
