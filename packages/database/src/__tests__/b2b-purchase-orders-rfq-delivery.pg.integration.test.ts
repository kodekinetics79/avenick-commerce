import { afterEach, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { accrueCommissions } from "../services/orders";
import { acceptSupplierQuote, submitSupplierQuote } from "../services/rfq";
import {
  createGovernedApprovalPolicy,
  createGovernedPurchaseOrder,
  placeGovernedPurchaseOrder,
  transitionGovernedPurchaseOrder,
  updateGovernedCompanyMember,
} from "../services/b2b-purchase-orders";

const users: string[] = [];
const companies: string[] = [];
const categories: string[] = [];

async function fixture(
  options: {
    spendLimit?: number | null;
    policy?: boolean;
    requesterIsAdmin?: boolean;
    fractionalPrices?: boolean;
  } = {},
) {
  const stamp = `po45-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const [buyer, admin, owner] = await Promise.all([
    db.user.create({
      data: {
        email: `buyer-${stamp}@example.test`,
        firstName: "Buyer",
        lastName: "PO45",
        role: "COMPANY_BUYER",
        status: "ACTIVE",
      },
    }),
    db.user.create({
      data: {
        email: `admin-${stamp}@example.test`,
        firstName: "Admin",
        lastName: "PO45",
        role: "COMPANY_ADMIN",
        status: "ACTIVE",
      },
    }),
    db.user.create({
      data: {
        email: `seller-${stamp}@example.test`,
        firstName: "Seller",
        lastName: "PO45",
        role: "SELLER_OWNER",
        status: "ACTIVE",
      },
    }),
  ]);
  users.push(buyer.id, admin.id, owner.id);
  const company = await db.company.create({
    data: {
      nameEn: stamp,
      industry: "OTHER",
      size: "SMALL",
      country: "AE",
      city: "Dubai",
      status: "ACTIVE",
      members: {
        create: [
          {
            userId: buyer.id,
            role: options.requesterIsAdmin ? "COMPANY_ADMIN" : "COMPANY_BUYER",
            isActive: true,
            spendLimit: options.spendLimit ?? null,
          },
          { userId: admin.id, role: "COMPANY_ADMIN", isActive: true, spendLimit: 100000 },
        ],
      },
    },
    include: { members: true },
  });
  companies.push(company.id);
  const otherCompany = await db.company.create({
    data: {
      nameEn: `Other-${stamp}`,
      industry: "OTHER",
      size: "SMALL",
      country: "AE",
      city: "Dubai",
      status: "ACTIVE",
    },
  });
  companies.push(otherCompany.id);
  const site = await db.address.create({
    data: {
      companyId: company.id,
      label: "Warehouse",
      line1: "17 Trade Road",
      line2: "Gate B",
      city: "Sharjah",
      country: "AE",
      postalCode: "12345",
    },
  });
  const foreignSite = await db.address.create({
    data: {
      companyId: otherCompany.id,
      label: "Foreign",
      line1: "Private",
      city: "Dubai",
      country: "AE",
    },
  });
  const seller = await db.sellerProfile.create({
    data: {
      userId: owner.id,
      businessNameEn: stamp,
      crNumber: stamp,
      type: "DISTRIBUTOR",
      country: "AE",
      city: "Dubai",
      status: "ACTIVE",
    },
  });
  const category = await db.category.create({
    data: { nameEn: stamp, nameAr: stamp, slug: stamp },
  });
  categories.push(category.id);
  const product = await db.product.create({
    data: {
      sellerId: seller.id,
      categoryId: category.id,
      sku: stamp,
      slug: stamp,
      nameEn: "Negotiated pump",
      nameAr: "مضخة",
      status: "ACTIVE",
      isB2BEnabled: true,
      prices: { create: { type: "B2B", currency: "AED", price: 99, vatRate: 5 } },
    },
  });
  const warehouse = await db.warehouse.create({
    data: { sellerId: seller.id, nameEn: stamp, type: "SELLER", country: "AE", city: "Dubai" },
  });
  const location = await db.inventoryLocation.create({
    data: { warehouseId: warehouse.id, code: stamp },
  });
  await db.inventoryStock.create({
    data: { productId: product.id, locationId: location.id, qty: 100 },
  });
  const policy = options.policy
    ? await createGovernedApprovalPolicy({
        companyId: company.id,
        actorId: admin.id,
        name: stamp,
        thresholdAmount: 1,
        currency: "AED",
        approverRole: "COMPANY_ADMIN",
      })
    : null;
  const rfq = await db.rFQRequest.create({
    data: {
      rfqNumber: stamp,
      companyId: company.id,
      buyerId: buyer.id,
      status: "SUBMITTED",
      currency: "AED",
      requiredBy: new Date("2027-03-01T00:00:00Z"),
      responseDueAt: new Date(Date.now() + 3600000),
      awardByAt: new Date(Date.now() + 7200000),
      items: {
        create: [
          { nameEn: "Pump lot A", quantity: 2 },
          { nameEn: "Pump lot B", quantity: 3 },
        ],
      },
      invitations: { create: { sellerId: seller.id, invitedById: buyer.id } },
    },
    include: { items: { orderBy: { nameEn: "asc" } } },
  });
  const quote = await submitSupplierQuote({
    rfqId: rfq.id,
    sellerId: seller.id,
    actorId: owner.id,
    submissionKey: stamp,
    validUntil: new Date(Date.now() + 86400000),
    leadTimeDays: 4,
    paymentTermsDays: 30,
    freightAmount: 7.35,
    freightVatRate: 5,
    notes: "Negotiated terms; deliver at gate B",
    items: rfq.items.map((item, i) => ({
      rfqItemId: item.id,
      productId: product.id,
      quantity: item.quantity,
      unitPrice: options.fractionalPrices ? (i === 0 ? 17.1234 : 9.9999) : i === 0 ? 17.12 : 9.99,
      vatRate: 5,
    })),
  });
  const award = (deliverySiteId?: string) =>
    acceptSupplierQuote({
      rfqId: rfq.id,
      quoteId: quote.id,
      companyId: company.id,
      actorId: admin.id,
      expectedFingerprint: quote.commercialFingerprint,
      deliverySiteId,
    });
  const approve = (id: string, actorId = admin.id) =>
    transitionGovernedPurchaseOrder({
      purchaseOrderId: id,
      companyId: company.id,
      actorId,
      action: "approve",
    });
  const place = (id: string, deliverySiteId?: string) =>
    placeGovernedPurchaseOrder({
      purchaseOrderId: id,
      companyId: company.id,
      actorId: admin.id,
      deliverySiteId,
    });
  const create = (deliverySiteId?: string) =>
    createGovernedPurchaseOrder({
      companyId: company.id,
      requesterId: buyer.id,
      currency: "AED",
      items: [{ productId: product.id, quantity: 1 }],
      deliverySiteId,
    });
  return {
    buyer,
    admin,
    company,
    site,
    foreignSite,
    product,
    rfq,
    quote,
    policy,
    award,
    approve,
    place,
    create,
  };
}

afterEach(async () => {
  const userIds = users.splice(0),
    companyIds = companies.splice(0),
    categoryIds = categories.splice(0);
  if (!userIds.length) return;
  const sellers = await db.sellerProfile.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const sellerIds = sellers.map(({ id }) => id);
  const orderIds = (
    await db.order.findMany({ where: { companyId: { in: companyIds } }, select: { id: true } })
  ).map((order) => order.id);
  const orderItemIds = (
    await db.orderItem.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })
  ).map((item) => item.id);
  await db.orderLinePriceTrace.deleteMany({ where: { orderItemId: { in: orderItemIds } } });
  await db.commercialPriceSnapshot.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.commission.deleteMany({ where: { orderId: { in: orderIds } } });
  await db.order.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.notification.deleteMany({ where: { userId: { in: userIds } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.$transaction(async (tx) => {
    // Only this suite's rows on the disposable integration target; commercial
    // immutability triggers deliberately forbid normal deletion of awarded POs.
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
    await tx.purchaseOrderItem.deleteMany({
      where: { purchaseOrder: { companyId: { in: companyIds } } },
    });
    await tx.purchaseOrder.deleteMany({ where: { companyId: { in: companyIds } } });
    await tx.rFQQuoteItem.deleteMany({
      where: { quote: { rfq: { companyId: { in: companyIds } } } },
    });
    await tx.rFQQuote.deleteMany({ where: { rfq: { companyId: { in: companyIds } } } });
    await tx.rFQSupplierInvitation.deleteMany({
      where: { rfq: { companyId: { in: companyIds } } },
    });
    await tx.rFQItem.deleteMany({ where: { rfq: { companyId: { in: companyIds } } } });
    await tx.rFQRequest.deleteMany({ where: { companyId: { in: companyIds } } });
  });
  await db.approvalPolicy.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.address.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.companyMember.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.company.deleteMany({ where: { id: { in: companyIds } } });
  await db.inventoryStock.deleteMany({ where: { product: { sellerId: { in: sellerIds } } } });
  await db.inventoryLocation.deleteMany({ where: { warehouse: { sellerId: { in: sellerIds } } } });
  await db.warehouse.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.product.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.category.deleteMany({ where: { id: { in: categoryIds } } });
  await db.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

integrationSuite()("b2b-purchase-orders RFQ continuation and delivery snapshots", () => {
  it("deduplicates concurrent catalog creation and rejects changed intent before repricing", async () => {
    const f = await fixture();
    const input = { companyId: f.company.id, requesterId: f.buyer.id, currency: "AED" as const,
      items: [{ productId: f.product.id, quantity: 2 }], creationKey: "catalog-retry", deliverySiteId: f.site.id };
    const rows = await Promise.all([createGovernedPurchaseOrder(input), createGovernedPurchaseOrder(input)]);
    expect(rows[0].id).toBe(rows[1].id);
    expect(await db.purchaseOrder.count({ where: { companyId: f.company.id } })).toBe(1);
    for (const change of [ { currency: "USD" as const }, { items: [{ productId: f.product.id, quantity: 3 }] },
      { requiredDate: new Date("2028-01-01") }, { deliverySiteId: f.foreignSite.id }, { notes: "changed" } ]) {
      await expect(createGovernedPurchaseOrder({ ...input, ...change })).rejects.toThrow("Idempotency-Key was already used for a different request");
    }
    const normalized = await createGovernedPurchaseOrder({ ...input, items: [
      { productId: f.product.id, quantity: 1 }, { productId: f.product.id, quantity: 1 }] });
    expect(normalized.id).toBe(rows[0].id);
    const other = await createGovernedPurchaseOrder({ ...input, requesterId: f.admin.id });
    expect(other.id).not.toBe(rows[0].id);
    await createGovernedApprovalPolicy({ companyId: f.company.id, actorId: f.admin.id,
      name: "Policy changed after creation", currency: "AED", thresholdAmount: 1, approverRole: "COMPANY_ADMIN" });
    const afterPolicy = await createGovernedPurchaseOrder(input);
    expect(afterPolicy).toMatchObject({ id: rows[0].id, status: "PENDING_APPROVAL" });
    await f.approve(rows[0].id);
    const order = await f.place(rows[0].id);
    const replay = await f.place(rows[0].id);
    expect(replay.id).toBe(order.id);
    expect(await db.order.count({ where: { purchaseOrderId: rows[0].id } })).toBe(1);
    await db.productPrice.updateMany({ where: { productId: f.product.id }, data: { isActive: false } });
    expect((await createGovernedPurchaseOrder(input)).id).toBe(rows[0].id);
    await db.productPrice.updateMany({ where: { productId: f.product.id }, data: { isActive: true } });
    await db.companyMember.update({ where: { userId: f.buyer.id }, data: { companyId: f.foreignSite.companyId! } });
    const otherCompanyInput = { ...input, companyId: f.foreignSite.companyId!, deliverySiteId: f.foreignSite.id };
    const otherCompany = await createGovernedPurchaseOrder(otherCompanyInput);
    expect(otherCompany.id).not.toBe(rows[0].id);
    await expect(createGovernedPurchaseOrder(input)).rejects.toThrow("An active current company membership is required");
    await db.companyMember.update({ where: { userId: f.buyer.id }, data: { isActive: false } });
    await expect(createGovernedPurchaseOrder(otherCompanyInput)).rejects.toThrow("An active current company membership is required");
  });

  it("awards into the approvals queue with buyer membership and full negotiated provenance, then places without catalog prices", async () => {
    const f = await fixture({ spendLimit: 10, policy: true, fractionalPrices: true });
    const { purchaseOrder: po } = await f.award(f.site.id);
    expect(po.status).toBe("PENDING_APPROVAL");
    expect(po.requesterId).toBe(f.buyer.id);
    expect(po.requiredDate).toEqual(f.rfq.requiredBy);
    expect(po.notes).toBe(f.quote.notes);
    for (const key of [
      "subtotal",
      "vatAmount",
      "freightAmount",
      "freightVatRate",
      "freightVatAmount",
      "total",
    ] as const) {
      expect(po[key]?.toString()).toBe(f.quote[key].toString());
    }
    expect(po.approvedCommercialFingerprint).toBe(f.quote.commercialFingerprint);
    expect(po.approvalSnapshot).toMatchObject({
      requesterSpendLimit: 10,
      policy: { id: f.policy!.id, approverRole: "COMPANY_ADMIN" },
      commercial: {
        quoteId: f.quote.id,
        total: f.quote.total.toString(),
        items: expect.any(Array),
      },
    });
    const queue = await db.purchaseOrder.findMany({
      where: { companyId: f.company.id, status: "PENDING_APPROVAL" },
    });
    expect(queue.map((row) => row.id)).toContain(po.id);
    const approved = await f.approve(po.id);
    expect(approved).toMatchObject({
      status: "APPROVED",
      approvedCommercialFingerprint: f.quote.commercialFingerprint,
    });
    await db.productPrice.deleteMany({ where: { productId: f.product.id } });
    const order = await f.place(po.id);
    const persisted = await db.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true },
    });
    expect(persisted.total.toString()).toBe(f.quote.total.toString());
    expect(persisted.shippingAmount.toString()).toBe(f.quote.freightAmount.toString());
    expect(persisted.vatAmount.toString()).toBe(
      f.quote.vatAmount.add(f.quote.freightVatAmount).toString(),
    );
    expect(persisted.goodsVatAmount?.toString()).toBe(f.quote.vatAmount.toString());
    expect(persisted.shippingVatAmount?.toString()).toBe(f.quote.freightVatAmount.toString());
    expect(persisted.items).toHaveLength(2);
    expect(persisted.items.map((line) => line.unitPrice.toString()).sort()).toEqual(
      f.quote.items.map((line) => line.unitPrice.toString()).sort(),
    );
    expect(persisted.items.map((line) => line.vatRate.toString())).toEqual(["5", "5"]);
    expect(persisted.subtotal.toString()).toBe(f.quote.subtotal.toString());
    expect(persisted.notes).toBe(f.quote.notes);
    expect(persisted.shippingAddress).toEqual(po.deliverySite);
    for (const quoted of f.quote.items) {
      const line = persisted.items.find((item) => item.quantity === quoted.quantity)!;
      expect(line.unitPrice.toString()).toBe(quoted.unitPrice.toString());
      expect(line.total.toString()).toBe(quoted.lineTotal.toString());
      expect(line.vatAmount.toString()).toBe(quoted.lineVatAmount.toString());
      const trace = await db.orderLinePriceTrace.findUniqueOrThrow({
        where: { orderItemId: line.id },
      });
      expect(trace.contractPrice?.toString()).toBe(quoted.unitPrice.toString());
      expect(trace.finalUnitPrice.toString()).toBe(quoted.unitPrice.toString());
    }
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe(
      "ORDERED",
    );
    expect((await f.place(po.id)).id).toBe(persisted.id);
    expect(await db.order.count({ where: { purchaseOrderId: po.id } })).toBe(1);
    const payments = await db.payment.findMany({ where: { orderId: order.id } });
    expect(payments).toHaveLength(1);
    expect(payments[0]!.amount.toString()).toBe(f.quote.total.toString());
    expect(
      (await db.inventoryStock.findFirstOrThrow({ where: { productId: f.product.id } }))
        .reservedQty,
    ).toBe(5);
    expect(
      (await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } }))
        .approvedCommercialFingerprint,
    ).toBe(f.quote.commercialFingerprint);
  });

  it("places four-decimal prices after auto-approval and resumes an interrupted placement without repricing", async () => {
    const f = await fixture({ spendLimit: 1000, fractionalPrices: true });
    const { purchaseOrder: po } = await f.award();
    expect(po.status).toBe("APPROVED");
    await expect(
      placeGovernedPurchaseOrder({
        purchaseOrderId: po.id,
        companyId: f.company.id,
        actorId: f.admin.id,
        afterPlacementClaim: async () => {
          throw new Error("interrupted precision placement");
        },
      }),
    ).rejects.toThrow("interrupted precision placement");
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe(
      "PLACING",
    );
    await db.productPrice.updateMany({ where: { productId: f.product.id }, data: { price: 999 } });
    const order = await f.place(po.id);
    const lines = await db.orderItem.findMany({ where: { orderId: order.id } });
    expect(lines.map((line) => line.unitPrice.toString()).sort()).toEqual(["17.1234", "9.9999"]);
    expect(order.total.toString()).toBe(f.quote.total.toString());
    expect((await f.place(po.id)).id).toBe(order.id);
    expect(await db.order.count({ where: { purchaseOrderId: po.id } })).toBe(1);
    expect(await db.payment.count({ where: { orderId: order.id } })).toBe(1);
  });

  it("accrues commission on the quoted cent-rounded net totals and does not accrue again on replay", async () => {
    const f = await fixture({ spendLimit: 1000, fractionalPrices: true });
    const { purchaseOrder: po } = await f.award();
    const order = await f.place(po.id);
    // Exercise the existing paid-order accrual calculation independently from
    // the bank-confirmation UI; placement itself creates an unpaid instruction.
    await db.$transaction((tx) => accrueCommissions(tx, order.id));
    await db.$transaction((tx) => accrueCommissions(tx, order.id));
    const commissions = await db.commission.findMany({ where: { orderId: order.id } });
    expect(commissions).toHaveLength(1);
    expect(f.quote.subtotal.toFixed(2)).toBe("64.25");
    expect(commissions[0]!.amount.toFixed(2)).toBe("3.21");
    expect(commissions[0]!.amount.toString()).toBe(
      f.quote.subtotal.mul(commissions[0]!.rate).div(100).toDecimalPlaces(2).toString(),
    );
  });

  it("auto-approves only with sufficient requester membership limit and no governing policy", async () => {
    const f = await fixture({ spendLimit: 1000 });
    const { purchaseOrder: po } = await f.award();
    expect(po.status).toBe("APPROVED");
    expect(po.approvedAt).not.toBeNull();
    expect(po.approvalSnapshot).toMatchObject({ requesterSpendLimit: 1000, policy: null });
    const order = await f.place(po.id);
    expect(order.shippingAddress).toEqual({
      label: f.company.nameEn,
      line1: f.company.nameEn,
      city: f.company.city,
      country: f.company.country,
    });
  });

  it("auto-approves at the exact requester spend limit", async () => {
    const f = await fixture();
    await updateGovernedCompanyMember({
      companyId: f.company.id,
      memberId: f.company.members.find((member) => member.userId === f.buyer.id)!.id,
      actorId: f.admin.id,
      role: "COMPANY_BUYER",
      spendLimit: Number(f.quote.total),
    });
    const { purchaseOrder: po } = await f.award();
    expect(po.status).toBe("APPROVED");
    expect(po.approvalSnapshot).toMatchObject({
      requesterSpendLimit: Number(f.quote.total),
      policy: null,
    });
  });

  it("requires approval when no requester limit is recorded, regardless of the awarding admin's limit", async () => {
    const f = await fixture();
    expect((await f.award()).purchaseOrder).toMatchObject({
      status: "PENDING_APPROVAL",
      approvalSnapshot: { requesterSpendLimit: null, policy: null },
    });
  });

  it("does not auto-approve a sufficient limit when a governing policy exists and forbids requester self-approval", async () => {
    const f = await fixture({ spendLimit: 1000, policy: true, requesterIsAdmin: true });
    const { purchaseOrder: po } = await f.award();
    expect(po.status).toBe("PENDING_APPROVAL");
    await expect(f.approve(po.id, f.buyer.id)).rejects.toThrow(/cannot approve your own/);
    await expect(f.approve(po.id)).resolves.toMatchObject({
      status: "APPROVED",
      approverId: f.admin.id,
    });
  });

  it("rejects cross-company sites in create, award and placement without partial writes", async () => {
    const f = await fixture({ spendLimit: 1000 });
    await expect(f.create(f.foreignSite.id)).rejects.toThrow(/Delivery site not found/);
    await expect(f.award(f.foreignSite.id)).rejects.toThrow(/Delivery site not found/);
    expect(await db.purchaseOrder.count({ where: { companyId: f.company.id } })).toBe(0);
    expect((await db.rFQQuote.findUniqueOrThrow({ where: { id: f.quote.id } })).status).toBe(
      "SUBMITTED",
    );
    const { purchaseOrder: po } = await f.award();
    await expect(f.place(po.id, f.foreignSite.id)).rejects.toThrow(/Delivery site not found/);
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe(
      "APPROVED",
    );
    expect(await db.order.count({ where: { purchaseOrderId: po.id } })).toBe(0);
  });

  it("captures a site at award and keeps it after address edits, deletion, approval and placement retries", async () => {
    const f = await fixture({ policy: true });
    const { purchaseOrder: po } = await f.award(f.site.id);
    const snapshot = {
      label: "Warehouse",
      line1: "17 Trade Road",
      line2: "Gate B",
      city: "Sharjah",
      country: "AE",
      postalCode: "12345",
    };
    expect(po.deliverySiteId).toBe(f.site.id);
    expect(po.deliverySite).toEqual(snapshot);
    await db.address.update({ where: { id: f.site.id }, data: { line1: "Moved address" } });
    await f.approve(po.id);
    await expect(f.place(po.id, f.foreignSite.id)).rejects.toThrow(/already fixed/);
    const order = await f.place(po.id, f.site.id);
    expect(order.shippingAddress).toEqual(snapshot);
    await db.address.delete({ where: { id: f.site.id } });
    expect((await f.place(po.id, f.site.id)).id).toBe(order.id);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).shippingAddress).toEqual(
      snapshot,
    );
    await expect(
      db.purchaseOrder.update({
        where: { id: po.id },
        data: { deliverySite: { ...snapshot, line1: "Tampered" } },
      }),
    ).rejects.toThrow(/immutable/);
  });

  it("captures an optional site at catalog PO creation and uses that snapshot at placement", async () => {
    const f = await fixture({ spendLimit: 1000 });
    const po = await f.create(f.site.id);
    expect(po.deliverySite).toMatchObject({ line1: "17 Trade Road" });
    await db.address.update({ where: { id: f.site.id }, data: { line1: "Changed later" } });
    expect((await f.place(po.id)).shippingAddress).toEqual(po.deliverySite);
  });

  it("captures a site on first placement, freezes it across edits and recovers an interrupted placement", async () => {
    const f = await fixture({ spendLimit: 1000 });
    const { purchaseOrder: po } = await f.award();
    expect(po.deliverySite).toBeNull();
    await expect(
      placeGovernedPurchaseOrder({
        purchaseOrderId: po.id,
        companyId: f.company.id,
        actorId: f.admin.id,
        deliverySiteId: f.site.id,
        afterPlacementClaim: async () => {
          throw new Error("interrupted");
        },
      }),
    ).rejects.toThrow("interrupted");
    const claimed = await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(claimed.status).toBe("PLACING");
    expect(claimed.deliverySite).toMatchObject({ line1: "17 Trade Road" });
    await db.address.update({ where: { id: f.site.id }, data: { line1: "Moved after claim" } });
    const order = await f.place(po.id, f.site.id);
    expect(order.shippingAddress).toEqual(claimed.deliverySite);
    expect((await f.place(po.id)).id).toBe(order.id);
  });

  it("revalidates product availability without changing the awarded price or returning a quote PO for repricing", async () => {
    const f = await fixture({ spendLimit: 1000 });
    const { purchaseOrder: po } = await f.award();
    await db.product.update({ where: { id: f.product.id }, data: { isB2BEnabled: false } });
    await expect(f.place(po.id)).rejects.toThrow(/not available/);
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe(
      "APPROVED",
    );
    await db.product.update({ where: { id: f.product.id }, data: { isB2BEnabled: true } });
    expect((await f.place(po.id)).total.toString()).toBe(f.quote.total.toString());
  });

  it("preserves quote evidence when a membership change requires reapproval", async () => {
    const f = await fixture({ spendLimit: 1000 });
    const { purchaseOrder: po } = await f.award();
    await updateGovernedCompanyMember({
      companyId: f.company.id,
      memberId: f.company.members.find((member) => member.userId === f.buyer.id)!.id,
      actorId: f.admin.id,
      role: "COMPANY_BUYER",
      spendLimit: 10,
    });
    await expect(f.place(po.id)).rejects.toThrow(/approved purchase order/);
    await f.approve(po.id);
    const approved = await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(approved.approvalSnapshot).toMatchObject({
      requesterSpendLimit: 10,
      commercial: { quoteId: f.quote.id },
    });
    expect((await f.place(po.id)).total.toString()).toBe(f.quote.total.toString());
  });
});
