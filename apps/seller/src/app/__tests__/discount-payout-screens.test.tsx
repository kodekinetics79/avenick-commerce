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
  /** Whole-history rows as the groupBy returns them; null means "just the page's payouts". */
  history: null as null | Array<{ currency: string; status: string; _sum: { amount: number }; _count: { _all: number } }>,
  requestedPage: vi.fn(),
  /** The orders of the opened payout, and the arguments they were asked for with. */
  lines: [] as unknown[],
  requestedLines: vi.fn(),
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
  getSellerPayoutStatements: async (_sellerId: string, page: number) => {
    state.requestedPage(page);
    return state.payouts;
  },
  SELLER_PAYOUTS_PER_PAGE: 12,
  getSellerPayoutLines: async (...args: unknown[]) => {
    state.requestedLines(...args);
    return state.lines;
  },
  SELLER_PAYOUT_LINES_PER_PAGE: 100,
  db: {
    sellerPayout: {
      groupBy: async () => state.history ?? (state.payouts as Array<{ currency: string; status: string; amount: number }>)
        .map((p) => ({ currency: p.currency, status: p.status, _sum: { amount: p.amount }, _count: { _all: 1 } })),
    },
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
  state.history = null;
  state.requestedPage.mockClear();
  state.lines = [];
  state.requestedLines.mockClear();
  state.granted = ["*"];
});
afterEach(() => vi.unstubAllGlobals());

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const order = async () => text(renderToStaticMarkup(await OrderDetail({ params: Promise.resolve({ id: "o1" }) })));
const payouts = async (params: { page?: string; payout?: string; lines?: string } = {}) =>
  renderToStaticMarkup(await Payouts({ searchParams: Promise.resolve(params) }));
const opened = () => payouts({ payout: "p1" });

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
  id: "p1", amount: 150, receivableDeducted: 60, difference: 0, currency: "SAR", status: "PENDING", reference: null,
  periodFrom: new Date("2026-12-01"), periodTo: new Date("2026-12-28"), processedAt: null,
  lineCount: 2, gross: 232, commission: 22, linesNet: 210,
};
const orderLines = [
  { orderId: "o1", orderNumber: "AV-1001", gross: 92, discount: 20, commission: 8, net: 84 },
  { orderId: "o2", orderNumber: "AV-1002", gross: 140, discount: null, commission: 14, net: 126 },
];

it("lists the orders a payout covers, with the deduction that makes them add up", async () => {
  state.payouts = [payout];
  state.lines = orderLines;
  const html = await opened();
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
  state.lines = orderLines;
  expect(await opened()).toContain('href="/orders/o1"');
});

it("shows the order numbers as text to a viewer who cannot open orders", async () => {
  state.granted = ["finance.view"];
  state.payouts = [payout];
  state.lines = orderLines;
  const html = await opened();
  expect(text(html)).toContain("AV-1001");
  expect(html).not.toContain('href="/orders/');
});

it("says a refund recovered as a debt is not in the sales figure", async () => {
  state.payouts = [payout];
  const page = text(await opened());
  expect(page).toContain("refunds netted against the order itself");
  expect(page).toContain("a refund recovered as a debt is shown under the table instead");
});

it("states a refund the payout could not cover", async () => {
  state.payouts = [{ ...payout, amount: 0, receivableDeducted: 0, lineCount: 1, gross: 0, commission: 0, linesNet: 0, difference: 40 }];
  state.lines = [{ ...orderLines[0]!, gross: 0, commission: 0, net: 0 }];
  const page = text(await opened());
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

const longHistory = [
  { currency: "SAR", status: "PENDING", _sum: { amount: 900 }, _count: { _all: 3 } },
  { currency: "SAR", status: "PAID", _sum: { amount: 4100 }, _count: { _all: 27 } },
];

it("reports totals and the payout count for the whole history, not for the page shown", async () => {
  state.history = longHistory;
  state.payouts = [payout];
  const page = text(await payouts({ page: "2" }));
  expect(page).toContain("SAR 900.00");
  expect(page).toContain("SAR 4,100.00");
  expect(page).toContain("30 payouts recorded");
});

// 30 payouts make three pages of 12.
it.each([
  { asked: undefined, shown: 1, previous: null, next: "/payouts?page=2" },
  { asked: "2", shown: 2, previous: "/payouts", next: "/payouts?page=3" },
  { asked: "3", shown: 3, previous: "/payouts?page=2", next: null },
  { asked: "999", shown: 3, previous: "/payouts?page=2", next: null },
  { asked: "-1", shown: 1, previous: null, next: "/payouts?page=2" },
  { asked: "x", shown: 1, previous: null, next: "/payouts?page=2" },
])("shows page $shown with its links when asked for $asked", async ({ asked, shown, previous, next }) => {
  state.history = longHistory;
  state.payouts = [payout];
  const html = await payouts({ page: asked });
  expect(state.requestedPage).toHaveBeenLastCalledWith(shown);
  expect(text(html)).toContain(`Page ${shown} of 3`);
  const link = (label: string) => html.match(new RegExp(`<a[^>]*href="([^"]*)"[^>]*>${label}</a>`))?.[1] ?? null;
  expect(link("Previous")).toBe(previous);
  expect(link("Next")).toBe(next);
});

it("shows no page links when the history fits on one page", async () => {
  state.payouts = [payout];
  expect(text(await payouts())).not.toContain("Page 1 of 1");
});

/** The link that opens or closes one payout's orders. */
const toggle = (html: string) => {
  const tag = html.match(/<a[^>]*aria-expanded="[^"]*"[^>]*>/)?.[0] ?? "";
  return {
    expanded: tag.match(/aria-expanded="([^"]*)"/)?.[1],
    href: tag.match(/href="([^"]*)"/)?.[1]?.replaceAll("&amp;", "&"),
    controls: tag.match(/aria-controls="([^"]*)"/)?.[1],
  };
};
/** A page link inside the named navigation, or null. */
const pageLink = (html: string, nav: string, label: string) => {
  const inside = html.match(new RegExp(`<nav aria-label="${nav}"[^>]*>(.*?)</nav>`))?.[1] ?? "";
  const href = inside.match(new RegExp(`<a[^>]*href="([^"]*)"[^>]*>${label}</a>`))?.[1];
  return href?.replaceAll("&amp;", "&") ?? null;
};

