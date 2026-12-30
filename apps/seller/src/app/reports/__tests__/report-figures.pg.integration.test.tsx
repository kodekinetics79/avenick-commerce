import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
import { LedgerTable, Stat } from "@avenick/ui";
import en from "../../../../messages/en.json";
import { sellerTask7Fixture } from "../../../../../../packages/database/src/__tests__/helpers/seller-task7-fixture";

const session = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-instance", () => ({ auth: session }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/onboarding-checklist", () => ({ OnboardingChecklist: () => null }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async (namespace: string) =>
    createTranslator({ locale: "en", messages: en, namespace: namespace as never }),
}));
import ReportsPage from "../page";
import AnalyticsPage from "../../analytics/page";
import DashboardPage from "../../dashboard/page";
import PerformancePage from "../../performance/page";
import ToFulfilPage from "../../orders/to-fulfil/page";

const run = integrationSuite();
type Fixture = Awaited<ReturnType<typeof sellerTask7Fixture>>;
const fixtures: Fixture[] = [];
async function fixture() {
  const f = await sellerTask7Fixture();
  fixtures.push(f);
  session.mockResolvedValue({ user: { id: f.owner.id, role: "SELLER_OWNER" } });
  return f;
}
const render = (page: React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {page}
    </NextIntlClientProvider>,
  );
function elements(node: React.ReactNode, type: unknown): React.ReactElement<Record<string, any>>[] {
  return React.Children.toArray(node).flatMap((child) => {
    if (!React.isValidElement<Record<string, any>>(child)) return [];
    return [...(child.type === type ? [child] : []), ...elements(child.props.children, type)];
  });
}
const statProps = (page: React.ReactNode, label: string) =>
  elements(page, Stat).find((e) => e.props.label === label)?.props;

/** `listLines: false` is a legacy refund that does not say which lines it was for. */
async function refunded(
  f: Fixture,
  order: Awaited<ReturnType<Fixture["order"]>>,
  amount: number,
  { listLines = true } = {},
) {
  const item = order.items[0]!;
  const ret = await db.returnRequest.create({
    data: {
      sellerId: f.seller.id,
      orderId: order.id,
      returnNumber: crypto.randomUUID(),
      reason: "Returned",
      status: "REFUNDED",
      refundAmount: amount,
      ...(listLines
        ? { items: { create: { orderItemId: item.id, quantity: 1, netAmount: amount, vatAmount: 0, grossAmount: amount } } }
        : {}),
    },
  });
  await db.refund.create({
    data: { returnRequestId: ret.id, orderId: order.id, amount, status: "COMPLETED" },
  });
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  session.mockReset();
});
afterEach(async () => {
  for (const f of fixtures.splice(0).reverse()) await f.cleanup();
  vi.unstubAllGlobals();
});

