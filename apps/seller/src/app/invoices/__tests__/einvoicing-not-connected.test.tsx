import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import shared from "../../../../../../packages/utils/src/zatca-messages/en.json";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

const mocks = vi.hoisted(() => ({
  locale: "en", invoices: vi.fn(), unit: vi.fn(), permissions: ["*"] as string[], empty: vi.fn(async () => []),
  profile: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  requireSellerPermission: async () => ({
    seller: { id: "seller", businessNameEn: "Supplier", tier: "STANDARD" },
    membership: { permissions: mocks.permissions },
  }),
}));
vi.mock("@/components/layout/seller-layout", () => ({ SellerLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@avenick/database", async () => ({
  invoiceDocuments: (await vi.importActual<typeof import("@avenick/database")>("@avenick/database")).invoiceDocuments,
  Prisma: { Decimal: class {} },
  getSellerReportTotals: async () => ({
    salesByCurrency: [], salesLineCount: 0, refundsByCurrency: [], returnCount: 0, commissionByCurrency: [],
    commissionCount: 0, pendingPayoutByCurrency: [], payoutCount: 0, invoiceCount: 0,
  }),
  getSellerRefundedByLine: async () => new Map(),
  SELLER_SALES_LINE_WHERE: () => ({}),
  SELLER_TAX_DOCUMENT_WHERE: () => ({}),
  db: {
    taxInvoice: { findMany: mocks.invoices },
    zatcaDocument: { findMany: mocks.empty },
    zatcaUnit: { findFirst: mocks.unit },
    zatcaTaxProfile: { findUnique: mocks.profile },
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
      const { withZatcaMessages } = await import("@avenick/utils/zatca-messages");
      const own = (await import(`../../../../messages/${mocks.locale}.json`)).default;
      const messages = { ...own, sellerInvoicing: withZatcaMessages(own.sellerInvoicing, mocks.locale) as typeof own.sellerInvoicing };
      return createTranslator({ locale: mocks.locale, messages, namespace });
    },
  };
});
import { formatCalendarDate } from "@/lib/localized-date";
import InvoicesPage from "../page";
import ReportsPage from "../../reports/page";

const draft = {
  id: "i1", invoiceNo: null, currency: "SAR", totalAmount: 115, vatAmount: 15, issuedAt: null,
  signedXml: null, submissionStatus: "DRAFT", sellerId: "seller", supplierKey: "seller", holdReason: null, zatcaDocuments: [],
  order: { orderNumber: "ORD-1", paymentStatus: "PAID", user: { firstName: "A", lastName: "B" }, company: null },
};
const messages = { en, ar } as const;
const render = async (node: React.ReactNode) => renderToStaticMarkup(
  <NextIntlClientProvider locale={mocks.locale} messages={messages[mocks.locale as "en" | "ar"]} timeZone="UTC">{node}</NextIntlClientProvider>,
);

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.locale = "en";
  mocks.permissions = ["*"];
  mocks.invoices.mockResolvedValue([draft]);
  mocks.unit.mockResolvedValue(null);
  mocks.profile.mockResolvedValue({ vatNumber: "300000000000003" });
});
afterEach(() => vi.unstubAllGlobals());

// Wording from before e-invoicing existed: it claims the platform cannot do it at all.
const STALE = /Invoice drafts|Invoice draft report|E-invoicing is not connected|مسودات الفواتير|الفوترة الإلكترونية غير مربوطة/;

it.each(["en", "ar"] as const)("says in %s that this supplier has no production unit and the records are drafts", async (locale) => {
  mocks.locale = locale;
  const copy = messages[locale].sellerRelations.invoices;
  const html = await render(await InvoicesPage());
  expect(copy.notConnected).toBeTruthy();
  expect(html).toContain(copy.notConnected);
  expect(html).toContain(copy.issueYourself);
  expect(html).toContain(copy.status.DRAFT);
  // No accepted record exists, so no "accepted tax invoices" figure is offered.
  expect(html).not.toContain(copy.accepted);
  expect(html).not.toMatch(STALE);
});

it.each(["en", "ar"] as const)("lists the records in %s on the reports page without calling them tax invoices", async (locale) => {
  mocks.locale = locale;
  const copy = messages[locale].sellerOps.reports.reports;
  const html = await render(await ReportsPage());
  expect(html).toContain(copy.invoices);
  expect(html).toContain(copy.invoicesBody);
  expect(html).not.toMatch(STALE);
  expect(html).not.toMatch(/Tax invoice report|submission states/);
});

// The "test" mark is one of the words shared with the admin portal.
const list = { ...shared.list, ...en.sellerInvoicing.list };
const accepted = {
  ...draft, id: "i2", invoiceNo: "INV-000001", submissionStatus: "CLEARED", signedXml: "<x/>", zatcaDocuments: [{ documentKey: "INVOICE:1", isTest: false }],
};
const page = async () => render(await InvoicesPage());

it("opens the seller's own invoices and leaves the platform's to the platform", async () => {
  mocks.invoices.mockResolvedValue([accepted, { ...accepted, id: "i3", supplierKey: "PLATFORM:seller", invoiceNo: "INV-000009" }]);
  const html = await page();
  expect(html).toContain('href="/invoices/i2"');
  expect(html).toContain('href="/api/invoices/i2/xml"');
  expect(html).not.toContain('href="/invoices/i3"');
  expect(html).not.toContain('href="/api/invoices/i3/xml"');
  expect(html).toContain(list.platform);
});