it("reads and renders no orders until a payout is opened", async () => {
  state.payouts = [payout];
  state.lines = orderLines;
  const html = await payouts();
  expect(state.requestedLines).not.toHaveBeenCalled();
  expect(html).not.toContain("AV-1001");
  expect(toggle(html)).toEqual({ expanded: "false", href: "/payouts?payout=p1", controls: undefined });
});

it("marks the opened payout as expanded, names the region it controls and links to close it", async () => {
  state.payouts = [payout];
  state.lines = orderLines;
  const html = await opened();
  expect(state.requestedLines.mock.calls).toEqual([["s1", "p1", 1]]);
  const link = toggle(html);
  expect(link).toEqual({ expanded: "true", href: "/payouts", controls: "payout-lines-p1" });
  expect(html).toContain(`id="${link.controls}"`);
});

// The id comes from the URL, and only this seller's payouts are listed.
it("shows no orders for a payout id that is not one of the seller's", async () => {
  state.payouts = [payout];
  state.lines = orderLines;
  const html = await payouts({ payout: "another-sellers" });
  expect(state.requestedLines).not.toHaveBeenCalled();
  expect(html).not.toContain("AV-1001");
  expect(toggle(html).expanded).toBe("false");
});

it("takes the columns and footer of a payout from all its orders, not from those shown", async () => {
  state.payouts = [{ ...payout, lineCount: 250, gross: 90000, commission: 9000, linesNet: 81000 }];
  state.lines = orderLines;
  const page = text(await opened());
  expect(page).toContain("SAR 90,000.00");
  expect(page).toContain("−SAR 9,000.00");
  expect(page).toContain("SAR 81,000.00");
  expect(page).toContain(en.sellerOps.payouts.orders.linesNetAll);
});

// 250 orders make three pages of 100.
it.each([
  { asked: undefined, shown: 1, previous: null, next: "/payouts?payout=p1&lines=2" },
  { asked: "2", shown: 2, previous: "/payouts?payout=p1", next: "/payouts?payout=p1&lines=3" },
  { asked: "999", shown: 3, previous: "/payouts?payout=p1&lines=2", next: null },
  { asked: "x", shown: 1, previous: null, next: "/payouts?payout=p1&lines=2" },
])("shows page $shown of an opened payout's orders when asked for $asked", async ({ asked, shown, previous, next }) => {
  state.payouts = [{ ...payout, lineCount: 250 }];
  state.lines = orderLines;
  const html = await payouts({ payout: "p1", lines: asked });
  expect(state.requestedLines).toHaveBeenLastCalledWith("s1", "p1", shown);
  expect(text(html)).toContain(`Page ${shown} of 3`);
  const nav = en.sellerOps.payouts.orders.pages;
  expect(pageLink(html, nav, "Previous")).toBe(previous);
  expect(pageLink(html, nav, "Next")).toBe(next);
});

it("keeps the history page while opening and closing a payout", async () => {
  state.history = longHistory;
  state.payouts = [{ ...payout, lineCount: 250 }];
  state.lines = orderLines;
  expect(toggle(await payouts({ page: "2" })).href).toBe("/payouts?page=2&payout=p1");
  const html = await payouts({ page: "2", payout: "p1" });
  expect(toggle(html).href).toBe("/payouts?page=2");
  expect(pageLink(html, en.sellerOps.payouts.orders.pages, "Next")).toBe("/payouts?page=2&payout=p1&lines=2");
  // Another page of the history opens with nothing expanded.
  expect(pageLink(html, en.sellerOps.payouts.pagination.label, "Next")).toBe("/payouts?page=3");
});
