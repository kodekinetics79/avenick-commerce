import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { getAdminQuotes } from "../services/admin-quotes";
import { getAdminRFQs } from "../services/workflow";
import { setCompanyStatus } from "../services/admin";
import { getAuditLogs } from "../services/audit";
const run = integrationSuite();
const stamp = `admin-oversight-${Date.now()}`;
let categoryId = "";
const productIds: string[] = [];
let acceptedLine: { id: string; productId: string; sku: string } | undefined;
let buyerId = "", adminId = "", companyId = "", rfqId = "", legacyId = "", ownerIds: string[] = [], sellerIds: string[] = [], quoteIds: string[] = [], poId = "";
run("admin cross-portal quote and audit consumption", () => {
  beforeAll(async () => {
    const users = await Promise.all(["buyer", "admin", "ownerA", "ownerB"].map((name) => db.user.create({ data: { email: `${name}-${stamp}@example.test`, firstName: name, lastName: stamp, role: name === "admin" ? "ADMIN" : name.startsWith("owner") ? "SELLER_OWNER" : "CONSUMER", status: "ACTIVE" } })));
    [buyerId, adminId, ...ownerIds] = users.map((u) => u.id);
    companyId = (await db.company.create({ data: { nameEn: stamp, industry: "OTHER", size: "SMALL", country: "AE", city: "Dubai", status: "ACTIVE" } })).id;
    const sellers = await Promise.all(ownerIds.map((userId, n) => db.sellerProfile.create({ data: { userId, businessNameEn: `${stamp}-supplier-${n}`, crNumber: `${stamp}-${n}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })));
    sellerIds = sellers.map((s) => s.id);
    const rfq = await db.rFQRequest.create({ data: { rfqNumber: `${stamp}-invited`, buyerId, companyId, status: "QUOTED", quoteVersion: 0, invitations: { create: sellerIds.map((sellerId) => ({ sellerId, invitedById: buyerId })) } }, include: { invitations: true } });
    rfqId = rfq.id;
    categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
    const rfqItem = await db.rFQItem.create({ data: { rfqId, nameEn: "Pump", quantity: 1 } });
    for (const [n, invitation] of rfq.invitations.entries()) {
      const q = await db.rFQQuote.create({ data: { invitationId: invitation.id, rfqId, sellerId: invitation.sellerId, revision: 1, status: "DRAFT", currency: "AED", subtotal: 100 + n, vatAmount: 5, total: 105 + n, validUntil: new Date(Date.now() + 86400000), leadTimeDays: 2, paymentTermsDays: 30, commercialFingerprint: "f".repeat(64), submissionKey: `${stamp}-${n}`, requestFingerprint: "a".repeat(64), submittedById: sellers.find((s) => s.id === invitation.sellerId)!.userId } });
      const product = await db.product.create({ data: { sellerId: invitation.sellerId, categoryId, sku: `${stamp}-${n}`, slug: `${stamp}-${n}`, nameEn: "Pump", nameAr: "Pump", status: "ACTIVE" } });
      productIds.push(product.id);
      const line = await db.rFQQuoteItem.create({ data: { quoteId: q.id, rfqItemId: rfqItem.id, productId: product.id, sku: product.sku, nameEn: "Pump", quantity: 1, unitPrice: 100 + n, vatRate: 5, lineSubtotal: 100 + n, lineVatAmount: 5, lineTotal: 105 + n } });
      await db.rFQQuote.update({ where: { id: q.id }, data: { status: "SUBMITTED", submittedAt: new Date() } });
      if (n === 0) {
        await db.rFQQuote.update({ where: { id: q.id }, data: { status: "ACCEPTED", acceptedById: buyerId, acceptedAt: new Date() } });
        acceptedLine = line;
      }
      quoteIds.push(q.id);
    }
    legacyId = (await db.rFQRequest.create({ data: { rfqNumber: `${stamp}-legacy`, buyerId, companyId, sellerId: sellerIds[0], status: "ACCEPTED", quoteVersion: 1, totalQuoted: 25, currency: "USD" } })).id;
    poId = (await db.purchaseOrder.create({ data: { poNumber: `${stamp}-po`, companyId, requesterId: buyerId, approverId: buyerId, status: "APPROVED", subtotal: 100, vatAmount: 5, freightAmount: 0, freightVatRate: 0, freightVatAmount: 0, total: 105, currency: "AED", sourceRfqQuoteId: quoteIds[0], items: { create: { sourceRfqQuoteItemId: acceptedLine!.id, productId: acceptedLine!.productId, sellerId: sellerIds[0], sku: acceptedLine!.sku, nameEn: "Pump", quantity: 1, unitPrice: 100, vatRate: 5, lineSubtotal: 100 } }, approvedAt: new Date() } })).id;
  });
  afterAll(async () => {
    // Immutable quote fixtures are removed only inside the disposable integration database.
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
    await tx.auditLog.deleteMany({ where: { actorId: adminId } });
    await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: poId } });
    await tx.purchaseOrder.deleteMany({ where: { id: poId } });
    await tx.rFQQuoteItem.deleteMany({ where: { quoteId: { in: quoteIds } } });
    await tx.rFQQuote.deleteMany({ where: { rfqId: { in: [rfqId, legacyId] } } });
    await tx.rFQSupplierInvitation.deleteMany({ where: { rfqId: { in: [rfqId, legacyId] } } });
    await tx.rFQItem.deleteMany({ where: { rfqId } });
    await tx.rFQRequest.deleteMany({ where: { id: { in: [rfqId, legacyId] } } });
    await tx.product.deleteMany({ where: { id: { in: productIds } } });
    await tx.category.deleteMany({ where: { id: categoryId } });
    await tx.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
    await tx.company.deleteMany({ where: { id: companyId } });
    await tx.user.deleteMany({ where: { id: { in: [buyerId, adminId, ...ownerIds] } } });
    });
  });
  it("shows competing supplier revisions when the parent has no legacy total or version", async () => {
    const result = await getAdminQuotes({ page: 1, limit: 25, search: stamp });
    expect(result.total).toBe(3);
    expect(result.quotes.map((q) => q.id).sort()).toEqual([...quoteIds, legacyId].sort());
    expect(result.quotes.find((q) => q.id === quoteIds[0])).toMatchObject({ quoteVersion: 1, sourcePurchaseOrder: { id: poId } });
    // acceptedSums is a global dashboard aggregate. Other integration files can
    // commit accepted quotes concurrently, so assert this fixture's accepted
    // rows and currency independently of unrelated test timing.
    const acceptedHere = [
      ...(await db.rFQQuote.findMany({
        where: { rfqId, status: "ACCEPTED" },
        select: { currency: true, total: true },
      })),
      ...(await db.rFQRequest.findMany({
        where: { id: legacyId, status: "ACCEPTED", quoteVersion: { gt: 0 } },
        select: { currency: true, totalQuoted: true },
      })).map((row) => ({ currency: row.currency, total: row.totalQuoted })),
    ];
    expect(acceptedHere.map((row) => ({ currency: row.currency, total: Number(row.total) })).sort((a, b) => a.currency.localeCompare(b.currency))).toEqual([
      { currency: "AED", total: 105 },
      { currency: "USD", total: 25 },
    ]);
    expect(result.acceptedSums.some((row) => row.currency === "AED")).toBe(true);
    expect(result.acceptedSums.some((row) => row.currency === "USD")).toBe(true);
  });
  it("filters by the supplier quote status and searches the personal buyer identity", async () => {
    const result = await getAdminQuotes({ page: 1, limit: 25, status: "QUOTED", search: `buyer-${stamp}@example.test` });
    expect(result.quotes.map((q) => q.id)).toEqual([quoteIds[1]]);
    expect(result.total).toBe(1);
  });
  it("paginates the combined register without repeats or a second legacy row for a priced personal RFQ", async () => {
    await db.rFQRequest.update({ where: { id: rfqId }, data: { quoteVersion: 2, totalQuoted: 106 } });
    const ids: string[] = [];
    for (let page = 1; page <= 3; page++) ids.push(...(await getAdminQuotes({ page, limit: 1, search: stamp })).quotes.map((q) => q.id));
    expect(new Set(ids).size).toBe(3);
    expect(ids.sort()).toEqual([...quoteIds, legacyId].sort());
  });
  it("RFQ oversight distinguishes invited suppliers and their responses from an unassigned legacy request", async () => {
    const result = await getAdminRFQs({ page: 1, limit: 25, search: `${stamp}-invited` });
    expect(result.rfqs[0].invitations).toHaveLength(2);
    expect(result.rfqs[0].quotes).toHaveLength(2);
  });
  it("keeps declined responses visible in RFQ oversight", async () => {
    await db.rFQQuote.update({ where: { id: quoteIds[1] }, data: { status: "REJECTED" } });
    const result = await getAdminRFQs({ page: 1, limit: 25, search: `${stamp}-invited` });
    expect(result.rfqs[0].quotes).toHaveLength(2);
    expect(result.rfqs[0].quotes.some((quote) => quote.status === "REJECTED")).toBe(true);
  });
  it("keeps a historical quote visible while its replacement is still a private draft", async () => {
    const invitation = await db.rFQSupplierInvitation.create({ data: { rfqId: legacyId, sellerId: sellerIds[0], invitedById: buyerId } });
    await db.rFQQuote.create({ data: { invitationId: invitation.id, rfqId: legacyId, sellerId: sellerIds[0], revision: 1, status: "DRAFT", currency: "USD", subtotal: 30, vatAmount: 0, total: 30, validUntil: new Date(Date.now() + 86400000), leadTimeDays: 2, paymentTermsDays: 30, commercialFingerprint: "b".repeat(64), submissionKey: `${stamp}-draft`, requestFingerprint: "c".repeat(64), submittedById: ownerIds[0] } });
    const result = await getAdminQuotes({ page: 1, limit: 25, search: `${stamp}-legacy` });
    expect(result.quotes.map((q) => q.id)).toEqual([legacyId]);
    expect(result.total).toBe(1);
  });
  it("consumes the company suspension and PO reapproval audit events in the same company scope", async () => {
    await setCompanyStatus({ companyId, actorId: adminId, status: "SUSPENDED", reason: "Review" });
    const result = await getAuditLogs({ page: 1, limit: 50, companyId });
    expect(result.logs.map((log) => log.entityId).sort()).toEqual([companyId, poId].sort());
    expect((await getAuditLogs({ page: 1, limit: 50, companyId, entityId: poId })).logs).toHaveLength(1);
    expect((await getAuditLogs({ page: 1, limit: 50, companyId: "other-company" })).logs).toHaveLength(0);
    expect(await db.purchaseOrder.findUnique({ where: { id: poId } })).toMatchObject({ status: "PENDING_APPROVAL", approvedAt: null });
  });
});