it("offers no XML for a cleared record with no cleared copy, as in the sandbox", async () => {
  mocks.invoices.mockResolvedValue([{ ...accepted, zatcaDocuments: [{ id: "d1", documentKey: "INVOICE:1", isTest: true }] }]);
  mocks.empty.mockResolvedValueOnce([{ id: "d1" }] as never[]);
  const html = await page();
  expect(html).toContain('href="/invoices/i2"');
  expect(html).not.toContain('href="/api/invoices/i2/xml"');
  // Asked only about the invoices on the page, not every document the seller ever had.
  expect(mocks.empty).toHaveBeenCalledWith({
    where: { supplierKey: "seller", status: "CLEARED", clearedXml: null, taxInvoiceId: { in: ["i2"] } },
    select: { id: true },
  });
});

// Resuming after a change of VAT number only sends what was signed; signing needs a new code.
it("says in the paused advice that a changed VAT number needs a new code", () => {
  expect(en.sellerRelations.invoices.pausedAction).toMatch(/VAT number has changed, connect it again with a new one-time code/);
});

const activatedAt = new Date("2026-11-03T09:00:00Z");

// The daily run issues what was paid since activation once the unit signs again, so
// sending the seller elsewhere meanwhile would invoice the same sale twice.
it.each([
  ["en", "SUSPENDED"],
  ["ar", "SUSPENDED"],
  // Connected again with a new code, but the run stopped before the certificate.
  ["en", "COMPLIANCE_ISSUED"],
])("tells a seller in %s whose activated unit is %s to wait for it, not to issue elsewhere", async (locale, status) => {
  mocks.locale = locale;
  mocks.unit.mockResolvedValue({ status, activatedAt });
  const copy = messages[locale as "en" | "ar"].sellerRelations.invoices;
  const html = await page();
  expect(copy.paused).toBeTruthy();
  expect(html).toContain(copy.paused);
  expect(html).toContain(copy.pausedAction.replace("{date}", formatCalendarDate(activatedAt, locale)));
  expect(html).not.toContain(copy.issueYourself);
  expect(html).not.toContain(copy.notConnected);
});

it("keeps the not-connected advice for a unit that never finished its first connection", async () => {
  mocks.unit.mockResolvedValue({ status: "COMPLIANCE_ISSUED", activatedAt: null });
  const html = await page();
  expect(html).toContain(en.sellerRelations.invoices.issueYourself);
  expect(html).not.toContain(en.sellerRelations.invoices.paused);
});

it("says a production unit is signing once one is active, asking only about this supplier", async () => {
  mocks.unit.mockResolvedValue({ status: "ACTIVE", activatedAt, vatNumber: "300000000000003" });
  const html = await page();
  expect(mocks.unit).toHaveBeenCalledWith({
    where: { supplierKey: "seller", environment: "PRODUCTION" },
    select: { status: true, activatedAt: true, vatNumber: true },
  });
  expect(mocks.profile).toHaveBeenCalledWith({ where: { supplierKey: "seller" }, select: { vatNumber: true } });
  expect(html).toContain(list.productionActive);
  expect(html).not.toContain(en.sellerRelations.invoices.notConnected);
});

// Resumed only to send what it signed: it cannot sign for the number now on the profile.
it.each(["en", "ar"] as const)("does not call a unit of another VAT number signing, and says so in %s", async (locale) => {
  mocks.locale = locale;
  mocks.unit.mockResolvedValue({ status: "ACTIVE", activatedAt, vatNumber: "300000000000003" });
  mocks.profile.mockResolvedValue({ vatNumber: "399999999900003" });
  const copy = messages[locale].sellerRelations.invoices;
  const html = await page();
  expect(html).toContain(copy.paused);
  expect(html).toContain(copy.pausedAction.replace("{date}", formatCalendarDate(activatedAt, locale)));
  expect(html).not.toContain(list.productionActive);
});

it("marks test and held records, and never counts a test invoice as accepted", async () => {
  mocks.invoices.mockResolvedValue([
    { ...accepted, invoiceNo: "SIM-000001", zatcaDocuments: [{ documentKey: "INVOICE:1", isTest: true }] },
    { ...draft, holdReason: "The supplier has no tax profile" },
  ]);
  const html = await page();
  expect(html).toContain(`>${list.test}<`);
  expect(html).toContain(`>${list.held}<`);
  expect(html).not.toContain(en.sellerRelations.invoices.accepted);
});

it.each([
  { latest: false, older: true },
  { latest: true, older: false },
])("flags a record by its latest issue, not by the counter of a unit (test: $latest)", async ({ latest, older }) => {
  // As the database returns them by counter: the earlier issue's unit is far ahead.
  const zatcaDocuments = [{ documentKey: "INVOICE:1", isTest: older }, { documentKey: "INVOICE:2", isTest: latest }];
  mocks.invoices.mockResolvedValue([{ ...accepted, zatcaDocuments }]);
  expect((await page()).includes(`>${list.test}<`)).toBe(latest);
});

it("links to the setup page only for someone who manages settings", async () => {
  expect(await page()).toContain('href="/invoicing"');
  mocks.permissions = ["finance.view"];
  expect(await page()).not.toContain('href="/invoicing"');
});

// A monospaced face pulls Arabic words apart, so it is kept for invoice numbers.
it.each(["en", "ar"] as const)("sets an unnumbered draft in %s in the text face", async (locale) => {
  mocks.locale = locale;
  mocks.invoices.mockResolvedValue([draft, { ...draft, id: "i2", invoiceNo: "INV-000001" }]);
  const html = await render(await InvoicesPage());
  const words = messages[locale].sellerRelations.invoices.notIssued;
  expect(html).not.toMatch(new RegExp(`u-mono[^>]*>${words}<`));
  expect(html).toMatch(/u-mono[^>]*>INV-000001</);
});
