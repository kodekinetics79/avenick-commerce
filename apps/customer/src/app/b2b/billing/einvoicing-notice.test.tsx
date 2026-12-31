import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { b2bT } from "@/components/b2b/messages";
import { TaxInvoiceReferences } from "../../orders/[id]/tax-invoice-references";

const mocks = vi.hoisted(() => ({ locale: "en", documents: vi.fn() }));
vi.mock("next-intl/server", () => ({ getLocale: async () => mocks.locale }));
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: async () => ({ userId: "u", companyId: "c", company: { nameEn: "Co", country: "SA", paymentTerms: 30, creditLimit: null } }) }));
vi.mock("@avenick/database", () => {
  class Decimal { constructor(public v: number) {} static max() { return new Decimal(0); } }
  return { Prisma: { Decimal }, db: { taxInvoice: { findMany: async () => [] } }, listBuyerDocuments: mocks.documents };
});
import BillingPage from "./page";

beforeEach(() => { vi.stubGlobal("React", React); mocks.locale = "en"; mocks.documents.mockReset().mockResolvedValue([]); });
afterEach(() => vi.unstubAllGlobals());
const escape = (text: string) => renderToStaticMarkup(<>{text}</>);
// A buyer on a multi-supplier order has no way to reach a supplier directly.
const TICKET = { en: "or open a support ticket", ar: "أو افتح تذكرة دعم" } as const;

// Wording from before e-invoicing existed: it claims the platform cannot do it at all.
const STALE = /E-invoicing is not connected|الفوترة الإلكترونية غير مربوطة/;

it.each(["en", "ar"] as const)("tells a company buyer in %s that no tax invoice is listed yet", async (locale) => {
  mocks.locale = locale;
  const html = renderToStaticMarkup(await BillingPage());
  expect(html).toContain(escape(b2bT(locale)("billing.einvoicing.notConnected")));
  expect(html).not.toMatch(/Request one from your account contact|اطلبها من جهة التواصل/);
  expect(b2bT(locale)("billing.einvoicing.notConnected")).toContain(TICKET[locale]);
  expect(b2bT(locale)("billing.invoices.basis")).not.toMatch(/invoice issued against|كل فاتورة صدرت/);
  expect(html).not.toMatch(STALE);
  expect(b2bT(locale)("billing.invoices.empty.body")).not.toMatch(STALE);
});

// A row accepted outside the platform may well be a real invoice elsewhere: say only what
// these numbers are, with no inference from there being nothing to view here.
it.each([["en", "are references, not tax invoices"], ["ar", "مراجع وليست فواتير ضريبية"]] as const)(
  "does not present an order's invoice reference in %s as a tax invoice",
  (locale, notice) => {
    const html = renderToStaticMarkup(<TaxInvoiceReferences locale={locale} numbers={["INV-1"]} />);
    expect(html).toContain("INV-1");
    expect(html).toContain(notice);
    expect(html).toContain(TICKET[locale]);
    expect(html).not.toContain("Tax invoice references");
    expect(html).not.toMatch(/ so they are not |فهي ليست/);
    expect(html).not.toMatch(STALE);
  },
);

it("lists the company's invoices and credit notes, newest first, and drops the notice", async () => {
  const document = {
    id: "document-1", taxInvoiceId: "invoice-1", number: "INV-000001", kind: "INVOICE",
    total: "115.00", currency: "SAR", issuedAt: new Date("2026-12-01"), isTest: false,
    supplierNameEn: "Example Supplier", supplierNameAr: "المورد التجريبي",
  };
  mocks.documents.mockResolvedValue([document, { ...document, id: "document-2", number: "CRN-000001", kind: "CREDIT_NOTE" }]);

  const html = renderToStaticMarkup(await BillingPage());

  expect(mocks.documents).toHaveBeenCalledWith({ userId: "u", companyId: "c" }, { companyId: "c" });
  expect(html).toContain('href="/invoices/invoice-1/print?document=document-1"');
  expect(html).toContain('href="/api/invoices/invoice-1/xml?document=document-2"');
  expect(html.indexOf("CRN-000001")).toBeLessThan(html.indexOf("INV-000001"));
  expect(html).not.toContain(escape(b2bT("en")("billing.einvoicing.notConnected")));
});
