import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
const mocks = vi.hoisted(() => ({ context: vi.fn(), invoices: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireSellerPermission: mocks.context }));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@avenick/database", () => ({
  db: { taxInvoice: { findMany: mocks.invoices }, zatcaUnit: { findFirst: async () => null } },
  Prisma: { Decimal: class {} },
}));
vi.mock("next-intl/server", async () => {
  const actual = await vi.importActual<typeof import("next-intl/server")>("next-intl/server");
  const { createTranslator } = await import("next-intl");
  return {
    ...actual,
    getLocale: async () => "ar",
    getTranslations: async (namespace: "sellerRelations") =>
      createTranslator({ locale: "ar", messages: ar, namespace }),
  };
});
import InvoicesPage from "../page";
beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.context.mockResolvedValue({
    seller: { id: "seller", businessNameEn: "Supplier", tier: "STANDARD" },
    membership: { permissions: ["finance.view"] },
  });
  mocks.invoices.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllGlobals());
it("renders empty Seller invoices in Arabic and links recovery to a granted workflow", async () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="ar" messages={ar} timeZone="UTC">
      {await InvoicesPage()}
    </NextIntlClientProvider>,
  );
  expect(html).toContain(ar.sellerRelations.invoices.title);
  expect(html).toContain(ar.sellerRelations.invoices.emptyHeadline);
  expect(html).toContain(`>${ar.sellerRelations.invoices.openOrders}</a>`);
  expect(html).not.toMatch(/>Invoices<|>No tax invoice has been recorded/);
});
