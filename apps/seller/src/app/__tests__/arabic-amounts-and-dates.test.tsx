/**
 * What an Arabic seller reads on the screens that show money, dates and product
 * names. The database is a fixture; the message files are the real ones.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatCurrency } from "@avenick/utils";
import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";

const state = vi.hoisted(() => ({ locale: "ar" as "en" | "ar", lineNameAr: "", payouts: [] as unknown[] }));

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getLocale: async () => state.locale,
    getTranslations: async (namespace: "sellerOps") =>
      createTranslator({ locale: state.locale, messages: state.locale === "ar" ? ar : en, namespace }),
  };
});
vi.mock("@/lib/auth", () => {
  const session = async () => ({
    seller: { id: "s1", businessNameEn: "Own Co", tier: "STANDARD", commissionRate: 10 },
    membership: { permissions: ["*"] },
  });
  return { requireSellerPermission: session, requireSellerAnyPermission: session };
});
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/app/shipments/actions", () => ({ createShipment: async () => undefined }));
vi.mock("@/app/shipments/shipment-forms", () => ({ ShipmentDetailsForm: () => null }));
vi.mock("@/app/returns/actions", () => ({ setReturnStatus: async () => undefined }));
vi.mock("@avenick/database", () => ({
  LISTING_TRAFFIC_WINDOW_DAYS: 30,
  SELLER_SALES_LINE_WHERE: () => ({}),
  SELLER_TAX_DOCUMENT_WHERE: () => ({}),
  sellerOrderStatus: (status: string) => status,
  isReleasedToSeller: () => true,
  committedReceivableWhere: () => ({}),
  getSellerLineDiscounts: async () => ({ byLine: new Map([["l1", 20]]), byOrder: new Map([["o1", 20]]) }),
  getSellerPayoutStatements: async () => state.payouts,
  SELLER_PAYOUTS_PER_PAGE: 12,
  getSellerPayoutLines: async () => [{ orderId: "o1", orderNumber: "AV-1001", gross: 278, discount: 20, commission: 28, net: 250 }],
  SELLER_PAYOUT_LINES_PER_PAGE: 100,
  getSellerLinesToFulfil: async () => ({
    total: 1,
    lines: [{
      id: "l1", sku: "P-1", nameEn: "Pump", nameAr: state.lineNameAr, quantity: 2, status: "CONFIRMED",
      order: { id: "o1", orderNumber: "AV-1001", createdAt: new Date("2026-12-01T12:00:00Z") },
    }],
  }),
  getSellerRefundedByLine: async () => new Map(),
  getSellerReportTotals: async () => ({
    salesByCurrency: [{ currency: "SAR", amount: 1234 }], salesLineCount: 1, refundsByCurrency: [], returnCount: 0,
    commissionByCurrency: [], commissionCount: 0, pendingPayoutByCurrency: [], payoutCount: 0, invoiceCount: 0,
  }),
  loadSellerListingTraffic: async () => ({
    currency: "SAR", excludedLineCount: 0, excludedCurrencies: [],
    totals: { views: 10, unitsOrdered: 2, conversion: 0.2 },
    rows: [{ productId: "p1", nameEn: "Pump", sku: "P-1", status: "ACTIVE", views: 10, unitsOrdered: 2, conversion: 0.2, orderedProductSales: 4321 }],
  }),
  db: {
    sellerPayout: {
      groupBy: async () => (state.payouts as Array<{ currency: string; status: string; amount: number }>)
        .map((p) => ({ currency: p.currency, status: p.status, _sum: { amount: p.amount }, _count: { _all: 1 } })),
    },
    sellerFinancialAdjustment: { groupBy: async () => [{ currency: "SAR", _sum: { amount: -500 }, _count: { _all: 1 } }] },
    inventoryStock: { findMany: async () => [], count: async () => 0 },
    orderItem: {
      findMany: async () => [{
        id: "l1", productId: "p1", sku: "P-1", nameEn: "Pump", quantity: 2, total: 200,
        order: { id: "o1", orderNumber: "AV-1001", createdAt: new Date(), currency: "SAR", user: { firstName: "A", lastName: "B" }, company: null },
        product: { nameEn: "Pump", category: null },
      }],
    },
    taxInvoice: { findMany: async () => [] },
    zatcaDocument: { findMany: async () => [] },
    returnRequest: {
      findMany: async () => [{
        id: "r1", returnNumber: "RET-1", status: "RECEIVED", reason: "Damaged", createdAt: new Date("2026-12-02"), refundAmount: 1105.5,
        order: { orderNumber: "AV-1001", currency: "SAR", user: { firstName: "A", lastName: "B" }, company: null },
        items: [],
      }],
    },
    order: {
      findFirst: async () => ({
        orderNumber: "AV-1001", createdAt: new Date("2026-12-01"), currency: "SAR", type: "B2C", status: "CONFIRMED",
        shippingAddress: {}, notes: null, shipments: [], user: { firstName: "Buyer", lastName: "One" }, company: null,
        items: [{ id: "l1", nameEn: "Pump", sku: "P-1", quantity: 2, unitPrice: 100, vatAmount: 27, total: 207, status: "CONFIRMED" }],
      }),
    },
  },
}));

import Analytics from "../analytics/page";
import OrderDetail from "../orders/[id]/page";
import ToFulfil from "../orders/to-fulfil/page";
import Payouts from "../payouts/page";
import Reports from "../reports/page";
import Returns from "../returns/page";

const payout = {
  id: "p1", amount: 150, receivableDeducted: 60, difference: 40, linesNet: 250, currency: "SAR", status: "PENDING", reference: null,
  periodFrom: new Date("2026-12-01T00:00:00.000Z"), periodTo: new Date("2026-12-28T23:59:59.999Z"), processedAt: null,
  lineCount: 1, gross: 278, commission: 28,
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  state.locale = "ar";
  state.lineNameAr = "";
  state.payouts = [payout];
});
afterEach(() => vi.unstubAllGlobals());

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/ +/g, " ");
const render = async (page: Promise<React.ReactNode>) => text(renderToStaticMarkup(<>{await page}</>));
const sar = (amount: number) => formatCurrency(amount, "SAR", "ar");
/** A sign the reader sees in front of the digits: the left-to-right mark holds it there in Arabic. */
const signed = (sign: "+" | "−", amount: number) => `\u200E${sign}${sar(amount)}`;
const day = (value: string) =>
  new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(value));

