import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
const mocks = vi.hoisted(() => ({ context: vi.fn(), commission: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireSellerPermission: mocks.context }));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@avenick/database", async () => {
  const actual = await vi.importActual<typeof import("@avenick/database")>("@avenick/database");
  return { Prisma: actual.Prisma, db: { commission: { findMany: mocks.commission } } };
});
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
import CommissionPage from "../page";
beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.context.mockResolvedValue({
    seller: { id: "seller", businessNameEn: "Supplier", tier: "STANDARD", commissionRate: "5.00" },
    membership: { permissions: ["finance.view"] },
  });
  mocks.commission.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllGlobals());
it("renders an empty Seller commission ledger in Arabic with localized recovery", async () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="ar" messages={ar} timeZone="UTC">
      {await CommissionPage()}
    </NextIntlClientProvider>,
  );
  expect(html).toContain(ar.sellerRelations.commission.title);
  expect(html).toContain(ar.sellerRelations.commission.emptyHeadline);
  expect(html).toContain(`>${ar.sellerRelations.commission.openOrders}</a>`);
  expect(html).toContain(`>${ar.sellerRelations.commission.payouts}</a>`);
  expect(html).not.toMatch(/>Commission<|>No commission has been recorded/);
});