run("seller report and dashboard figures", () => {
  it("totals every row in the database and says when a download is capped", async () => {
    const f = await fixture();
    const p = await f.product();
    const order = await f.order(p.id, { total: 1 });
    const line = order.items[0]!;
    await db.orderItem.createMany({
      data: Array.from({ length: 1000 }, () => ({
        orderId: order.id, sellerId: f.seller.id, productId: p.id, sku: line.sku, nameEn: line.nameEn,
        nameAr: line.nameAr, quantity: 1, unitPrice: 1, vatAmount: 0, total: 1,
      })),
    });
    await db.commission.createMany({
      data: Array.from({ length: 1001 }, () => ({
        sellerId: f.seller.id, orderId: order.id, amount: 1, rate: 10, currency: "AED" as const,
      })),
    });
    const returnIds = Array.from({ length: 501 }, () => crypto.randomUUID());
    await db.returnRequest.createMany({
      data: returnIds.map((id) => ({
        id, sellerId: f.seller.id, orderId: order.id, returnNumber: id, reason: "Returned", status: "REFUNDED" as const,
      })),
    });
    await db.refund.createMany({
      data: returnIds.map((id) => ({ returnRequestId: id, orderId: order.id, amount: 1, status: "COMPLETED" as const })),
    });
    await db.sellerPayout.createMany({
      data: Array.from({ length: 501 }, (_, i) => ({
        sellerId: f.seller.id, currency: "AED" as const, amount: 1,
        status: i === 0 ? ("FAILED" as const) : ("PENDING" as const),
        periodFrom: new Date(), periodTo: new Date(),
        // Dated old on purpose: other suites share this database, and the admin settlement board
        // lists only the newest 500 payouts, so these would push theirs off it.
        createdAt: new Date(0),
      })),
    });

    const page = await ReportsPage();
    // 1001 lines of 1 AED, less 501 completed refunds of 1 AED.
    expect(statProps(page, "Seller-line sales")?.value).toBe("AED 500.00");
    expect(statProps(page, "Seller-line sales")?.note).toContain("1001");
    expect(statProps(page, "Recorded refunds")?.value).toBe("AED 501.00");
    expect(statProps(page, "Recorded refunds")?.note).toContain("501");
    expect(statProps(page, "Commission recorded")?.value).toBe("AED 1,001.00");
    expect(statProps(page, "Commission recorded")?.note).toContain("1001");
    expect(statProps(page, "Pending payouts")?.value).toBe("AED 501.00");
    expect(statProps(page, "Pending payouts")?.note).toContain("501");
    const html = render(page);
    expect(html).toContain("Newest 1000 of 1001 rows");
    expect(html).toContain("501 rows");
    expect(html).toContain("at most the newest 1000 rows");
    // Seeds about 3,000 rows; the default 5s is too short when every suite runs at once.
  }, 30_000);

  it("subtracts completed refunds from report and analytics sales", async () => {
    const f = await fixture();
    const p = await f.product();
    const partly = await f.order(p.id, { total: 100 });
    await refunded(f, partly, 30);
    // A fully returned order: what lane "returns" writes on a full refund.
    const full = await f.order(p.id, { total: 50, status: "RETURNED", paymentStatus: "REFUNDED", lineStatus: "RETURNED" });
    await refunded(f, full, 50);
    await f.order(p.id, { total: 999, paymentStatus: "UNPAID" });

    expect(statProps(await ReportsPage(), "Seller-line sales")?.value).toBe("AED 70.00");
    expect(statProps(await AnalyticsPage(), "Total revenue (AED)")?.value).toBe("AED 70.00");
  });

  it("gives a sales download whose net column adds up to the sales figure", async () => {
    // Another seller's refunds must not touch this seller's figures.
    const other = await fixture();
    await refunded(other, await other.order((await other.product()).id, { total: 400 }), 400);

    const f = await fixture();
    const p = await f.product();
    const partly = await f.order(p.id, { total: 100 });
    await refunded(f, partly, 30);
    const full = await f.order(p.id, { total: 50, status: "RETURNED", paymentStatus: "REFUNDED", lineStatus: "RETURNED" });
    await refunded(f, full, 50);
    const legacy = await f.order(p.id, { total: 100 });
    const line = legacy.items[0]!;
    await db.orderItem.create({
      data: {
        orderId: legacy.id, sellerId: f.seller.id, productId: p.id, sku: line.sku, nameEn: line.nameEn,
        nameAr: line.nameAr, quantity: 1, unitPrice: 200, vatAmount: 0, total: 200,
      },
    });
    await refunded(f, legacy, 10, { listLines: false });

    const page = await ReportsPage();
    expect(statProps(page, "Seller-line sales")?.value).toBe("AED 360.00");
    expect(statProps(page, "Seller-line sales")?.note).toContain("4");

    const href: string = elements(page, "a").find((a) => a.props.download === "seller-sales.csv")!.props.href;
    const [header, ...rows] = decodeURIComponent(href.slice(href.indexOf(",") + 1))
      .split("\n")
      .map((row) => row.split(","));
    expect(header!.slice(-3)).toEqual(["Total", "Refunded", "Net"]);
    expect(rows.map((row) => [row[0], ...row.slice(-3)].join(" ")).sort()).toEqual(
      [
        `${partly.orderNumber} 100.00 30.00 70.00`,
        `${full.orderNumber} 50.00 50.00 0.00`,
        // 10 split 1:2 over the two lines of the legacy refund's order.
        ...(await db.orderItem.findMany({ where: { orderId: legacy.id }, orderBy: { id: "asc" } })).map((item) =>
          Number(item.total) === 100
            ? `${legacy.orderNumber} 100.00 3.33 96.67`
            : `${legacy.orderNumber} 200.00 6.67 193.33`,
        ),
      ].sort(),
    );
    expect(rows.reduce((sum, row) => sum + Number(row.at(-1)), 0).toFixed(2)).toBe("360.00");
    // Analytics nets the same refunds, including the one that lists no lines.
    expect(statProps(await AnalyticsPage(), "Total revenue (AED)")?.value).toBe("AED 360.00");
  });

  it("shows listing-traffic sales in the currency they were taken in", async () => {
    const f = await fixture();
    const p = await f.product();
    const old = new Date(Date.now() - 90 * 86_400_000);
    await f.order(p.id, { currency: "AED", at: old });
    await f.order(p.id, { currency: "AED", at: old });
    await f.order(p.id, { currency: "SAR", total: 210 });

    const table = elements(await AnalyticsPage(), LedgerTable).find((e) =>
      e.props.columns.some((column: { key: string }) => column.key === "sales"),
    )!;
    const sales = table.props.columns.find((column: { key: string }) => column.key === "sales");
    expect(sales.render(table.props.rows[0])).toBe("SAR 210.00");
  });

  it("links lines to fulfil to a list holding exactly those lines", async () => {
    const f = await fixture();
    const p = await f.product();
    const waiting = await f.order(p.id, { lineStatus: "CONFIRMED" });
    await f.order(p.id, { status: "SHIPPED", lineStatus: "SHIPPED" });

    const cell = statProps(await DashboardPage(), "Order lines to fulfil")!;
    expect(cell.value).toBe(1);
    expect(cell.href).toBe("/orders/to-fulfil");
    const table = elements(await ToFulfilPage(), LedgerTable)[0]!;
    expect(table.props.rows.map((row: { id: string }) => row.id)).toEqual([waiting.items[0]!.id]);
    expect(render(await ToFulfilPage())).toContain(waiting.orderNumber);
  });

  it("measures return rate and monthly orders over placed orders and accepted returns only", async () => {
    const f = await fixture();
    const p = await f.product();
    const order = await f.order(p.id);
    await f.order(p.id, { status: "RETURNED", paymentStatus: "REFUNDED", lineStatus: "RETURNED" });
    await f.order(p.id, { status: "PENDING_PAYMENT", paymentStatus: "UNPAID" });
    await f.order(p.id, { status: "CANCELLED" });
    await db.returnRequest.createMany({
      data: (["REQUESTED", "REJECTED"] as const).map((status) => ({
        sellerId: f.seller.id, orderId: order.id, returnNumber: crypto.randomUUID(), reason: "r", status,
      })),
    });

    expect(render(await PerformancePage())).toContain("1 return request across 2 orders");
  });
});