it("names a line in English when the product has no Arabic name", async () => {
  expect(await render(ToFulfil())).toContain("Pump");
});

it("names a line in Arabic when the product has an Arabic name", async () => {
  state.lineNameAr = "مضخة";
  const page = await render(ToFulfil());
  expect(page).toContain("مضخة");
  expect(page).not.toContain("Pump");
});

it("shows payout amounts in Arabic, with each sign in front of its amount", async () => {
  const page = await render(Payouts({ searchParams: Promise.resolve({ payout: "p1" }) }));
  for (const figure of [signed("−", 28), signed("−", 60), signed("+", 40), sar(150), sar(278), sar(250)]) {
    expect(page).toContain(figure);
  }
  // Net position: 150 pending less 500 owed.
  expect(page).toContain(sar(-350));
  expect(page).not.toContain("SAR ");
});

it("shows the payout period in Arabic", async () => {
  expect(await render(Payouts({ searchParams: Promise.resolve({}) }))).toContain(`${day("2026-12-01")} – ${day("2026-12-28")}`);
});

it("shows order amounts in Arabic, with the discount's sign in front", async () => {
  const page = await render(OrderDetail({ params: Promise.resolve({ id: "o1" }) }));
  // The discounted line and the summary.
  expect(page.split(signed("−", 20))).toHaveLength(3);
  expect(page).toContain(sar(207));
  expect(page).not.toContain("SAR ");
});

it("keeps English amounts free of direction marks", async () => {
  state.locale = "en";
  const page = await render(Payouts({ searchParams: Promise.resolve({}) }));
  expect(page).toContain("−SAR 28.00");
  expect(page).not.toContain("\u200E");
});

it("shows the refund amount of a return in Arabic", async () => {
  expect(await render(Returns({}))).toContain(sar(1105.5));
});

it("shows the sales figure in the reports in Arabic", async () => {
  expect(await render(Reports())).toContain(sar(1234));
});

it("shows listing sales in the traffic table in Arabic", async () => {
  expect(await render(Analytics())).toContain(sar(4321));
});
