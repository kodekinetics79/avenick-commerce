import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";

const mocks = vi.hoisted(() => ({ locale: "en", invoices: vi.fn() }));
vi.stubGlobal("React", React);
vi.mock("@/lib/auth", () => ({ requireAdminSession: vi.fn() }));
vi.mock("@/components/layout/admin-layout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@avenick/database", () => ({
  Prisma: { Decimal: class {} },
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

it.each(["en", "ar"] as const)("says in %s that a draft is not a tax invoice", async (locale) => {
  mocks.locale = locale;
  mocks.invoices.mockResolvedValue({ invoices: [draft], total: 1 });
  const copy = messages[locale].adminCommerce.vat.invoices;
  const html = await render();
  expect(copy.notConnected).toBeTruthy();
  expect(html).toContain(copy.notConnected);
  expect(html).toContain(copy.status.DRAFT);
  expect(html).not.toContain(">draft<");
  expect(html).not.toMatch(/Tax invoices issued|الفواتير الضريبية الصادرة/);
  // The register holds issued invoices too, not only drafts.
  expect(html).not.toMatch(/Invoice drafts|مسودات الفواتير/);
});

it.each(["en", "ar"] as const)("does not call an empty register a missing capability in %s", async (locale) => {
  mocks.locale = locale;
  mocks.invoices.mockResolvedValue({ invoices: [], total: 0 });
  const html = await render();
  expect(html).toContain(messages[locale].adminCommerce.vat.invoices.emptyHeadline);
  expect(html).not.toMatch(/Capability gap|قصور في القدرات|No draft invoice|أي مسودة/);
});

it.each(["en", "ar"] as const)("names the platform as supplier in %s, and calls only a keyless record legacy", async (locale) => {
  mocks.locale = locale;
  const row = (id: string, supplierKey: string | null, seller: { businessNameEn: string; vatNumber: null } | null) => ({ ...draft, id, supplierKey, seller });
  mocks.invoices.mockResolvedValue({
    invoices: [row("delivery", "PLATFORM", null), row("deemed", "PLATFORM:s1", { businessNameEn: "Deemed Seller", vatNumber: null })],
    total: 2,
  });
  const copy = messages[locale].adminCommerce.vat;
  const html = await render();
  expect(html.split(copy.invoices.deliveryInvoice).length - 1).toBeGreaterThanOrEqual(2);
  expect(html).not.toContain(copy.invoices.platformInvoice);
  expect(html).not.toContain("Deemed Seller");
  expect(html).toContain('href="/vat/zatca"');

  mocks.invoices.mockResolvedValue({ invoices: [row("old", null, null)], total: 1 });
  expect(await render()).toContain(copy.invoices.platformInvoice);
});

it("does not claim the platform creates no invoice records", async () => {
  mocks.invoices.mockResolvedValue({ invoices: [], total: 0 });
  const html = await render();
  expect(html).not.toMatch(/creates no invoice today|No tax invoice has ever been issued|Tax invoices issued under/);
  expect(html).toContain("No invoice has been recorded.");
});

it("dates an issued record in Arabic for an Arabic admin", async () => {
  mocks.locale = "ar";
  mocks.invoices.mockResolvedValue({ invoices: [{ ...draft, issuedAt: new Date("2026-12-20T00:00:00Z") }], total: 1 });
  expect(await render()).toContain(
    new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date("2026-12-20T00:00:00Z")),
  );
});

it.each(["en", "ar"] as const)("sets an unnumbered draft in %s in the text face", async (locale) => {
  mocks.locale = locale;
  mocks.invoices.mockResolvedValue({ invoices: [draft, { ...draft, id: "i2", invoiceNo: "INV-000001" }], total: 2 });
  const html = await render();
  const words = messages[locale].adminCommerce.vat.invoices.draft;
  expect(html).not.toMatch(new RegExp(`u-mono[^>]*>${words}<`));
  expect(html).toMatch(/u-mono[^>]*>INV-000001</);
});
