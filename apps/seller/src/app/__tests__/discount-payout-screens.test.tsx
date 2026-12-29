/**
 * The two screens that state what a platform discount cost the seller. The
 * reads themselves are proved against PostgreSQL in packages/database
 * (seller-discount-payout-visibility); here they are fixtures.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";

const state = vi.hoisted(() => ({
  locale: "en" as "en" | "ar",
  lineDiscounts: new Map<string, number>(),
  payouts: [] as unknown[],
  granted: ["*"],
  permission: vi.fn(),
}));

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getLocale: async () => state.locale,
    getTranslations: async (namespace: "sellerOps") =>
      createTranslator({ locale: state.locale, messages: state.locale === "ar" ? ar : en, namespace }),
  };
});
vi.mock("@/lib/auth", () => {
  const session = async (permission: unknown) => {
    state.permission(permission);
    return { seller: { id: "s1", businessNameEn: "Own Co", tier: "STANDARD", commissionRate: 10 }, membership: { permissions: state.granted } };
  };
  return { requireSellerPermission: session, requireSellerAnyPermission: session };
});
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/app/shipments/actions", () => ({ createShipment: async () => undefined }));
vi.mock("@/app/shipments/shipment-forms", () => ({ ShipmentDetailsForm: () => null }));
vi.mock("@avenick/database", () => ({
  sellerOrderStatus: (status: string) => status,
  isReleasedToSeller: () => true,
  committedReceivableWhere: () => ({}),
  getSellerLineDiscounts: async () => ({
    byLine: state.lineDiscounts,
    byOrder: new Map(state.lineDiscounts.size ? [["o1", [...state.lineDiscounts.values()].reduce((a, b) => a + b, 0)]] : []),
  }),
  getSellerPayoutStatements: async () => state.payouts,
  db: {
    sellerFinancialAdjustment: { groupBy: async () => [] },
    order: {
      findFirst: async () => ({
        orderNumber: "AV-1001", createdAt: new Date("2026-12-01"), currency: "SAR", type: "B2C", status: "CONFIRMED",
        shippingAddress: {}, notes: null, shipments: [], user: { firstName: "Buyer", lastName: "One" }, company: null,
        items: [
          { id: "l1", nameEn: "Pump", sku: "P-1", quantity: 2, unitPrice: 100, vatAmount: 27, total: 207, status: "CONFIRMED" },
          { id: "l2", nameEn: "Valve", sku: "V-1", quantity: 1, unitPrice: 50, vatAmount: 7.5, total: 57.5, status: "CONFIRMED" },
        ],
      }),
    },
  },
}));

import OrderDetail from "../orders/[id]/page";
import Payouts from "../payouts/page";

beforeEach(() => {
  vi.stubGlobal("React", React);
  state.locale = "en";
  state.lineDiscounts = new Map();
  state.payouts = [];
  state.granted = ["*"];
});
afterEach(() => vi.unstubAllGlobals());

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const order = async () => text(renderToStaticMarkup(await OrderDetail({ params: Promise.resolve({ id: "o1" }) })));
const payouts = async () => renderToStaticMarkup(await Payouts());

it("shows the price before discount, the discount and the seller's discount total", async () => {
  state.lineDiscounts = new Map([["l1", 20]]);
  const page = await order();
  expect(page).toContain("Before discount SAR 200.00");
  expect(page).toContain("−SAR 20.00");
  expect(page).toContain(en.sellerOps.orderDetail.summary.subtotalBeforeDiscount);
  expect(page).toContain(en.sellerOps.orderDetail.summary.discount);
  // 250 before discount, less 20, plus 34.50 VAT.
  expect(page).toContain("SAR 250.00");
  expect(page).toContain("SAR 264.50");
});

it("says nothing about discounts on an order that had none", async () => {
  const page = await order();
  expect(page).not.toContain("Before discount");
  expect(page).not.toContain(en.sellerOps.orderDetail.summary.discount);
});

const payout = {
  id: "p1", amount: 150, receivableDeducted: 60, difference: 0, linesNet: 210, currency: "SAR", status: "PENDING", reference: null,
  periodFrom: new Date("2026-12-01"), periodTo: new Date("2026-12-28"), processedAt: null,
  lines: [
    { orderId: "o1", orderNumber: "AV-1001", gross: 92, discount: 20, commission: 8, net: 84 },
    { orderId: "o2", orderNumber: "AV-1002", gross: 140, discount: null, commission: 14, net: 126 },
  ],
};

it("lists the orders a payout covers, with the deduction that makes them add up", async () => {
  state.payouts = [payout];
  const html = await payouts();
  const page = text(html);
  expect(state.permission).toHaveBeenLastCalledWith("finance.view");
  expect(html).toContain('href="/orders/o1"');
  expect(html).toContain('href="/orders/o2"');
  expect(page).toContain(en.sellerOps.payouts.discountNotice);
  for (const figure of ["AV-1001", "SAR 20.00", "SAR 92.00", "SAR 84.00", "SAR 210.00", "−SAR 60.00", "SAR 150.00"]) {
    expect(page).toContain(figure);
  }
  expect(page).not.toContain(en.sellerOps.payouts.orders.uncoveredRefund);
  expect(page).not.toContain(en.sellerOps.payouts.orders.otherDifference);
});

it.each(["orders.view", "orders.fulfill"])("links the order numbers for a viewer with %s", async (permission) => {
  state.granted = ["finance.view", permission];
  state.payouts = [payout];
  expect(await payouts()).toContain('href="/orders/o1"');
});

it("shows the order numbers as text to a viewer who cannot open orders", async () => {
  state.granted = ["finance.view"];
  state.payouts = [payout];
  const html = await payouts();
  expect(text(html)).toContain("AV-1001");
  expect(html).not.toContain('href="/orders/');
});

it("says a refund recovered as a debt is not in the sales figure", async () => {
  state.payouts = [payout];
  const page = text(await payouts());
  expect(page).toContain("refunds netted against the order itself");
  expect(page).toContain("a refund recovered as a debt is shown under the table instead");
});

it("states a refund the payout could not cover", async () => {
  state.payouts = [{ ...payout, amount: 0, receivableDeducted: 0, linesNet: 0, difference: 40, lines: [{ ...payout.lines[0]!, gross: 0, commission: 0, net: 0 }] }];
  const page = text(await payouts());
  expect(page).toContain(en.sellerOps.payouts.orders.uncoveredRefund);
  expect(page).toContain("+SAR 40.00");
});

it("renders both screens in Arabic", async () => {
  state.locale = "ar";
  state.lineDiscounts = new Map([["l1", 20]]);
  state.payouts = [payout];
  expect(await order()).toContain(ar.sellerOps.orderDetail.summary.discount);
  const page = text(await payouts());
  expect(page).toContain(ar.sellerOps.payouts.discountNotice);
  expect(page).toContain(ar.sellerOps.payouts.orders.title);
});
