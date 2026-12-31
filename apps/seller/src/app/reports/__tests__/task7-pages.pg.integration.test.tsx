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
import PayoutsPage from "../../payouts/page";
import InvoicesPage from "../../invoices/page";
import CommissionPage from "../../commission/page";
import { GET as dashboardApi } from "../../api/seller/dashboard/route";
import { GET as invoiceXml } from "../../api/invoices/[id]/xml/route";

const run = integrationSuite();
const fixtures: Awaited<ReturnType<typeof sellerTask7Fixture>>[] = [];
const staffIds: string[] = [];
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
function stat(page: React.ReactNode, label: string) {
  return elements(page, Stat).find((e) => e.props.label === label)?.props.value;
}
function csv(html: string, name: string) {
  const link = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*download="([^"]+)"/g)].find(
    (m) => m[2] === name,
  );
  return link
    ? decodeURIComponent(
        link[1]!.replaceAll("&#x27;", "'").replaceAll("&amp;", "&").split(",").slice(1).join(","),
      )
    : null;
}
async function staff(f: Awaited<ReturnType<typeof fixture>>, permissions: string[]) {
  const user = await db.user.create({
    data: {
      email: `t7-staff-${crypto.randomUUID()}@example.test`,
      firstName: "Staff",
      lastName: "Audit",
      role: "SELLER_STAFF",
      status: "ACTIVE",
    },
  });
  staffIds.push(user.id);
  await db.sellerMembership.create({
    data: { userId: user.id, sellerId: f.seller.id, permissions },
  });
  session.mockResolvedValue({ user: { id: user.id, role: "SELLER_STAFF" } });
  return user;
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  session.mockReset();
});
afterEach(async () => {
  await db.user.deleteMany({ where: { id: { in: staffIds.splice(0) } } });
  for (const f of fixtures.splice(0).reverse()) await f.cleanup();
  vi.unstubAllGlobals();
});

