import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { b2bT } from "@/components/b2b/messages";
import { TaxInvoiceReferences } from "../../orders/[id]/tax-invoice-references";

const mocks = vi.hoisted(() => ({ locale: "en" }));
vi.mock("next-intl/server", () => ({ getLocale: async () => mocks.locale }));
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: async () => ({ companyId: "c", company: { nameEn: "Co", country: "SA", paymentTerms: 30, creditLimit: null } }) }));
vi.mock("@avenick/database", () => {
  class Decimal { constructor(public v: number) {} static max() { return new Decimal(0); } }
  return { Prisma: { Decimal }, db: { taxInvoice: { findMany: async () => [] } } };
});
import BillingPage from "./page";

beforeEach(() => { vi.stubGlobal("React", React); mocks.locale = "en"; });
afterEach(() => vi.unstubAllGlobals());
const escape = (text: string) => renderToStaticMarkup(<>{text}</>);
// A buyer on a multi-supplier order has no way to reach a supplier directly.
const TICKET = { en: "or open a support ticket", ar: "أو افتح تذكرة دعم" } as const;

it.each(["en", "ar"] as const)("tells a company buyer in %s that e-invoicing is not connected", async (locale) => {
  mocks.locale = locale;
  const html = renderToStaticMarkup(await BillingPage());
  expect(html).toContain(escape(b2bT(locale)("billing.einvoicing.notConnected")));
  expect(html).not.toMatch(/Request one from your account contact|اطلبها من جهة التواصل/);
  expect(b2bT(locale)("billing.einvoicing.notConnected")).toContain(TICKET[locale]);
  expect(b2bT(locale)("billing.invoices.basis")).not.toMatch(/invoice issued against|كل فاتورة صدرت/);
});

it.each([["en", "E-invoicing is not connected"], ["ar", "الفوترة الإلكترونية غير مربوطة"]] as const)(
  "says on an order's invoices in %s that they are not cleared with ZATCA",
  (locale, notice) => {
    const html = renderToStaticMarkup(
      <TaxInvoiceReferences
        locale={locale}
        invoices={[{ id: "inv-1", invoiceNo: "INV-1", creditNotes: [{ id: "cn-1", creditNoteNo: "CN-1" }] }]}
      />,
    );
    expect(html).toContain('href="/api/invoices/inv-1/xml"');
    expect(html).toContain('href="/api/credit-notes/cn-1/xml"');
    expect(html).toContain(notice);
    expect(html).toContain(TICKET[locale]);
  },
);
