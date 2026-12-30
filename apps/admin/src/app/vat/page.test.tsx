import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";

const mocks = vi.hoisted(() => ({ locale: "en", invoices: vi.fn(), documents: vi.fn(async () => []) }));
vi.stubGlobal("React", React);
vi.mock("@/lib/auth", () => ({ requireAdminSession: vi.fn() }));
vi.mock("@/components/layout/admin-layout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@avenick/database", () => ({
  Prisma: { Decimal: class {} },
  db: { taxInvoice: { findMany: mocks.documents } },
  getVatSummary: async () => ({ byCurrency: [], monthly: [], currencyCount: 0, taxableOrders: 0, invoiceCount: 0 }),
  getTaxInvoices: mocks.invoices,
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getLocale: async () => mocks.locale,
    getTranslations: async (namespace: "adminCommerce") => {
      const messages = (await import(`../../../messages/${mocks.locale}.json`)).default;
      return createTranslator({ locale: mocks.locale, messages, namespace });
    },
  };
});
import VATPage from "./page";

const messages = { en, ar } as const;
const draft = {
  id: "i1", invoiceNo: null, issuedAt: null, totalAmount: 115, vatAmount: 15, currency: "SAR", submissionStatus: "DRAFT",
  seller: { businessNameEn: "Acme", vatNumber: null },
  order: { orderNumber: "ORD-1", type: "B2C", user: { firstName: "A", lastName: "B" }, company: null },
};
const render = async () => renderToStaticMarkup(
  <NextIntlClientProvider locale={mocks.locale} messages={messages[mocks.locale as "en" | "ar"]} timeZone="UTC">
    {await VATPage({ searchParams: Promise.resolve({}) })}
  </NextIntlClientProvider>,
);

beforeEach(() => { mocks.locale = "en"; });

it.each(["en", "ar"] as const)("says in %s that e-invoicing is not connected and an unissued record is a draft", async (locale) => {
  mocks.locale = locale;
  mocks.invoices.mockResolvedValue({ invoices: [draft], total: 1 });
  const copy = messages[locale].adminCommerce.vat.invoices;
  const html = await render();
  expect(copy.notConnected).toBeTruthy();
  expect(html).toContain(copy.notConnected);
  expect(html).toContain(copy.status.DRAFT);
  expect(html).not.toContain(">draft<");
  expect(html).not.toMatch(/Tax invoices issued|الفواتير الضريبية الصادرة/);
});

it("does not claim the platform creates no invoice records", async () => {
  mocks.invoices.mockResolvedValue({ invoices: [], total: 0 });
  const html = await render();
  expect(html).not.toMatch(/creates no invoice today|No tax invoice has ever been issued|Tax invoices issued under/);
  expect(html).toContain(en.adminCommerce.vat.invoices.emptyHeadline);
});

it("dates an issued record in Arabic for an Arabic admin", async () => {
  mocks.locale = "ar";
  mocks.invoices.mockResolvedValue({ invoices: [{ ...draft, issuedAt: new Date("2026-12-20T00:00:00Z") }], total: 1 });
  expect(await render()).toContain(
    new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date("2026-12-20T00:00:00Z")),
  );
});

it("never presents an issued record as submitted", async () => {
  mocks.invoices.mockResolvedValue({ invoices: [{ ...draft, invoiceNo: "INV-1", issuedAt: new Date("2026-12-20T00:00:00Z") }], total: 1 });
  const html = await render();
  expect(html).toContain(en.adminCommerce.vat.invoices.notSubmitted);
  expect(html).toContain("/api/invoices/i1/xml");
});
