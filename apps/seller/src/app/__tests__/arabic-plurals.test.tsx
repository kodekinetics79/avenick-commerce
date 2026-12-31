/** Counts in Arabic take a different noun form at 1, 2, 3 to 10, 11 to 99 and the round hundreds. */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";

const state = vi.hoisted(() => ({ records: 0, salesLines: 0 }));
vi.mock("@/lib/auth", () => ({
  requireSellerPermission: async () => ({ seller: { id: "s1", businessNameEn: "Own Co", tier: "STANDARD" }, membership: { permissions: ["*"] } }),
}));
vi.mock("@/components/layout/seller-layout", () => ({ SellerLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getLocale: async () => "ar",
    getTranslations: async (namespace: "sellerOps") => createTranslator({ locale: "ar", messages: ar, namespace }),
  };
});
vi.mock("@avenick/database", () => ({
  SELLER_SALES_LINE_WHERE: () => ({}),
  SELLER_TAX_DOCUMENT_WHERE: () => ({}),
  // The records here are drafts: none has a signed document.
  invoiceDocuments: () => [],
  getSellerRefundedByLine: async () => new Map(),
  getSellerReportTotals: async () => ({
    salesByCurrency: [], salesLineCount: state.salesLines, refundsByCurrency: [], returnCount: 0,
    commissionByCurrency: [], commissionCount: 0, pendingPayoutByCurrency: [], payoutCount: 0, invoiceCount: 0,
  }),
  db: {
    orderItem: { findMany: async () => [] },
    inventoryStock: { findMany: async () => [], count: async () => 0 },
    zatcaUnit: { findFirst: async () => null },
    zatcaDocument: { findMany: async () => [] },
    taxInvoice: {
      findMany: async () => Array.from({ length: state.records }, (_, i) => ({
        id: `i${i}`, invoiceNo: null, currency: "SAR", totalAmount: 115, vatAmount: 15, issuedAt: null, signedXml: null,
        submissionStatus: "DRAFT", zatcaDocuments: [], order: { orderNumber: `ORD-${i}`, user: { firstName: "A", lastName: "B" }, company: null },
      })),
    },
  },
}));

import InvoicesPage from "../invoices/page";
import ReportsPage from "../reports/page";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

const render = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(
  <NextIntlClientProvider locale="ar" messages={ar} timeZone="UTC">{await page}</NextIntlClientProvider>,
);

it.each([
  [1, "سجل واحد لم تقبله", "سجل واحد · المبالغ"],
  [2, "سجلان لم تقبلهما", "سجلان · المبالغ"],
  [11, "11 سجلًا لم تقبلها", "11 سجلًا · المبالغ"],
])("counts %i draft record(s) correctly on the invoices page", async (records, note, footer) => {
  state.records = records;
  const html = await render(InvoicesPage());
  expect(html).toContain(note);
  expect(html).toContain(footer);
});

it.each([[1005, "صفوف"], [1050, "صفًا"], [1100, "صف"]])("names the unit of %i capped report rows", async (count, unit) => {
  state.salesLines = count;
  expect(await render(ReportsPage())).toContain(`من أصل ${count} ${unit}<`);
});

it.each([[1, "سطر طلب واحدًا"], [2, "سطرَي طلب"], [3, "3 أسطر طلبات"], [11, "11 سطرًا من الطلبات"], [100, "100 سطر طلب"]])(
  "counts %i order line(s) left out of the traffic sales column", (count, phrase) => {
    const t = createTranslator({ locale: "ar", messages: ar, namespace: "sellerShell.analytics.traffic" });
    expect(t("excluded", { count, n: String(count), currencies: "AED", currency: "SAR" })).toContain(`ولا يشمل ${phrase} بعملة AED`);
  },
);