run("Task 7 server pages with real PostgreSQL and durable seller authorization", () => {
  it("shows dashboard money with currency and processing payouts", async () => {
    const f = await fixture();
    const p = await f.product();
    await f.order(p.id, { total: 105 });
    await f.order(p.id, { total: 210, currency: "SAR" });
    await f.payout("AED", 10);
    await f.payout("SAR", 20, "PROCESSING");
    const page = await DashboardPage();
    expect(stat(page, "Revenue this month")).toBe("AED 105.00 · SAR 210.00");
    expect(stat(page, "Pending payout")).toBe("AED 10.00 · SAR 20.00");
  });

  it("shows traffic unavailable rather than zero while preserving paid sales", async () => {
    const f = await fixture();
    const p = await f.product();
    await f.order(p.id);
    const failure = vi
      .spyOn(db.productViewSignal, "groupBy")
      .mockRejectedValueOnce(new Error("test read outage"));
    try {
      const page = await AnalyticsPage();
      expect(stat(page, "Total revenue (AED)")).toBe("AED 105.00");
      expect(stat(page, "Views")).toBeUndefined();
      expect(render(page)).toContain("Traffic could not be read for this account.");
    } finally {
      failure.mockRestore();
    }
  });

  it("does not count rejected or superseded documents as dashboard expiry work", async () => {
    const f = await fixture();
    await db.sellerDocument.createMany({
      data: [
        {
          sellerId: f.seller.id,
          type: "TRADE_LICENSE",
          fileName: "rejected.pdf",
          fileUrl: "rejected.pdf",
          status: "REJECTED",
          expiryDate: new Date(Date.now() + 86400000),
        },
        {
          sellerId: f.seller.id,
          type: "VAT_CERTIFICATE",
          fileName: "replaced.pdf",
          fileUrl: "replaced.pdf",
          status: "REJECTED",
          rejectionReason: "Superseded by a newer upload",
          expiryDate: new Date(Date.now() + 86400000),
        },
      ],
    });
    expect(render(await DashboardPage())).not.toContain("Documents expiring");
  });

  it("withholds rejected expiry work from the dashboard API", async () => {
    const f = await fixture();
    await db.sellerDocument.create({
      data: {
        sellerId: f.seller.id,
        type: "TRADE_LICENSE",
        fileName: "rejected.pdf",
        fileUrl: "rejected.pdf",
        status: "REJECTED",
        expiryDate: new Date(Date.now() + 86400000),
      },
    });
    const response = await dashboardApi();
    expect(response.status).toBe(200);
    expect((await response.json()).data.expiringDocs).toBe(0);
  });

  it.each([
    { label: "approved", status: "APPROVED", offset: 1, expected: 1 },
    { label: "pending review", status: "PENDING_REVIEW", offset: 1, expected: 1 },
    { label: "expired status with future expiry", status: "EXPIRED", offset: 1, expected: 1 },
    { label: "rejected", status: "REJECTED", offset: 1, expected: 0 },
    {
      label: "superseded history",
      status: "REJECTED",
      offset: 1,
      expected: 0,
      rejectionReason: "Superseded by a newer upload",
    },
    { label: "no expiry", status: "APPROVED", offset: null, expected: 0 },
    { label: "past expiry", status: "APPROVED", offset: -1, expected: 0 },
    { label: "expiry at now", status: "APPROVED", offset: 0, expected: 0 },
    { label: "expiry at 30 days", status: "APPROVED", offset: 30 * 86400000, expected: 1 },
    { label: "expiry beyond 30 days", status: "APPROVED", offset: 30 * 86400000 + 1, expected: 0 },
  ] as const)("dashboard API and page expiry semantics: $label", async (testCase) => {
    const f = await fixture();
    const now = new Date("2026-12-26T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    try {
      await db.sellerDocument.create({
        data: {
          sellerId: f.seller.id,
          type: "TRADE_LICENSE",
          fileName: "expiry.pdf",
          fileUrl: "expiry.pdf",
          status: testCase.status,
          expiryDate: testCase.offset === null ? null : new Date(now.getTime() + testCase.offset),
          rejectionReason: "rejectionReason" in testCase ? testCase.rejectionReason : null,
        },
      });
      const response = await dashboardApi();
      expect(response.status).toBe(200);
      expect((await response.json()).data.expiringDocs).toBe(testCase.expected);
      expect(render(await DashboardPage()).includes("Documents expiring")).toBe(
        testCase.expected === 1,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("dashboard API expiry excludes another seller's documents", async () => {
    const other = await fixture();
    await db.sellerDocument.create({
      data: {
        sellerId: other.seller.id,
        type: "TRADE_LICENSE",
        fileName: "foreign.pdf",
        fileUrl: "foreign.pdf",
        status: "APPROVED",
        expiryDate: new Date(Date.now() + 86400000),
      },
    });
    await fixture();
    const response = await dashboardApi();
    expect(response.status).toBe(200);
    expect((await response.json()).data.expiringDocs).toBe(0);
  });

  it("dashboard API retains authentication and current membership capability checks", async () => {
    session.mockResolvedValue(null);
    expect((await dashboardApi()).status).toBe(401);
    const f = await fixture();
    const user = await staff(f, ["dashboard.view"]);
    expect((await dashboardApi()).status).toBe(200);
    await db.sellerMembership.update({
      where: { userId: user.id },
      data: { permissions: ["analytics.view"] },
    });
    expect((await dashboardApi()).status).toBe(403);
  });

  it.each([
    { who: "owner", permissions: null, finance: true, orders: true },
    { who: "dashboard.view only", permissions: [], finance: false, orders: false },
    { who: "finance.view", permissions: ["finance.view"], finance: true, orders: false },
    { who: "orders.view", permissions: ["orders.view"], finance: false, orders: true },
    { who: "orders.fulfill", permissions: ["orders.fulfill"], finance: false, orders: true },
  ])(
    "dashboard money and orders follow the capability: $who",
    async ({ permissions, finance, orders }) => {
      const f = await fixture();
      const p = await f.product();
      const order = await f.order(p.id, { total: 105 });
      await f.payout("AED", 777);
      if (permissions) await staff(f, ["dashboard.view", ...permissions]);

      const { dashboard } = (await (await dashboardApi()).json()).data;
      for (const key of [
        "monthRevenue",
        "monthRevenueByCurrency",
        "pendingPayoutAmount",
        "pendingPayoutByCurrency",
      ])
        expect(key in dashboard, key).toBe(finance);
      expect("recentOrders" in dashboard).toBe(orders);
      expect(JSON.stringify(dashboard).includes(order.orderNumber)).toBe(orders);
      expect(dashboard).toMatchObject({ activeListings: 1, todayOrderCount: 1 });

      const page = await DashboardPage();
      const html = render(page);
      expect(stat(page, "Revenue this month")).toBe(finance ? "AED 105.00" : undefined);
      expect(stat(page, "Pending payout")).toBe(finance ? "AED 777.00" : undefined);
      expect(stat(page, "Active listings")).toBe(1);
      expect(html.includes("AED 777.00")).toBe(finance);
      expect(html.includes("AED 105.00")).toBe(finance || orders);
      expect(html.includes(order.orderNumber)).toBe(orders);
      expect(html.includes(en.sellerShell.dashboard.trading.dateline)).toBe(finance);
      expect(html.includes(en.sellerShell.dashboard.recentOrders.title)).toBe(orders);
    },
  );

  it("withholds finance, inventory and return report data from analytics-only staff", async () => {
    const f = await fixture();
    await f.payout("AED", 777);
    await f.product({ qty: 17, name: "Private stock" });
    await staff(f, ["analytics.view"]);
    const page = await ReportsPage(),
      html = render(page);
    expect(stat(page, "Pending payouts")).toBeUndefined();
    expect(stat(page, "Commission recorded")).toBeUndefined();
    expect(stat(page, "Recorded refunds")).toBeUndefined();
    expect(csv(html, "seller-inventory.csv")).toBeNull();
    expect(html).not.toContain('href="/invoices"');
    expect(html).not.toContain('href="/payouts"');
    expect(html).not.toContain('href="/returns"');
  });

  it("keeps granted exports and rejects a revoked analytics grant on the next request", async () => {
    const f = await fixture();
    const user = await staff(f, ["analytics.view", "inventory.view"]);
    expect(csv(render(await ReportsPage()), "seller-inventory.csv")).not.toBeNull();
    await db.sellerMembership.update({
      where: { userId: user.id },
      data: { permissions: ["inventory.view"] },
    });
    await expect(ReportsPage()).rejects.toThrow("redirect:/forbidden");
  });

  it("exports paid, non-cancelled seller lines only, using their currency and UTC date", async () => {
    const foreign = await fixture();
    const foreignP = await foreign.product();
    await foreign.order(foreignP.id, { total: 9999 });
    const f = await fixture();
    const p = await f.product();
    const paid = await f.order(p.id, {
      currency: "SAR",
      total: 210,
      at: new Date("2026-12-01T23:59:00Z"),
    });
    const unpaid = await f.order(p.id, { paymentStatus: "UNPAID", total: 900 });
    const cancelled = await f.order(p.id, { lineStatus: "CANCELLED", total: 800 });
    const value = csv(render(await ReportsPage()), "seller-sales.csv")!;
    expect(value).toContain(paid.orderNumber);
    expect(value).toContain("2026-12-01T23:59:00.000Z");
    expect(value).toContain("SAR,210.00");
    expect(value).not.toContain(unpaid.orderNumber);
    expect(value).not.toContain(cancelled.orderNumber);
    expect(value).not.toContain("9999.00");
  });

  it("quotes carriage returns inside CSV fields and neutralizes spreadsheet formulas", async () => {
    const f = await fixture();
    const p = await f.product();
    const order = await f.order(p.id);
    await db.orderItem.update({
      where: { id: order.items[0]!.id },
      data: { nameEn: "Plain\r=1+1", sku: '=HYPERLINK("x")' },
    });
    const value = csv(render(await ReportsPage()), "seller-sales.csv")!;
    expect(value).toContain('"Plain\r=1+1"');
    expect(value).toContain('"\'=HYPERLINK(""x"")"');
  });

  it("reports completed refund ledger amounts rather than requested refund estimates", async () => {
    const f = await fixture();
    const p = await f.product();
    const o = await f.order(p.id);
    await db.returnRequest.create({
      data: {
        sellerId: f.seller.id,
        orderId: o.id,
        returnNumber: crypto.randomUUID(),
        reason: "Requested",
        refundAmount: 99,
      },
    });
    const ret = await db.returnRequest.create({
      data: {
        sellerId: f.seller.id,
        orderId: o.id,
        returnNumber: crypto.randomUUID(),
        reason: "Completed",
        refundAmount: 50,
        status: "REFUNDED",
      },
    });
    await db.refund.create({
      data: { returnRequestId: ret.id, orderId: o.id, amount: 7, status: "COMPLETED" },
    });
    expect(stat(await ReportsPage(), "Recorded refunds")).toBe("AED 7.00");
  });

  it("excludes cancelled lines and unpaid orders from analytics and keeps equal-name products distinct", async () => {
    const f = await fixture();
    const p = await f.product({ name: "Same name" }),
      q = await f.product({ name: "Same name" });
    await f.order(p.id, { total: 105 });
    await f.order(q.id, { total: 210 });
    await f.order(p.id, { total: 900, paymentStatus: "UNPAID" });
    await f.order(p.id, { total: 800, lineStatus: "CANCELLED" });
    const page = await AnalyticsPage();
    expect(stat(page, "Total revenue (AED)")).toBe("AED 315.00");
    const table = elements(page, LedgerTable).find(
      (e) => e.props.title === en.sellerShell.analytics.top.title,
    )!;
    expect(table.props.rows).toHaveLength(2);
  });

  it("keeps separate products with the same display name in the analytics ranking", async () => {
    const f = await fixture();
    const p = await f.product({ name: "Same name" }),
      q = await f.product({ name: "Same name" });
    await f.order(p.id);
    await f.order(q.id);
    const table = elements(await AnalyticsPage(), LedgerTable).find(
      (e) => e.props.title === en.sellerShell.analytics.top.title,
    )!;
    expect(table.props.rows).toHaveLength(2);
  });

  it("does not treat an absent commission breakdown as zero commission", async () => {
    const f = await fixture();
    await f.payout("AED", 42);
    const table = elements(await PayoutsPage({ searchParams: Promise.resolve({}) }), LedgerTable)[0]!;
    const column = table.props.columns.find((c: { key: string }) => c.key === "commission");
    expect(render(column.render(table.props.rows[0]))).toContain("—");
  });

  it("excludes labelled demo reviews from the seller buyer rating", async () => {
    const f = await fixture();
    const p = await f.product();
    await db.productReview.create({
      data: {
        productId: p.id,
        userId: f.owner.id,
        rating: 5,
        title: "[DEMO REVIEW — not a real customer] Fixture",
      },
    });
    expect(stat(await PerformancePage(), "Buyer rating")).toBe("—");
  });

  it("does not invent gross and commission figures for a payout without line detail", async () => {
    const f = await fixture();
    await f.payout("AED", 42);
    const table = elements(await PayoutsPage({ searchParams: Promise.resolve({}) }), LedgerTable)[0]!;
    const row = table.props.rows[0];
    const gross = table.props.columns.find((c: { key: string }) => c.key === "gross");
    const commission = table.props.columns.find((c: { key: string }) => c.key === "commission");
    expect(render(gross.render(row))).toContain("—");
    expect(render(commission.render(row))).toContain("—");
  });

  it("omits shipments with unknown delivery time and demo reviews from performance metrics", async () => {
    const f = await fixture();
    const p = await f.product();
    const o = await f.order(p.id);
    await db.shipment.createMany({
      data: [
        {
          sellerId: f.seller.id,
          orderId: o.id,
          shipmentNumber: crypto.randomUUID(),
          status: "DELIVERED",
          promisedBy: new Date("2026-12-10"),
          deliveredAt: new Date("2026-12-09"),
        },
        {
          sellerId: f.seller.id,
          orderId: o.id,
          shipmentNumber: crypto.randomUUID(),
          status: "DELIVERED",
          promisedBy: new Date("2026-12-10"),
        },
      ],
    });
    await db.productReview.create({
      data: {
        productId: p.id,
        userId: f.owner.id,
        rating: 5,
        title: "[DEMO REVIEW — not a real customer] Fixture",
      },
    });
    const page = await PerformancePage();
    expect(stat(page, "On-time delivery")).toBe("100%");
    expect(stat(page, "Buyer rating")).toBe("—");
  });

  it("keeps invoice XML seller-scoped, capability-checked and accepted-only", async () => {
    const f = await fixture(),
      other = await fixture();
    const p = await f.product();
    const o = await f.order(p.id);
    const invoice = await db.taxInvoice.create({
      data: {
        sellerId: f.seller.id,
        orderId: o.id,
        invoiceNo: "INV-task7",
        totalAmount: 105,
        netAmount: 100,
        vatAmount: 5,
        currency: "AED",
        invoiceType: "SIMPLIFIED",
        buyerSnapshot: {},
        sellerSnapshot: {},
        submissionStatus: "REPORTED",
        signedXml: "<Invoice/>",
      },
    });
    const read = () =>
      invoiceXml(new Request("http://localhost/api/invoices/x/xml"), {
        params: Promise.resolve({ id: invoice.id }),
      });
    expect((await read()).status).toBe(404);
    await staff(f, ["analytics.view"]);
    expect((await read()).status).toBe(403);
    session.mockResolvedValue({ user: { id: f.owner.id, role: "SELLER_OWNER" } });
    const response = await read();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.text()).toBe("<Invoice/>");
    expect(render(await InvoicesPage())).toContain(`/api/invoices/${invoice.id}/xml`);
    await db.taxInvoice.update({ where: { id: invoice.id }, data: { submissionStatus: "FAILED" } });
    expect((await read()).status).toBe(404);
    expect(render(await InvoicesPage())).not.toContain(`/api/invoices/${invoice.id}/xml`);
  });

  it("exports issued tax documents with credit notes as negatives so VAT is not overstated", async () => {
    const f = await fixture();
    const p = await f.product();
    const o = await f.order(p.id, { total: 105 });
    const invoice = await db.taxInvoice.create({
      data: {
        orderId: o.id,
        sellerId: f.seller.id,
        currency: "AED",
        invoiceType: "SIMPLIFIED",
        buyerSnapshot: {},
        sellerSnapshot: {},
        totalAmount: 105,
        netAmount: 100,
        vatAmount: 5,
        invoiceNo: `INV-${o.id}`,
        issuedAt: new Date(),
      },
    });
    const unit = await db.zatcaUnit.create({
      data: {
        supplierKey: f.seller.id,
        sellerId: f.seller.id,
        environment: "PRODUCTION",
        serial: "1-Example|2-Test|3-1",
        commonName: "Example unit",
        vatNumber: "399999999900003",
        sealedKey: "test",
        csr: "test",
      },
    });
    const document = (icv: number, data: { documentKey: string; typeCode: string; number: string; netAmount: number; vatAmount: number; totalAmount: number; originalDocumentId?: string }) =>
      db.zatcaDocument.create({
        data: {
          ...data,
          unitId: unit.id,
          taxInvoiceId: invoice.id,
          supplierKey: f.seller.id,
          profile: "SIMPLIFIED",
          uuid: crypto.randomUUID(),
          icv,
          previousHash: "test",
          hash: "test",
          signedXml: "<Invoice/>",
          qrCode: "test",
          model: {},
          issuedAt: new Date(Date.UTC(2026, 0, icv)),
        },
      });
    try {
      const sale = await document(1, { documentKey: "INVOICE:1", typeCode: "388", number: `INV-${o.id}`, netAmount: 100, vatAmount: 5, totalAmount: 105 });
      await document(2, { documentKey: "CREDIT:test", typeCode: "381", number: `CN-${o.id}`, netAmount: 40, vatAmount: 2, totalAmount: 42, originalDocumentId: sale.id });
      const value = csv(render(await ReportsPage()), "seller-invoices.csv")!;
      expect(value).toContain(`INV-${o.id},,`);
      expect(value).toContain("AED,100.00,5.00,105.00");
      expect(value).toContain(`CN-${o.id},INV-${o.id},`);
      expect(value).toContain("AED,-40.00,-2.00,-42.00");
    } finally {
      // Signed documents are immutable. Disable triggers only for this
      // transaction-local cleanup of this fixture in the disposable test DB.
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
        await tx.zatcaDocument.deleteMany({ where: { supplierKey: f.seller.id } });
        await tx.zatcaUnit.deleteMany({ where: { supplierKey: f.seller.id } });
      });
    }
  });

  it("keeps commission ledger currency, VAT basis and refund reversal semantics", async () => {
    const f = await fixture();
    const p = await f.product();
    const o = await f.order(p.id, { total: 105 });
    await db.orderItem.update({ where: { id: o.items[0]!.id }, data: { vatAmount: 5 } });
    await db.commission.createMany({
      data: [
        { sellerId: f.seller.id, orderId: o.id, currency: "AED", amount: 5, rate: 5 },
        { sellerId: f.seller.id, orderId: o.id, currency: "AED", amount: -2, rate: 5 },
        { sellerId: f.seller.id, orderId: o.id, currency: "SAR", amount: 9, rate: 9 },
      ],
    });
    const page = await CommissionPage();
    expect(stat(page, "Net commission, lifetime")).toBe("AED 3.00 · SAR 9.00");
    expect(render(page)).toContain("AED 100.00");
    expect(render(page)).toContain("Refund reversal");
  });
});
