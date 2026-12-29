import { afterEach, expect, it } from "vitest";
import { db } from "../index";
import { getSellerDashboard } from "../services/products";
import { getSellerFinancialPosition, setPayoutStatus } from "../services/finance";
import { generateSellerPayouts } from "../services/settlements";
import { loadSellerListingTraffic } from "../services/seller-traffic";
import { loadSellerPerformanceSignals, scoreFromSignals } from "../services/seller-settings";
import { integrationSuite } from "../testing/integration-db";
import { sellerTask7Fixture } from "./helpers/seller-task7-fixture";

const run = integrationSuite();
const fixtures: Awaited<ReturnType<typeof sellerTask7Fixture>>[] = [];
async function fixture() {
  const f = await sellerTask7Fixture();
  fixtures.push(f);
  return f;
}
afterEach(async () => {
  for (const f of fixtures.splice(0).reverse()) await f.cleanup();
});
const moneyRows = (rows: Array<{ currency: string; amount: unknown }> | undefined) =>
  rows?.map((r) => [r.currency, Number(r.amount)]);

run("Task 7 real PostgreSQL aggregate truth", () => {
  it("counts only unresolved issues on this seller's unarchived products (Task 3 handoff)", async () => {
    const a = await fixture(),
      b = await fixture();
    const live = await a.product(),
      archived = await a.product({ archived: true }),
      foreign = await b.product();
    await db.productIssue.createMany({
      data: [
        { productId: live.id, issueType: "NO_STOCK", message: "open" },
        {
          productId: live.id,
          issueType: "MISSING_IMAGES",
          message: "resolved",
          resolvedAt: new Date(),
        },
        { productId: archived.id, issueType: "NO_STOCK", message: "archived" },
        { productId: foreign.id, issueType: "NO_STOCK", message: "foreign" },
      ],
    });
    expect((await getSellerDashboard(a.seller.id)).issueCount).toBe(1);
  });

  it("excludes archived and foreign low-stock rows (Task 3 handoff)", async () => {
    const a = await fixture(),
      b = await fixture();
    await a.product({ archived: true, qty: 0 });
    await b.product({ qty: 0 });
    expect((await getSellerDashboard(a.seller.id)).lowStockItems).toBe(0);
  });

  it("compares available stock to the reorder point, including equality (Task 3 handoff)", async () => {
    const a = await fixture();
    await a.product({ qty: 20, reserved: 16, reorder: 5 });
    await a.product({ qty: 20, reserved: 15, reorder: 5 });
    await a.product({ qty: 20, reserved: 14, reorder: 5 });
    expect((await getSellerDashboard(a.seller.id)).lowStockItems).toBe(2);
  });

  it("separates dashboard money by currency and includes processing and failed payouts", async () => {
    const a = await fixture(),
      b = await fixture();
    const p = await a.product(),
      q = await b.product();
    await a.order(p.id, { total: 105 });
    await a.order(p.id, { currency: "SAR", total: 210 });
    await a.order(p.id, { total: 900, lineStatus: "CANCELLED" });
    await a.order(p.id, { total: 800, status: "CANCELLED" });
    await a.order(p.id, { total: 700, paymentStatus: "UNPAID" });
    await b.order(q.id, { total: 9999 });
    await a.payout("AED", 10);
    await a.payout("AED", 20, "PROCESSING");
    await a.payout("SAR", 40);
    await a.payout("SAR", 50, "FAILED");
    await a.payout("SAR", 60, "PAID");
    await b.payout("AED", 9999);
    const dash = await getSellerDashboard(a.seller.id);
    expect(dash.monthRevenue).toBeNull();
    expect(dash.pendingPayoutAmount).toBeNull();
    expect(moneyRows(dash.monthRevenueByCurrency)).toEqual([
      ["AED", 105],
      ["SAR", 210],
    ]);
    expect(moneyRows(dash.pendingPayoutByCurrency)).toEqual([
      ["AED", 30],
      // FAILED can be retried (FAILED -> PROCESSING), so it is still owed; PAID is not.
      ["SAR", 90],
    ]);
  });

  it("does not manufacture a cross-currency seller settlement position", async () => {
    const a = await fixture(),
      b = await fixture();
    await a.payout("AED", 10);
    await a.payout("SAR", 20, "PROCESSING");
    await b.payout("AED", 9999);
    const position = await getSellerFinancialPosition(a.seller.id);
    expect(position.netSettlementPosition).toBeNull();
    expect(
      position.byCurrency.map((r) => [
        r.currency,
        Number(r.payableAmount),
        Number(r.netSettlementPosition),
      ]),
    ).toEqual([
      ["AED", 10, 10],
      ["SAR", 20, 20],
    ]);
  });

  it("preserves single-currency compatibility and reports empty history explicitly", async () => {
    const a = await fixture();
    expect((await getSellerDashboard(a.seller.id)).monthRevenue).toEqual(0);
    expect((await getSellerFinancialPosition(a.seller.id)).netSettlementPosition).toBe(0);
    expect(scoreFromSignals(await loadSellerPerformanceSignals(a.seller.id))).toBeNull();
  });

  it("excludes unpaid orders from traffic sales while keeping all currencies in units", async () => {
    const a = await fixture();
    const p = await a.product();
    await a.order(p.id, { quantity: 2, total: 200 });
    await a.order(p.id, { quantity: 3, total: 300, currency: "SAR" });
    await a.order(p.id, { quantity: 9, total: 900, paymentStatus: "UNPAID" });
    await a.order(p.id, { quantity: 8, total: 800, paymentStatus: "FAILED" });
    const report = await loadSellerListingTraffic(a.seller.id);
    expect(report.totals.unitsOrdered).toBe(5);
    expect(report.totals.orderedProductSales).toBe(200);
    expect(report.excludedCurrencies).toEqual(["SAR"]);
  });

  it("reports units per view above 100 percent without clamping", async () => {
    const a = await fixture();
    const p = await a.product();
    await a.order(p.id, { quantity: 5 });
    const bucketDate = new Date();
    bucketDate.setUTCHours(0, 0, 0, 0);
    await db.productViewSignal.create({ data: { productId: p.id, bucketDate, views: 2 } });
    const report = await loadSellerListingTraffic(a.seller.id);
    expect(report.rows[0]?.conversion).toBe(2.5);
    expect(report.totals.conversion).toBe(2.5);
  });

  it("uses the same UTC calendar-day boundary for views and units and excludes future rows", async () => {
    const a = await fixture();
    const p = await a.product();
    const now = new Date("2026-12-26T12:00:00Z");
    await db.productViewSignal.createMany({
      data: [
        { productId: p.id, bucketDate: new Date("2026-12-25T00:00:00Z"), views: 10 },
        { productId: p.id, bucketDate: new Date("2026-12-24T00:00:00Z"), views: 100 },
        { productId: p.id, bucketDate: new Date("2026-12-27T00:00:00Z"), views: 1000 },
      ],
    });
    await a.order(p.id, { quantity: 2, at: new Date("2026-12-25T02:00:00Z") });
    await a.order(p.id, { quantity: 5, at: new Date("2026-12-24T20:00:00Z") });
    await a.order(p.id, { quantity: 9, at: new Date("2026-12-27T02:00:00Z") });
    expect(
      (await loadSellerListingTraffic(a.seller.id, { now, windowDays: 2 })).totals,
    ).toMatchObject({ views: 10, unitsOrdered: 2, conversion: 0.2 });
  });

  it("does not treat a parent delivered status as proof this seller shipped its line", async () => {
    const a = await fixture();
    const p = await a.product();
    await a.order(p.id, { status: "DELIVERED", lineStatus: "PROCESSING" });
    await a.order(p.id, { status: "PROCESSING", lineStatus: "DELIVERED" });
    expect((await loadSellerPerformanceSignals(a.seller.id)).fulfilment).toEqual({
      good: 1,
      total: 2,
    });
  });

  it("retains reviewed approval during renewal and does not credit unreviewed approval", async () => {
    const a = await fixture();
    await db.sellerDocument.createMany({
      data: [
        {
          sellerId: a.seller.id,
          type: "TRADE_LICENSE",
          fileName: "old.pdf",
          fileUrl: "old.pdf",
          status: "APPROVED",
          reviewedBy: a.owner.id,
          reviewedAt: new Date("2026-01-02"),
          uploadedAt: new Date("2026-01-01"),
          // A licence with no expiry date no longer counts as approval.
          expiryDate: new Date("2099-01-01"),
        },
        {
          sellerId: a.seller.id,
          type: "TRADE_LICENSE",
          fileName: "new.pdf",
          fileUrl: "new.pdf",
          status: "PENDING_REVIEW",
          uploadedAt: new Date("2026-02-01"),
        },
        {
          sellerId: a.seller.id,
          type: "VAT_CERTIFICATE",
          fileName: "unreviewed.pdf",
          fileUrl: "unreviewed.pdf",
          status: "APPROVED",
          uploadedAt: new Date("2026-02-01"),
        },
      ],
    });
    await db.sellerDocument.deleteMany({
      where: { sellerId: a.seller.id, type: "VAT_CERTIFICATE" },
    });
    expect((await loadSellerPerformanceSignals(a.seller.id)).compliance).toEqual({
      good: 1,
      total: 1,
    });
    await db.sellerDocument.create({
      data: {
        sellerId: a.seller.id,
        type: "VAT_CERTIFICATE",
        fileName: "unreviewed.pdf",
        fileUrl: "unreviewed.pdf",
        status: "APPROVED",
      },
    });
    await db.sellerDocument.deleteMany({ where: { sellerId: a.seller.id, type: "TRADE_LICENSE" } });
    expect((await loadSellerPerformanceSignals(a.seller.id)).compliance).toEqual({
      good: 0,
      total: 1,
    });

    const approvedWithoutReviewTime = await db.sellerDocument.findFirstOrThrow({
      where: { sellerId: a.seller.id, type: "VAT_CERTIFICATE", status: "APPROVED" },
      select: { id: true },
    });
    await db.sellerDocument.update({
      where: { id: approvedWithoutReviewTime.id },
      data: { reviewedBy: a.owner.id, reviewedAt: null },
    });
    expect((await loadSellerPerformanceSignals(a.seller.id)).compliance).toEqual({
      good: 0,
      total: 1,
    });
  });

  it("counts distinct recently submitted RFQs from seller quote revisions, not legacy assignment or request age", async () => {
    const a = await fixture();
    await a.product();
    const now = new Date();
    for (let i = 0; i < 3; i++) {
      const rfq = await db.rFQRequest.create({
        data: {
          rfqNumber: `${a.seller.id}-${i}`,
          buyerId: a.owner.id,
          status: "QUOTED",
          createdAt: new Date("2020-01-01"),
        },
      });
      const invitation = await db.rFQSupplierInvitation.create({
        data: { rfqId: rfq.id, sellerId: a.seller.id, invitedById: a.owner.id, status: "QUOTED" },
      });
      const quoteIds: string[] = [];
      for (let revision = 1; revision <= 2; revision++) {
        const quote = await db.rFQQuote.create({
          data: {
            rfqId: rfq.id,
            sellerId: a.seller.id,
            invitationId: invitation.id,
            revision,
            status: revision === 1 ? "SUBMITTED" : "DRAFT",
            currency: "AED",
            subtotal: 100,
            vatAmount: 5,
            total: 105,
            validUntil: new Date(now.getTime() + 86400000),
            leadTimeDays: 1,
            paymentTermsDays: 0,
            commercialFingerprint: "c".repeat(64),
            requestFingerprint: "d".repeat(64),
            submissionKey: `${rfq.id}-${revision}`,
            submittedById: a.owner.id,
            submittedAt: revision === 1 ? now : null,
          },
        });
        quoteIds.push(quote.id);
      }
      await db.rFQQuote.update({
        where: { id: quoteIds[0] },
        data: { status: "SUPERSEDED", supersededById: quoteIds[1] },
      });
      await db.rFQQuote.update({
        where: { id: quoteIds[1] },
        data: { status: "SUBMITTED", submittedAt: now },
      });
    }
    const signals = await loadSellerPerformanceSignals(a.seller.id);
    expect(signals.rfqsInWindow).toBe(3);
    expect(scoreFromSignals(signals)?.score).toBe(100);
  });
  it("generates each seller/currency once and preserves settlement states and foreign accruals", async () => {
    const b = await fixture(),
      a = await fixture();
    await db.user.update({ where: { id: a.owner.id }, data: { role: "ADMIN" } });
    const p = await a.product(),
      q = await b.product();
    const order = await a.order(p.id, { total: 105 });
    await db.orderItem.create({
      data: {
        orderId: order.id,
        sellerId: b.seller.id,
        productId: q.id,
        sku: q.sku,
        nameEn: "Foreign",
        nameAr: "Foreign",
        quantity: 1,
        unitPrice: 200,
        vatAmount: 10,
        total: 210,
      },
    });
    const sar = await a.order(p.id, { currency: "SAR", total: 230 });
    const own = await db.commission.create({
      data: { sellerId: a.seller.id, orderId: order.id, currency: "AED", amount: 5, rate: 5 },
    });
    const foreign = await db.commission.create({
      data: { sellerId: b.seller.id, orderId: order.id, currency: "AED", amount: 10, rate: 5 },
    });
    await db.commission.create({
      data: { sellerId: a.seller.id, orderId: sar.id, currency: "SAR", amount: 10, rate: 5 },
    });
    const input = {
      actorId: a.owner.id,
      sellerId: a.seller.id,
      periodFrom: new Date("2020-01-01"),
      periodTo: new Date(),
    };
    const runs = await Promise.all([generateSellerPayouts(input), generateSellerPayouts(input)]);
    const created = runs
      .flatMap((r) => r.payouts)
      .sort((x, y) => x.currency.localeCompare(y.currency));
    expect(
      created.map((p) => [p.currency, Number(p.gross), Number(p.commission), Number(p.net)]),
    ).toEqual([
      ["AED", 105, 5, 100],
      ["SAR", 230, 10, 220],
    ]);
    expect(await db.sellerPayout.count({ where: { sellerId: b.seller.id } })).toBe(0);
    const payoutId = created[0]!.payoutId;
    await expect(
      setPayoutStatus({ payoutId, actorId: b.owner.id, status: "PROCESSING" }),
    ).rejects.toThrow(/admin authority/);
    await expect(
      setPayoutStatus({ payoutId, actorId: a.owner.id, status: "PAID", reference: "premature" }),
    ).rejects.toThrow(/Cannot move/);
    await expect(
      setPayoutStatus({ payoutId, actorId: a.owner.id, status: "PROCESSING" }),
    ).rejects.toThrow(/bank details/);
    await db.sellerProfile.update({
      where: { id: a.seller.id },
      data: {
        bankDetails: {
          iban: "SA0380000000608010167519",
          bankName: "Test",
          accountName: "Test",
          updatedAt: new Date().toISOString(),
        },
      },
    });
    await setPayoutStatus({ payoutId, actorId: a.owner.id, status: "PROCESSING" });
    await setPayoutStatus({ payoutId, actorId: a.owner.id, status: "FAILED" });
    expect((await db.commission.findUniqueOrThrow({ where: { id: own.id } })).settledAt).toBeNull();
    await setPayoutStatus({ payoutId, actorId: a.owner.id, status: "PROCESSING" });
    await expect(
      setPayoutStatus({ payoutId, actorId: a.owner.id, status: "PAID" }),
    ).rejects.toThrow(/reference/);
    await setPayoutStatus({
      payoutId,
      actorId: a.owner.id,
      status: "PAID",
      reference: `test-${payoutId}`,
    });
    expect(
      (await db.commission.findUniqueOrThrow({ where: { id: own.id } })).settledAt,
    ).not.toBeNull();
    expect(
      (await db.commission.findUniqueOrThrow({ where: { id: foreign.id } })).settledAt,
    ).toBeNull();
    // Remove the foreign seller's accrual on the shared order before fixture cleanup.
    await db.commission.delete({ where: { id: foreign.id } });
  });

  it("holds a currency-mismatched accrual without creating a payout", async () => {
    const a = await fixture();
    await db.user.update({ where: { id: a.owner.id }, data: { role: "ADMIN" } });
    const p = await a.product(),
      order = await a.order(p.id);
    await db.commission.create({
      data: { sellerId: a.seller.id, orderId: order.id, currency: "SAR", amount: 5, rate: 5 },
    });
    const result = await generateSellerPayouts({
      actorId: a.owner.id,
      sellerId: a.seller.id,
      periodFrom: new Date("2020-01-01"),
      periodTo: new Date(),
    });
    expect(result.failures).toHaveLength(1);
    expect(result.payouts).toEqual([]);
    expect(await db.sellerPayout.count({ where: { sellerId: a.seller.id } })).toBe(0);
  });
});
