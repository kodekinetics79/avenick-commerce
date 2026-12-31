import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../index";
import { createInvitedRFQ } from "../services/rfq-invitations";
import { getSellerRfqQuoteWorkspace, listSellerQuoteRevisions, listSellerRfqInvitations } from "../services/seller-rfq-read";
import { integrationSuite } from "../testing/integration-db";
import { acceptPersonalSupplierQuote, createRFQ, getRFQForBuyer, getRFQsForBuyer, getRFQsForSeller, submitQuote, acceptSupplierQuote, decideRFQ, submitSupplierQuote, type SubmitSupplierQuoteInput } from "../services/rfq";

const run = integrationSuite();
const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;

let companyId = "";
let buyerAId = "";
let buyerBId = "";
let adminId = "";
let sellerAId = "";
let sellerBId = "";
let sellerCId = "";
let sellerAOwnerId = "";
let sellerBOwnerId = "";
let sellerCOwnerId = "";
let productAId = "";
let productBId = "";
let productCId = "";
let categoryId = "";
const createdUserIds: string[] = [];

run("multi-supplier RFQ commercial foundation", () => {
  beforeAll(async () => {
    const [buyerA, buyerB, admin, ownerA, ownerB, ownerC] = await Promise.all([
      db.user.create({ data: { email: `rfq-buyer-a-${stamp}@example.test`, firstName: "Buyer", lastName: "A", role: "COMPANY_BUYER", status: "ACTIVE" } }),
      db.user.create({ data: { email: `rfq-buyer-b-${stamp}@example.test`, firstName: "Buyer", lastName: "B", role: "COMPANY_BUYER", status: "ACTIVE" } }),
      db.user.create({ data: { email: `rfq-admin-${stamp}@example.test`, firstName: "Company", lastName: "Admin", role: "COMPANY_ADMIN", status: "ACTIVE" } }),
      db.user.create({ data: { email: `rfq-owner-a-${stamp}@example.test`, firstName: "Seller", lastName: "A", role: "SELLER_OWNER", status: "ACTIVE" } }),
      db.user.create({ data: { email: `rfq-owner-b-${stamp}@example.test`, firstName: "Seller", lastName: "B", role: "SELLER_OWNER", status: "ACTIVE" } }),
      db.user.create({ data: { email: `rfq-owner-c-${stamp}@example.test`, firstName: "Seller", lastName: "C", role: "SELLER_OWNER", status: "ACTIVE" } }),
    ]);
    buyerAId = buyerA.id;
    buyerBId = buyerB.id;
    adminId = admin.id;
    sellerAOwnerId = ownerA.id;
    sellerBOwnerId = ownerB.id;
    sellerCOwnerId = ownerC.id;
    createdUserIds.push(buyerA.id, buyerB.id, admin.id, ownerA.id, ownerB.id, ownerC.id);

    const company = await db.company.create({ data: {
      nameEn: `RFQ Company ${stamp}`, industry: "OTHER", size: "SMALL", country: "AE", city: "Dubai", status: "ACTIVE",
      members: { create: [
        { userId: buyerA.id, role: "COMPANY_BUYER", isActive: true },
        { userId: buyerB.id, role: "COMPANY_BUYER", isActive: true },
        { userId: admin.id, role: "COMPANY_ADMIN", isActive: true },
      ] },
    } });
    companyId = company.id;

    const [sellerA, sellerB, sellerC, category] = await Promise.all([
      db.sellerProfile.create({ data: { userId: ownerA.id, businessNameEn: `RFQ Supplier A ${stamp}`, crNumber: `RFQA-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } }),
      db.sellerProfile.create({ data: { userId: ownerB.id, businessNameEn: `RFQ Supplier B ${stamp}`, crNumber: `RFQB-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } }),
      db.sellerProfile.create({ data: { userId: ownerC.id, businessNameEn: `RFQ Supplier C ${stamp}`, crNumber: `RFQC-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } }),
      db.category.create({ data: { nameEn: `RFQ Parts ${stamp}`, nameAr: "قطع", slug: `rfq-parts-${stamp}`, isActive: true } }),
    ]);
    sellerAId = sellerA.id;
    sellerBId = sellerB.id;
    sellerCId = sellerC.id;
    categoryId = category.id;

    const [productA, productB, productC] = await Promise.all([
      db.product.create({ data: { sellerId: sellerA.id, categoryId: category.id, sku: `RFQA-${stamp}`, slug: `rfqa-${stamp}`, nameEn: "Supplier A pump", nameAr: "مضخة أ", status: "ACTIVE", isB2BEnabled: true, isPubliclyDiscoverable: true } }),
      db.product.create({ data: { sellerId: sellerB.id, categoryId: category.id, sku: `RFQB-${stamp}`, slug: `rfqb-${stamp}`, nameEn: "Supplier B pump", nameAr: "مضخة ب", status: "ACTIVE", isB2BEnabled: true, isPubliclyDiscoverable: true } }),
      db.product.create({ data: { sellerId: sellerC.id, categoryId: category.id, sku: `RFQC-${stamp}`, slug: `rfqc-${stamp}`, nameEn: "Supplier C pump", nameAr: "مضخة ج", status: "ACTIVE", isB2BEnabled: true, isPubliclyDiscoverable: true } }),
    ]);
    productAId = productA.id;
    productBId = productB.id;
    productCId = productC.id;
  });

  afterAll(async () => {
    if (!createdUserIds.length) return;
    const sellerIds = [sellerAId, sellerBId, sellerCId].filter(Boolean);
    const productIds = [productAId, productBId, productCId].filter(Boolean);
    await db.$transaction(async (tx) => {
      // These are immutable commercial records by design. The integration gate
      // limits this suite to an explicitly disposable database; a transaction-
      // local replica role lets cleanup remove only this suite's stamped rows
      // without weakening or globally disabling production triggers.
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      await tx.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
      await tx.auditLog.deleteMany({ where: {
        OR: [{ actorId: { in: createdUserIds } }, ...(companyId ? [{ companyId }] : [])],
      } });
      if (companyId) {
        await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrder: { companyId } } });
        await tx.purchaseOrder.deleteMany({ where: { companyId } });
        await tx.rFQQuoteItem.deleteMany({ where: { quote: { rfq: { buyerId: { in: [buyerAId, buyerBId] } } } } });
        await tx.rFQQuote.deleteMany({ where: { rfq: { buyerId: { in: [buyerAId, buyerBId] } } } });
        await tx.rFQSupplierInvitation.deleteMany({ where: { rfq: { buyerId: { in: [buyerAId, buyerBId] } } } });
        await tx.rFQItem.deleteMany({ where: { rfq: { buyerId: { in: [buyerAId, buyerBId] } } } });
        await tx.rFQRequest.deleteMany({ where: { buyerId: { in: [buyerAId, buyerBId] } } });
      }
      if (productIds.length) await tx.product.deleteMany({ where: { id: { in: productIds } } });
      if (categoryId) await tx.category.deleteMany({ where: { id: categoryId } });
      if (sellerIds.length) await tx.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
      if (companyId) {
        await tx.companyMember.deleteMany({ where: { companyId } });
        await tx.company.deleteMany({ where: { id: companyId } });
      }
      await tx.user.deleteMany({ where: { id: { in: createdUserIds } } });
    });
  });

  async function createRfq(label: string, buyerId = buyerAId) {
    return db.rFQRequest.create({
      data: {
        rfqNumber: `RFQ-W1-${label}-${stamp}`,
        buyerId,
        companyId,
        status: "SUBMITTED",
        currency: "AED",
        responseDueAt: new Date(Date.now() + 3_600_000),
        awardByAt: new Date(Date.now() + 7_200_000),
        expiresAt: new Date(Date.now() + 10_800_000),
        items: { create: [
          { nameEn: "Industrial pump", quantity: 2 },
          { nameEn: "Seal kit", quantity: 3 },
        ] },
        invitations: { create: [
          { sellerId: sellerAId, invitedById: buyerId },
          { sellerId: sellerBId, invitedById: buyerId },
        ] },
      },
      include: { items: { orderBy: { nameEn: "asc" } } },
    });
  }

  function quoteInput(
    rfq: Awaited<ReturnType<typeof createRfq>>,
    seller: "A" | "B" | "C",
    key: string,
    price = 10,
  ): SubmitSupplierQuoteInput {
    const config = seller === "A"
      ? { sellerId: sellerAId, actorId: sellerAOwnerId, productId: productAId }
      : seller === "B"
        ? { sellerId: sellerBId, actorId: sellerBOwnerId, productId: productBId }
        : { sellerId: sellerCId, actorId: sellerCOwnerId, productId: productCId };
    return {
      rfqId: rfq.id,
      ...config,
      submissionKey: `${key}-${stamp}`,
      items: rfq.items.map((item, index) => ({
        rfqItemId: item.id,
        productId: config.productId,
        unitPrice: price + index,
        vatRate: 5,
      })),
      freightAmount: 25,
      freightVatRate: 5,
      validUntil: new Date(Date.now() + 86_400_000),
      leadTimeDays: 7,
      paymentTermsDays: 30,
    };
  }

  function personalInput() {
    return {
      buyerId: buyerAId,
      inviteSellerIds: [sellerAId, sellerBId],
      responseDueAt: new Date(Date.now() + 3_600_000),
      awardByAt: new Date(Date.now() + 7_200_000),
      items: [{ nameEn: "Personal pump", quantity: 2 }],
    };
  }

  it("deduplicates personal invitation retries and their notification/audit side effects", async () => {
    const input = { ...personalInput(), creationKey: `personal-retry-${stamp}` };
    const [first, retry] = await Promise.all([createRFQ(input), createRFQ(input)]);
    expect(retry.id).toBe(first.id);
    expect(first).toMatchObject({ companyId: null, isPersonal: true, creationKey: null, buyerCreationKey: input.creationKey });
    expect(await db.rFQSupplierInvitation.count({ where: { rfqId: first.id } })).toBe(2);
    expect(await db.notification.count({ where: { data: { path: ["rfqId"], equals: first.id } } })).toBe(2);
    expect(await db.auditLog.count({ where: { entityId: first.id, action: "CREATE" } })).toBe(1);
  });

  it("personal invitations persist buyer provenance and stay outside company and legacy inboxes", async () => {
    const rfq = await createRFQ(personalInput());
    expect(rfq.companyId).toBeNull();
    expect(rfq.expiresAt).toEqual(rfq.awardByAt);
    const invitations = await db.rFQSupplierInvitation.findMany({ where: { rfqId: rfq.id } });
    expect(invitations).toHaveLength(2);
    for (const invitation of invitations) expect(invitation).toMatchObject({ invitedById: buyerAId, isBuyerInitiated: true });
    expect((await getRFQsForBuyer({ buyerId: buyerAId })).some((row) => row.id === rfq.id)).toBe(true);
    for (const buyerId of [buyerAId, buyerBId, adminId]) {
      expect((await getRFQsForBuyer({ buyerId, companyId })).some((row) => row.id === rfq.id)).toBe(false);
      expect(await getRFQForBuyer({ rfqId: rfq.id, buyerId, companyId })).toBeNull();
    }
    expect(await getRFQForBuyer({ rfqId: rfq.id, buyerId: buyerBId })).toBeNull();
    expect((await getRFQsForSeller(sellerCId)).some((row) => row.id === rfq.id)).toBe(false);
    expect((await listSellerRfqInvitations(sellerAId)).some((row) => row.rfq.id === rfq.id)).toBe(true);
    expect(await getSellerRfqQuoteWorkspace({ rfqId: rfq.id, sellerId: sellerCId })).toBeNull();
    await expect(submitQuote({ rfqId: rfq.id, sellerId: sellerAId, actorId: sellerAOwnerId,
      items: rfq.items.map((item) => ({ itemId: item.id, unitQuoted: 10 })) })).rejects.toThrow(/invitation/);
  });

  it("invites the requested products' public sellers when the supplier list is omitted, and stays private", async () => {
    const rfq = await createRFQ({ buyerId: buyerAId, items: [
      { nameEn: "Supplier A pump", quantity: 1, productId: productAId },
      { nameEn: "Supplier B pump", quantity: 1, productId: productBId },
      { nameEn: "Matching gasket", quantity: 1 },
    ] });
    expect(rfq).toMatchObject({ companyId: null, isPersonal: true, status: "SUBMITTED" });
    expect(rfq.expiresAt).toEqual(rfq.awardByAt);
    const invitations = await db.rFQSupplierInvitation.findMany({ where: { rfqId: rfq.id } });
    expect(invitations.map((row) => row.sellerId).sort()).toEqual([sellerAId, sellerBId].sort());
    expect(invitations.every((row) => row.isBuyerInitiated && row.invitedById === buyerAId)).toBe(true);
    expect((await listSellerRfqInvitations(sellerAId)).some((row) => row.rfq.id === rfq.id)).toBe(true);
    expect((await listSellerRfqInvitations(sellerCId)).some((row) => row.rfq.id === rfq.id)).toBe(false);
    expect((await getRFQsForSeller(sellerAId)).some((row) => row.id === rfq.id)).toBe(false);
    await expect(submitQuote({ rfqId: rfq.id, sellerId: sellerAId, actorId: sellerAOwnerId,
      items: rfq.items.map((item) => ({ itemId: item.id, unitQuoted: 10 })) })).rejects.toThrow(/invitation/);
    await expect(db.rFQRequest.update({ where: { id: rfq.id }, data: { companyId } })).rejects.toThrow(/personal_scope/);
    await expect(db.rFQRequest.update({ where: { id: rfq.id }, data: { isPersonal: false } })).rejects.toThrow(/provenance/);
    await expect(db.rFQRequest.update({ where: { id: rfq.id }, data: { buyerId: buyerBId } })).rejects.toThrow(/provenance/);
  });

  it("refuses a request that spans more than three suppliers, writing nothing", async () => {
    const tag = `RFQD-${stamp}`;
    const owner = await db.user.create({ data: { email: `${tag}@example.test`, firstName: "Seller", lastName: "D", role: "SELLER_OWNER", status: "ACTIVE" } });
    createdUserIds.push(owner.id);
    const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: tag, crNumber: tag, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
    const product = await db.product.create({ data: { sellerId: seller.id, categoryId, sku: tag, slug: tag.toLowerCase(), nameEn: "Supplier D pump", nameAr: "مضخة د", status: "ACTIVE", isB2BEnabled: true, isPubliclyDiscoverable: true } });
    try {
      const before = await db.rFQRequest.count({ where: { buyerId: buyerAId } });
      await expect(createRFQ({ buyerId: buyerAId, items: [product.id, productCId, productBId, productAId]
        .map((productId) => ({ nameEn: "Pump", quantity: 1, productId })) })).rejects.toThrow(/more than 3 suppliers/);
      expect(await db.rFQRequest.count({ where: { buyerId: buyerAId } })).toBe(before);
    } finally {
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
        await tx.rFQSupplierInvitation.deleteMany({ where: { sellerId: seller.id } });
        await tx.rFQItem.deleteMany({ where: { productId: product.id } });
        await tx.product.delete({ where: { id: product.id } });
        await tx.sellerProfile.delete({ where: { id: seller.id } });
      });
    }
  });

  it("refuses an omitted supplier list that identifies no supplier, and replays one that did", async () => {
    const before = await db.rFQRequest.count({ where: { buyerId: buyerAId } });
    await expect(createRFQ({ buyerId: buyerAId, requireSupplier: true, items: [{ nameEn: "Private request", quantity: 1 }] }))
      .rejects.toThrow(/No supplier can receive/);
    expect(await db.rFQRequest.count({ where: { buyerId: buyerAId } })).toBe(before);

    const input = { buyerId: buyerAId, creationKey: `omitted-${stamp}`, items: [{ nameEn: "Supplier C pump", quantity: 1, productId: productCId }] };
    const first = await createRFQ(input);
    expect((await createRFQ(input)).id).toBe(first.id);
    expect(await db.rFQSupplierInvitation.count({ where: { rfqId: first.id } })).toBe(1);
  });

  it("personal creation rejects oversized, duplicate, inactive sellers, company scope, invalid keys and invalid deadlines", async () => {
    const input = personalInput();
    for (const override of [
      { inviteSellerIds: [sellerAId, sellerBId, sellerCId, "fourth"] },
      { inviteSellerIds: [sellerAId, sellerAId] },
      { inviteSellerIds: ["missing"] },
      { companyId }, { creationKey: "" }, { creationKey: "x".repeat(201) },
      { responseDueAt: new Date(0) }, { awardByAt: input.responseDueAt },
      { requiredBy: input.awardByAt },
    ]) await expect(createRFQ({ ...input, ...override })).rejects.toThrow();
    await db.sellerProfile.update({ where: { id: sellerBId }, data: { deletedAt: new Date() } });
    try { await expect(createRFQ(input)).rejects.toThrow(/active/); }
    finally { await db.sellerProfile.update({ where: { id: sellerBId }, data: { deletedAt: null } }); }
  });

  it("migration defaults old invitations to false and refuses forged or rewritten personal provenance", async () => {
    const companyRfq = await createRfq("PROVENANCE");
    const old = await db.rFQSupplierInvitation.findFirstOrThrow({ where: { rfqId: companyRfq.id } });
    expect(old.isBuyerInitiated).toBe(false);
    await expect(db.rFQSupplierInvitation.update({ where: { id: old.id }, data: { isBuyerInitiated: true } })).rejects.toThrow(/provenance/);
    const personal = await createRFQ({ ...personalInput(), inviteSellerIds: [sellerAId, sellerBId, sellerCId] });
    const invitation = await db.rFQSupplierInvitation.findFirstOrThrow({ where: { rfqId: personal.id } });
    await expect(db.rFQSupplierInvitation.update({ where: { id: invitation.id }, data: { invitedById: buyerBId } })).rejects.toThrow(/provenance/);
    await expect(db.rFQSupplierInvitation.create({ data: { rfqId: companyRfq.id, sellerId: sellerCId, invitedById: buyerAId, isBuyerInitiated: true } })).rejects.toThrow(/personal RFQ buyer/);
    // Rows written before suppliers were mandatory: personal, with no invitation.
    const legacy = await db.rFQRequest.create({ data: {
      rfqNumber: `RFQ-W1-LEGACY-PERSONAL-${stamp}`, buyerId: buyerAId, isPersonal: true, status: "SUBMITTED", currency: "AED",
      responseDueAt: new Date(Date.now() + 3_600_000), awardByAt: new Date(Date.now() + 7_200_000), expiresAt: new Date(Date.now() + 7_200_000),
      items: { create: [{ nameEn: "Old personal request", quantity: 1 }] },
    }, include: { items: true } });
    await db.rFQSupplierInvitation.create({ data: { rfqId: legacy.id, sellerId: sellerAId, invitedById: buyerAId } });
    await expect(submitSupplierQuote(quoteInput(legacy, "A", "unmarked-personal"))).rejects.toThrow(/buyer-initiated/);
  });

  it("personal invitation responses reach the buyer and award an immutable snapshot without a PO", async () => {
    const rfq = await createRFQ(personalInput());
    await expect(submitSupplierQuote(quoteInput(rfq, "C", "personal-uninvited"))).rejects.toThrow(/invitation/);
    const original = await submitSupplierQuote(quoteInput(rfq, "A", "personal-original"));
    const revised = await submitSupplierQuote(quoteInput(rfq, "A", "personal-revised", 12));
    const other = await submitSupplierQuote(quoteInput(rfq, "B", "personal-other", 14));
    const detail = await getRFQForBuyer({ rfqId: rfq.id, buyerId: buyerAId });
    expect(detail).toMatchObject({ status: "QUOTED", quoteVersion: 3 });
    expect(detail!.supplierQuotes.map((quote) => quote.id).sort()).toEqual([revised.id, other.id].sort());
    expect(Number(detail!.totalQuoted)).toBe(Number(other.total));
    await expect(decideRFQ({ rfqId: rfq.id, buyerId: buyerAId, decision: "ACCEPTED", expectedQuoteVersion: 3 })).rejects.toThrow(/more than one supplier/);
    const accept = (quote = revised, buyerId = buyerAId) => acceptPersonalSupplierQuote({
      rfqId: rfq.id, quoteId: quote.id, buyerId, expectedFingerprint: quote.commercialFingerprint,
    });
    await expect(accept(revised, buyerBId)).rejects.toThrow(/not found/);
    await expect(accept(original)).rejects.toThrow(/submitted/);
    await expect(acceptPersonalSupplierQuote({ rfqId: rfq.id, quoteId: revised.id, buyerId: buyerAId, expectedFingerprint: "0".repeat(64) })).rejects.toThrow(/fingerprint|different/);
    await db.product.update({ where: { id: productAId }, data: { nameEn: "Changed catalogue description" } });
    const accepted = await accept();
    expect(accepted.status).toBe("ACCEPTED");
    expect(accepted.items).toEqual(revised.items);
    expect(accepted.total).toEqual(revised.total);
    expect((await accept()).id).toBe(revised.id);
    await expect(accept(other)).rejects.toThrow(/already/);
    expect(await db.purchaseOrder.count({ where: { sourceRfqQuoteId: { in: [original.id, revised.id, other.id] } } })).toBe(0);
    expect(await getRFQForBuyer({ rfqId: rfq.id, buyerId: buyerAId })).toMatchObject({ status: "ACCEPTED", acceptedQuoteId: revised.id, totalQuoted: revised.total });
    await expect(db.rFQQuoteItem.update({ where: { id: revised.items[0]!.id }, data: { unitPrice: 1 } })).rejects.toThrow(/immutable/);
    await expect(acceptSupplierQuote({ rfqId: rfq.id, quoteId: revised.id, actorId: buyerAId, companyId, expectedFingerprint: revised.commercialFingerprint })).rejects.toThrow(/not found/);
  });

  it("personal awards cannot target company RFQs or expired quotes and serialize competing winners", async () => {
    const companyRfq = await createRfq("PERSONAL-CANNOT-AWARD-COMPANY");
    const companyQuote = await submitSupplierQuote(quoteInput(companyRfq, "A", "company-award-personal"));
    await expect(acceptPersonalSupplierQuote({ rfqId: companyRfq.id, quoteId: companyQuote.id, buyerId: buyerAId, expectedFingerprint: companyQuote.commercialFingerprint })).rejects.toThrow(/not found/);
    const rfq = await createRFQ(personalInput());
    const quotes = await Promise.all([submitSupplierQuote(quoteInput(rfq, "A", "personal-race-a")), submitSupplierQuote(quoteInput(rfq, "B", "personal-race-b"))]);
    const results = await Promise.allSettled(quotes.map((quote) => acceptPersonalSupplierQuote({ rfqId: rfq.id, quoteId: quote.id, buyerId: buyerAId, expectedFingerprint: quote.commercialFingerprint })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await db.purchaseOrder.count({ where: { sourceRfqQuoteId: { in: quotes.map((quote) => quote.id) } } })).toBe(0);
    const expired = await createRFQ(personalInput());
    const quote = await submitSupplierQuote(quoteInput(expired, "A", "personal-expired"));
    await db.rFQRequest.update({ where: { id: expired.id }, data: { responseDueAt: new Date(0), awardByAt: new Date(1) } });
    await expect(acceptPersonalSupplierQuote({ rfqId: expired.id, quoteId: quote.id, buyerId: buyerAId, expectedFingerprint: quote.commercialFingerprint })).rejects.toThrow(/deadline/);
  });

  it("keeps invited workspaces and revision history seller-scoped", async () => {
    const rfq = await createRfq("READ-SCOPE");
    expect(await getSellerRfqQuoteWorkspace({ rfqId: rfq.id, sellerId: sellerCId })).toBeNull();
    const workspace = await getSellerRfqQuoteWorkspace({ rfqId: rfq.id, sellerId: sellerAId });
    expect(workspace!.products.map((product) => product.id)).toEqual([productAId]);
    expect(workspace!.invitation.quotes).toHaveLength(0);
    expect((await listSellerRfqInvitations(sellerCId)).some((row) => row.rfq.id === rfq.id)).toBe(false);
    const a = await submitSupplierQuote(quoteInput(rfq, "A", "read-a"));
    const b = await submitSupplierQuote(quoteInput(rfq, "B", "read-b"));
    const history = await listSellerQuoteRevisions(sellerAId);
    expect(history.some((row) => row.id === a.id)).toBe(true);
    expect(history.some((row) => row.id === b.id)).toBe(false);
    const own = await getSellerRfqQuoteWorkspace({ rfqId: rfq.id, sellerId: sellerAId });
    expect(own!.invitation.quotes.map((quote) => quote.id)).toEqual([a.id]);
  });

  it("rejects foreign products, missing or foreign variants, and inactive inventory mappings", async () => {
    const rfq = await createRfq("PRODUCT-SCOPE");
    const input = quoteInput(rfq, "A", "products");
    const foreign = { ...input, items: input.items.map((line) => ({ ...line, productId: productBId })) };
    await expect(submitSupplierQuote(foreign)).rejects.toThrow(/owned/);
    const variant = await db.productVariant.create({ data: { productId: productAId, sku: `VAR-${stamp}`, nameEn: "Variant", attributes: {} } });
    try {
      await expect(submitSupplierQuote(input)).rejects.toThrow(/variant/i);
      await expect(submitSupplierQuote({ ...input, items: input.items.map((line) => ({ ...line, variantId: productBId })) })).rejects.toThrow(/variant/i);
      await db.productVariant.update({ where: { id: variant.id }, data: { isActive: false } });
      await expect(submitSupplierQuote({ ...input, items: input.items.map((line) => ({ ...line, variantId: variant.id })) })).rejects.toThrow(/variant/i);
      await db.product.update({ where: { id: productAId }, data: { isB2BEnabled: false } });
      await expect(submitSupplierQuote(input)).rejects.toThrow(/active B2B/);
      expect(await db.rFQQuote.count({ where: { rfqId: rfq.id } })).toBe(0);
    } finally {
      await db.product.update({ where: { id: productAId }, data: { isB2BEnabled: true } });
      await db.productVariant.delete({ where: { id: variant.id } });
    }
  });

  it("rejects elapsed response deadlines and revoked seller actors without writes", async () => {
    const rfq = await createRfq("DEADLINE");
    const input = quoteInput(rfq, "A", "deadline");
    await db.rFQRequest.update({ where: { id: rfq.id }, data: { responseDueAt: new Date(0) } });
    await expect(submitSupplierQuote(input)).rejects.toThrow(/deadline/);
    await db.rFQRequest.update({ where: { id: rfq.id }, data: { responseDueAt: new Date(Date.now() + 60_000) } });
    await expect(submitSupplierQuote({ ...input, validUntil: new Date(0) })).rejects.toThrow(/future/);
    await db.user.update({ where: { id: sellerAOwnerId }, data: { status: "SUSPENDED" } });
    try { await expect(submitSupplierQuote(input)).rejects.toThrow(/authority/); }
    finally { await db.user.update({ where: { id: sellerAOwnerId }, data: { status: "ACTIVE" } }); }
    expect(await db.rFQQuote.count({ where: { rfqId: rfq.id } })).toBe(0);
  });

  it("serializes concurrent revisions and deduplicates concurrent identical retries", async () => {
    const rfq = await createRfq("REVISION-RACE");
    const input = quoteInput(rfq, "A", "same-retry");
    const retries = await Promise.all([submitSupplierQuote(input), submitSupplierQuote(input)]);
    expect(retries[0]!.id).toBe(retries[1]!.id);
    const revisions = await Promise.all([
      submitSupplierQuote(quoteInput(rfq, "A", "concurrent-2", 12)),
      submitSupplierQuote(quoteInput(rfq, "A", "concurrent-3", 14)),
    ]);
    expect(revisions.map((quote) => quote.revision).sort()).toEqual([2, 3]);
    const rows = await db.rFQQuote.findMany({ where: { rfqId: rfq.id }, orderBy: { revision: "asc" } });
    expect(rows.map((quote) => quote.status)).toEqual(["SUPERSEDED", "SUPERSEDED", "SUBMITTED"]);
    await expect(acceptSupplierQuote({ rfqId: rfq.id, quoteId: retries[0]!.id, actorId: buyerAId, companyId, expectedFingerprint: retries[0]!.commercialFingerprint })).rejects.toThrow(/submitted/);
    expect(await db.auditLog.count({ where: { entityId: { in: rows.map((quote) => quote.id) } } })).toBe(3);
  });

  it("creates private invitations idempotently with recorded currency and rejects changed retry intent", async () => {
    const input = { buyerId: buyerAId, companyId, currency: "SAR" as const, creationKey: `invite-${stamp}`, responseDueAt: new Date(Date.now() + 60_000), awardByAt: new Date(Date.now() + 120_000), sellerIds: [sellerAId, sellerBId], items: [{ nameEn: "Pump", quantity: 2 }] };
    const [a, b] = await Promise.all([createInvitedRFQ(input), createInvitedRFQ(input)]);
    expect(a.id).toBe(b.id);
    expect(a.invitations).toHaveLength(2);
    await expect(createInvitedRFQ({ ...input, currency: "AED" })).rejects.toThrow(/different requirements/);
    const terms = quoteInput(a, "A", "sar-currency");
    const quote = await submitSupplierQuote(terms);
    expect(quote.currency).toBe("SAR");
    expect(quote.total.toFixed(2)).toBe("47.25");
    await acceptSupplierQuote({ rfqId: a.id, quoteId: quote.id, actorId: buyerAId, companyId, expectedFingerprint: quote.commercialFingerprint });
    await expect(submitSupplierQuote(quoteInput(a, "B", "after-award"))).rejects.toThrow(/invitation|open/);
    expect((await submitSupplierQuote(terms)).id).toBe(quote.id);
  });

  it("rejects a reused key when fractional freight changes the persisted commercial terms", async () => {
    const rfq = await createRfq("FREIGHT-RETRY");
    const input = { ...quoteInput(rfq, "A", "fractional-freight"), freightAmount: 1.00499 };
    const quote = await submitSupplierQuote(input);
    expect(quote.freightAmount.toFixed(2)).toBe("1.01");
    await expect(submitSupplierQuote({ ...input, freightAmount: 1.004 })).rejects.toThrow(/Idempotency-Key/i);
    expect(await db.rFQQuote.count({ where: { rfqId: rfq.id } })).toBe(1);
  });

  it("does not let a legacy decision mark an invited RFQ accepted without awarding a supplier", async () => {
    const rfq = await createRfq("LEGACY-DECISION");
    await submitSupplierQuote(quoteInput(rfq, "A", "legacy-decision"));
    await expect(decideRFQ({ rfqId: rfq.id, buyerId: buyerAId, companyId, decision: "ACCEPTED", expectedQuoteVersion: 0 })).rejects.toThrow(/supplier quote/);
    expect((await db.rFQRequest.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("QUOTED");
    expect(await db.purchaseOrder.count({ where: { sourceRfqQuote: { rfqId: rfq.id } } })).toBe(0);
  });

  it("lets only a company admin or the requesting buyer decide a quoted company request", async () => {
    const approver = await db.user.create({ data: { email: `rfq-approver-${stamp}@example.test`, firstName: "Company", lastName: "Approver", role: "COMPANY_APPROVER", status: "ACTIVE" } });
    createdUserIds.push(approver.id);
    await db.companyMember.create({ data: { companyId, userId: approver.id, role: "COMPANY_APPROVER", isActive: true } });
    const quoted = (label: string) => db.rFQRequest.create({ data: {
      rfqNumber: `RFQ-W1-DECIDE-${label}-${stamp}`, buyerId: buyerAId, companyId, status: "QUOTED", currency: "AED",
      quoteVersion: 1, totalQuoted: 100, items: { create: [{ nameEn: "Industrial pump", quantity: 1 }] },
    } });
    const decide = (rfqId: string, buyerId: string) =>
      decideRFQ({ rfqId, buyerId, companyId, decision: "ACCEPTED", expectedQuoteVersion: 1 });

    const rfq = await quoted("REQUESTER");
    await expect(decide(rfq.id, buyerBId)).rejects.toThrow(/company admin/);
    await expect(decide(rfq.id, approver.id)).rejects.toThrow(/company role required/);
    expect((await db.rFQRequest.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("QUOTED");
    expect((await decide(rfq.id, buyerAId)).status).toBe("ACCEPTED");
    expect((await decide((await quoted("ADMIN")).id, adminId)).status).toBe("ACCEPTED");
  });

  it.each(["REJECTED", "CANCELLED", "EXPIRED"] as const)("does not award a supplier quote after the request becomes %s", async (status) => {
    const rfq = await createRfq(`CLOSED-${status}`);
    const quote = await submitSupplierQuote(quoteInput(rfq, "A", `closed-${status}`));
    await db.rFQRequest.update({ where: { id: rfq.id }, data: { status } });
    await expect(acceptSupplierQuote({ rfqId: rfq.id, quoteId: quote.id, actorId: buyerAId, companyId, expectedFingerprint: quote.commercialFingerprint })).rejects.toThrow(/open|award/);
    expect((await db.rFQQuote.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("SUBMITTED");
    expect(await db.purchaseOrder.count({ where: { sourceRfqQuoteId: quote.id } })).toBe(0);
  });

  it("rejects a positive unit price that rounds to zero at stored precision", async () => {
    const rfq = await createRfq("SUB-PRECISION");
    const input = quoteInput(rfq, "A", "sub-precision");
    input.items[0]!.unitPrice = 0.00001;
    await expect(submitSupplierQuote(input)).rejects.toThrow(/positive|precision/i);
    expect(await db.rFQQuote.count({ where: { rfqId: rfq.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityType: "RFQQuote", companyId, after: { path: ["rfqId"], equals: rfq.id } } })).toBe(0);
  });

  it("accepts two invited suppliers and makes retry/revision semantics deterministic", async () => {
    const rfq = await createRfq("REVISIONS");
    const inputA = quoteInput(rfq, "A", "revision-a", 10);
    const inputB = quoteInput(rfq, "B", "revision-b", 12);
    const [quoteA, quoteB] = await Promise.all([submitSupplierQuote(inputA), submitSupplierQuote(inputB)]);
    expect(quoteA).toMatchObject({ sellerId: sellerAId, revision: 1, status: "SUBMITTED" });
    expect(quoteB).toMatchObject({ sellerId: sellerBId, revision: 1, status: "SUBMITTED" });

    const replay = await submitSupplierQuote(inputA);
    expect(replay.id).toBe(quoteA.id);
    await expect(submitSupplierQuote({ ...inputA, freightAmount: inputA.freightAmount + 1 }))
      .rejects.toThrow(/Idempotency-Key/i);
    const revision = await submitSupplierQuote(quoteInput(rfq, "A", "revision-a-2", 15));
    expect(revision).toMatchObject({ sellerId: sellerAId, revision: 2, status: "SUBMITTED" });
    await expect(db.rFQQuote.findUniqueOrThrow({ where: { id: quoteA.id } })).resolves.toMatchObject({
      status: "SUPERSEDED", supersededById: revision.id,
    });

    await expect(submitSupplierQuote(quoteInput(rfq, "C", "uninvited", 9))).rejects.toThrow(/invitation/i);
    await expect(submitSupplierQuote({ ...quoteInput(rfq, "A", "wrong-actor", 9), actorId: sellerBOwnerId }))
      .rejects.toThrow(/seller/i);
    await expect(db.rFQQuoteItem.create({ data: {
      quoteId: revision.id, rfqItemId: rfq.items[0]!.id, productId: productAId,
      sku: "FORGED", nameEn: "Forged", quantity: 1, unitPrice: 1, vatRate: 5,
      lineSubtotal: 1, lineVatAmount: 0.05, lineTotal: 1.05,
    } })).rejects.toThrow(/immutable/i);
  });

  it("allows only the RFQ buyer or a company admin to award and preserves the requester", async () => {
    const rfq = await createRfq("ACTOR-SCOPE", buyerBId);
    const quote = await submitSupplierQuote(quoteInput(rfq, "A", "actor-scope", 20));
    await expect(acceptSupplierQuote({
      rfqId: rfq.id, quoteId: quote.id, companyId, actorId: buyerAId,
      expectedFingerprint: quote.commercialFingerprint,
    })).rejects.toThrow(/admin may award another buyer/i);

    const accepted = await acceptSupplierQuote({
      rfqId: rfq.id, quoteId: quote.id, companyId, actorId: adminId,
      expectedFingerprint: quote.commercialFingerprint,
    });
    expect(accepted.purchaseOrder).toMatchObject({ status: "PENDING_APPROVAL", requesterId: buyerBId, sourceRfqQuoteId: quote.id });
  });

  it("gives concurrent awards one winner and creates one exact governed PO snapshot", async () => {
    const rfq = await createRfq("AWARD-RACE");
    const [quoteA, quoteB] = await Promise.all([
      submitSupplierQuote(quoteInput(rfq, "A", "award-a", 30)),
      submitSupplierQuote(quoteInput(rfq, "B", "award-b", 28)),
    ]);
    const outcomes = await Promise.allSettled([quoteA, quoteB].map((quote) => acceptSupplierQuote({
      rfqId: rfq.id, quoteId: quote.id, companyId, actorId: buyerAId,
      expectedFingerprint: quote.commercialFingerprint,
    })));
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);

    const finalRfq = await db.rFQRequest.findUniqueOrThrow({ where: { id: rfq.id } });
    const acceptedQuote = await db.rFQQuote.findUniqueOrThrow({
      where: { id: finalRfq.acceptedQuoteId! }, include: { items: { orderBy: { rfqItemId: "asc" } } },
    });
    const po = await db.purchaseOrder.findUniqueOrThrow({
      where: { sourceRfqQuoteId: acceptedQuote.id }, include: { items: { orderBy: { sourceRfqQuoteItemId: "asc" } } },
    });
    expect(po).toMatchObject({
      status: "PENDING_APPROVAL", requesterId: buyerAId, currency: acceptedQuote.currency,
      sourceRfqQuoteId: acceptedQuote.id,
    });
    expect(po.total.toFixed(2)).toBe(acceptedQuote.total.toFixed(2));
    expect(po.subtotal?.toFixed(2)).toBe(acceptedQuote.subtotal.toFixed(2));
    expect(po.vatAmount?.toFixed(2)).toBe(acceptedQuote.vatAmount.toFixed(2));
    expect(po.freightAmount?.toFixed(2)).toBe(acceptedQuote.freightAmount.toFixed(2));
    expect(po.freightVatRate?.toFixed(2)).toBe(acceptedQuote.freightVatRate.toFixed(2));
    expect(po.freightVatAmount?.toFixed(2)).toBe(acceptedQuote.freightVatAmount.toFixed(2));
    expect(po.items.map((line) => line.sourceRfqQuoteItemId).sort()).toEqual(acceptedQuote.items.map((line) => line.id).sort());
    expect(await db.purchaseOrder.count({ where: { sourceRfqQuoteId: acceptedQuote.id } })).toBe(1);
    await expect(db.purchaseOrderItem.delete({ where: { id: po.items[0]!.id } }))
      .rejects.toThrow(/cannot be deleted/i);

    const losingQuote = acceptedQuote.id === quoteA.id ? quoteB : quoteA;
    const losingOwnerId = losingQuote.sellerId === sellerAId ? sellerAOwnerId : sellerBOwnerId;
    const loserNotice = await db.notification.findFirstOrThrow({
      where: { userId: losingOwnerId, type: "RFQ", data: { path: ["rfqId"], equals: rfq.id } },
      orderBy: { createdAt: "desc" },
    });
    expect(loserNotice.data).toEqual({ rfqId: rfq.id, status: "CLOSED" });

    const replay = await acceptSupplierQuote({
      rfqId: rfq.id, quoteId: acceptedQuote.id, companyId, actorId: buyerAId,
      expectedFingerprint: acceptedQuote.commercialFingerprint,
    });
    expect(replay.purchaseOrder.id).toBe(po.id);
  });

  it("revalidates invitation eligibility and RFQ line requirements at award time", async () => {
    const closedRfq = await createRfq("CLOSED-INVITE");
    const closedQuote = await submitSupplierQuote(quoteInput(closedRfq, "A", "closed-invite", 32));
    await db.rFQSupplierInvitation.update({
      where: { rfqId_sellerId: { rfqId: closedRfq.id, sellerId: sellerAId } },
      data: { status: "CLOSED", closedAt: new Date() },
    });
    await expect(acceptSupplierQuote({
      rfqId: closedRfq.id, quoteId: closedQuote.id, companyId, actorId: buyerAId,
      expectedFingerprint: closedQuote.commercialFingerprint,
    })).rejects.toThrow(/invitation is no longer awardable/i);

    const changedRfq = await createRfq("CHANGED-REQUIREMENTS");
    const changedQuote = await submitSupplierQuote(quoteInput(changedRfq, "A", "changed-requirements", 34));
    await db.rFQItem.update({ where: { id: changedRfq.items[0]!.id }, data: { quantity: 99 } });
    await expect(acceptSupplierQuote({
      rfqId: changedRfq.id, quoteId: changedQuote.id, companyId, actorId: buyerAId,
      expectedFingerprint: changedQuote.commercialFingerprint,
    })).rejects.toThrow(/requirements changed/i);
  });

  it("rolls back award, PO, audit and notifications when the atomic path faults", async () => {
    const rfq = await createRfq("ROLLBACK");
    const quote = await submitSupplierQuote(quoteInput(rfq, "A", "rollback", 40));
    await expect(acceptSupplierQuote({
      rfqId: rfq.id, quoteId: quote.id, companyId, actorId: buyerAId,
      expectedFingerprint: quote.commercialFingerprint,
      faultAfterPurchaseOrderCreate: () => { throw new Error("forced rollback"); },
    })).rejects.toThrow("forced rollback");

    await expect(db.rFQRequest.findUniqueOrThrow({ where: { id: rfq.id } })).resolves.toMatchObject({
      status: "QUOTED", acceptedQuoteId: null,
    });
    await expect(db.rFQQuote.findUniqueOrThrow({ where: { id: quote.id } })).resolves.toMatchObject({ status: "SUBMITTED" });
    expect(await db.purchaseOrder.count({ where: { sourceRfqQuoteId: quote.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityType: "RFQQuote", entityId: quote.id, action: "APPROVE" } })).toBe(0);
  });

  it("fails the award when the database refuses the PO at commit", async () => {
    const rfq = await createRfq("INCOMPLETE-PO");
    const quote = await submitSupplierQuote(quoteInput(rfq, "A", "incomplete-po", 44));
    // Drop one line from the PO, so the database's completeness rule refuses it.
    const real = db.$transaction.bind(db) as (work: (tx: any) => Promise<any>) => Promise<any>;
    const spy = vi.spyOn(db, "$transaction").mockImplementationOnce(((work: (tx: any) => Promise<any>) =>
      real((tx) => work(new Proxy(tx, {
        get: (target, property) => property !== "purchaseOrder" ? Reflect.get(target, property) : {
          create: (args: any) => {
            args.data.items.create.pop();
            return target.purchaseOrder.create(args);
          },
        },
      })))) as any);
    try {
      await expect(acceptSupplierQuote({
        rfqId: rfq.id, quoteId: quote.id, companyId, actorId: buyerAId,
        expectedFingerprint: quote.commercialFingerprint,
      })).rejects.toThrow(/every accepted quote line/);
    } finally {
      spy.mockRestore();
    }
    await expect(db.rFQQuote.findUniqueOrThrow({ where: { id: quote.id } })).resolves.toMatchObject({ status: "SUBMITTED" });
    expect(await db.purchaseOrder.count({ where: { sourceRfqQuoteId: quote.id } })).toBe(0);
  });
});
