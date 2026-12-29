import { afterAll, beforeAll, expect, it } from "vitest";
import { Prisma, type ReturnStatus } from "@prisma/client";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { setReturnStatus } from "../services/workflow";
import { lockUserCommerceRows } from "../services/checkout-invariants";

const run = integrationSuite();
const stamp = `task4-shared-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const actors: Record<string, string> = {};
const sellerIds: string[] = [], productIds: string[] = [], orderIds: string[] = [];
let categoryId = "";

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  for (const [label, role] of [
    ["buyer", "CONSUMER"], ["owner", "SELLER_OWNER"], ["staff", "SELLER_STAFF"],
    ["otherOwner", "SELLER_OWNER"], ["otherStaff", "SELLER_STAFF"], ["admin", "ADMIN"],
  ] as const) {
    actors[label] = (await db.user.create({ data: { email: `${stamp}-${label}@test.invalid`, firstName: "Return", lastName: label, role, status: "ACTIVE" } })).id;
  }
  categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
  for (const [i, label] of ["owner", "otherOwner"].entries()) {
    const seller = await db.sellerProfile.create({ data: { userId: actors[label]!, businessNameEn: `${stamp}-${i}`, crNumber: `${stamp}-${i}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
    sellerIds.push(seller.id);
    productIds.push((await db.product.create({ data: { sellerId: seller.id, categoryId, sku: `${stamp}-${i}`, slug: `${stamp}-${i}`, nameEn: stamp, nameAr: stamp, status: "ACTIVE" } })).id);
    await db.sellerMembership.create({ data: { sellerId: seller.id, userId: actors[i === 0 ? "staff" : "otherStaff"]!, isActive: true, permissions: ["*"] } });
  }
});

async function fixture(preset: number | null = null, status: ReturnStatus = "RECEIVED") {
  const suffix = orderIds.length;
  const order = await db.order.create({ data: {
    orderNumber: `${stamp}-${suffix}`, userId: actors.buyer!, type: "B2C", status: "DELIVERED", paymentStatus: "PAID",
    currency: "AED", subtotal: 300, vatAmount: 15, total: 315, shippingAddress: {},
    items: { create: sellerIds.map((sellerId, i) => ({ sellerId, productId: productIds[i]!, sku: `${stamp}-${i}`, nameEn: stamp, nameAr: stamp, quantity: 2, unitPrice: (i + 1) * 50, vatAmount: (i + 1) * 5, total: (i + 1) * 105, status: "DELIVERED" })) },
    commissions: { create: { sellerId: sellerIds[0]!, amount: 5, rate: 5, currency: "AED" } },
  }, include: { items: true } });
  orderIds.push(order.id);
  const payout = await db.sellerPayout.create({ data: {
    sellerId: sellerIds[0]!, amount: 100, currency: "AED", status: "PENDING",
    periodFrom: new Date("2026-01-01"), periodTo: new Date("2026-01-31"),
    items: { create: { orderId: order.id, amount: 105, commission: 5, net: 100 } },
  } });
  const ret = await db.returnRequest.create({ data: { orderId: order.id, sellerId: sellerIds[0]!, returnNumber: `${stamp}-ret-${suffix}`, reason: "Legacy return", status, refundAmount: preset } });
  return { order, payout, ret };
}

async function expectUnchanged(f: Awaited<ReturnType<typeof fixture>>) {
  const ret = await db.returnRequest.findUniqueOrThrow({ where: { id: f.ret.id } });
  expect(ret).toMatchObject({ status: f.ret.status, resolution: null, updatedAt: f.ret.updatedAt });
  expect(ret.refundAmount?.toString() ?? null).toBe(f.ret.refundAmount?.toString() ?? null);
  expect(await db.refund.count({ where: { orderId: f.order.id } })).toBe(0);
  expect(await db.auditLog.count({ where: { entityId: f.ret.id } })).toBe(0);
  expect(await db.sellerFinancialAdjustment.count({ where: { orderId: f.order.id } })).toBe(0);
  const commissions = await db.commission.findMany({ where: { orderId: f.order.id } });
  expect(commissions).toHaveLength(1);
  expect(Number(commissions[0]!.amount)).toBe(5);
  const payout = await db.sellerPayout.findUniqueOrThrow({ where: { id: f.payout.id }, include: { items: true } });
  expect(Number(payout.amount)).toBe(100);
  expect(Number(payout.items[0]!.amount)).toBe(105);
  expect(Number(payout.items[0]!.commission)).toBe(5);
  expect(Number(payout.items[0]!.net)).toBe(100);
}

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { actorId: { in: Object.values(actors) } } });
  await db.sellerPayout.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.commission.deleteMany({ where: { orderId: { in: orderIds } } });
  await db.sellerFinancialAdjustment.deleteMany({ where: { orderId: { in: orderIds } } });
  await db.order.deleteMany({ where: { id: { in: orderIds } } });
  await db.product.deleteMany({ where: { id: { in: productIds } } });
  if (categoryId) await db.category.deleteMany({ where: { id: categoryId } });
  await db.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
  await db.user.deleteMany({ where: { id: { in: Object.values(actors) } } });
});

run("Task 4 shared return refund and authority boundaries", () => {
  it.each([undefined, 315, 105])("rejects an oversized legacy preset even with explicit amount %s, without financial writes", async (refundAmount) => {
    // This seller owns 105, although the marketplace order is worth 315.
    const f = await fixture(315);
    await expect(setReturnStatus({ returnId: f.ret.id, actorId: actors.admin!, status: "REFUNDED", refundReference: `LOCAL-${f.ret.id}`, refundAmount, resolution: "Attempted change" })).rejects.toThrow(/refund amount cannot exceed/i);
    await expectUnchanged(f);
  });

  it.each([0, -1])("rejects invalid legacy authorization value %s even when the caller supplies a positive amount", async (preset) => {
    const f = await fixture(preset);
    await expect(setReturnStatus({ returnId: f.ret.id, actorId: actors.admin!, status: "REFUNDED", refundReference: `LOCAL-${f.ret.id}`, refundAmount: 52.5 })).rejects.toThrow(/positive refund amount|refund amount cannot exceed/i);
    await expectUnchanged(f);
  });

  it("rejects a non-finite stored preset even when a positive refund is explicitly supplied", async () => {
    const f = await fixture();
    await db.$executeRaw(Prisma.sql`UPDATE "ReturnRequest" SET "refundAmount" = 'NaN'::numeric WHERE id = ${f.ret.id}`);
    f.ret = await db.returnRequest.findUniqueOrThrow({ where: { id: f.ret.id } });
    await expect(setReturnStatus({ returnId: f.ret.id, actorId: actors.admin!, status: "REFUNDED", refundReference: `LOCAL-${f.ret.id}`, refundAmount: 52.5 })).rejects.toThrow(/positive refund amount|refund amount cannot exceed/i);
    await expectUnchanged(f);
  });

  it("does not reject an exact decimal seller ceiling because of binary addition error", async () => {
    const f = await fixture(0.8);
    const item = f.order.items.find((row) => row.sellerId === sellerIds[0])!;
    await db.orderItem.update({ where: { id: item.id }, data: { unitPrice: 0.05, total: 0.1, vatAmount: 0 } });
    await db.orderItem.create({ data: { orderId: f.order.id, sellerId: sellerIds[0]!, productId: productIds[0]!, sku: `${stamp}-decimal`, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 0.7, total: 0.7, vatAmount: 0, status: "DELIVERED" } });
    await db.order.update({ where: { id: f.order.id }, data: { subtotal: 200.8, vatAmount: 10, total: 210.8 } });
    await db.commission.updateMany({ where: { orderId: f.order.id }, data: { amount: 0 } });
    await db.sellerPayout.update({ where: { id: f.payout.id }, data: { amount: 0.8, items: { updateMany: { where: { orderId: f.order.id }, data: { amount: 0.8, commission: 0, net: 0.8 } } } } });
    await setReturnStatus({ returnId: f.ret.id, actorId: actors.admin!, status: "REFUNDED", refundReference: `LOCAL-${f.ret.id}` });
    const refund = await db.refund.findUniqueOrThrow({ where: { returnRequestId: f.ret.id } });
    expect(Number(refund.amount)).toBe(0.8);
    expect(Number((await db.sellerPayout.findUniqueOrThrow({ where: { id: f.payout.id } })).amount)).toBe(0);
  });

  it.each([
    { preset: null, amount: undefined, expected: 105, net: 100, vat: 5, unpaid: 0 },
    { preset: 52.5, amount: undefined, expected: 52.5, net: 50, vat: 2.5, unpaid: 50 },
    { preset: 52.5, amount: 26.25, expected: 26.25, net: 25, vat: 1.25, unpaid: 75 },
  ])("preserves valid legacy refund semantics: $expected", async ({ preset, amount, expected, net, vat, unpaid }) => {
    const f = await fixture(preset);
    await setReturnStatus({ returnId: f.ret.id, actorId: actors.admin!, status: "REFUNDED", refundReference: `LOCAL-${f.ret.id}`, refundAmount: amount });
    const refund = await db.refund.findUniqueOrThrow({ where: { returnRequestId: f.ret.id } });
    expect(Number(refund.amount)).toBe(expected);
    expect(Number(refund.netAmount)).toBe(net);
    expect(Number(refund.vatAmount)).toBe(vat);
    expect(Number((await db.sellerPayout.findUniqueOrThrow({ where: { id: f.payout.id } })).amount)).toBe(unpaid);
    expect(await db.refund.count({ where: { orderId: f.order.id } })).toBe(1);
  });

  it("rejects an explicit amount above a valid preset and leaves the lower seller selection intact", async () => {
    const f = await fixture(52.5);
    await expect(setReturnStatus({ returnId: f.ret.id, actorId: actors.admin!, status: "REFUNDED", refundReference: `LOCAL-${f.ret.id}`, refundAmount: 60 })).rejects.toThrow(/cannot exceed/i);
    await expectUnchanged(f);
  });

  it("lets wildcard staff approve only for their own seller", async () => {
    const f = await fixture(null, "REQUESTED");
    await setReturnStatus({ returnId: f.ret.id, actorId: actors.staff!, status: "APPROVED" });
    expect((await db.returnRequest.findUniqueOrThrow({ where: { id: f.ret.id } })).status).toBe("APPROVED");
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: f.ret.id } });
    expect(audit).toMatchObject({ actorId: actors.staff, sellerId: sellerIds[0] });
  });

  it.each(["owner", "staff"])("refuses a refund confirmed by the seller's %s, without financial writes", async (label) => {
    const f = await fixture();
    await expect(setReturnStatus({ returnId: f.ret.id, actorId: actors[label]!, status: "REFUNDED", refundReference: `LOCAL-${f.ret.id}` }))
      .rejects.toThrow(/only a platform administrator/i);
    await expectUnchanged(f);
  });

  it.each(["ADMIN", "SUPER_ADMIN"] as const)("lets a platform %s confirm the refund of goods the seller received", async (role) => {
    const f = await fixture(null, "IN_TRANSIT");
    await setReturnStatus({ returnId: f.ret.id, actorId: actors.owner!, status: "RECEIVED" });
    await db.user.update({ where: { id: actors.admin! }, data: { role } });
    try {
      await setReturnStatus({ returnId: f.ret.id, actorId: actors.admin!, status: "REFUNDED", refundReference: `LOCAL-${f.ret.id}` });
    } finally {
      await db.user.update({ where: { id: actors.admin! }, data: { role: "ADMIN" } });
    }
    expect(Number((await db.refund.findUniqueOrThrow({ where: { returnRequestId: f.ret.id } })).amount)).toBe(105);
  });

  it("retains literal returns.manage authority and platform-admin authority", async () => {
    await db.sellerMembership.update({ where: { userId: actors.staff! }, data: { permissions: ["returns.manage"] } });
    try {
      for (const actorId of [actors.staff!, actors.admin!]) {
        const f = await fixture(null, "REQUESTED");
        await expect(setReturnStatus({ returnId: f.ret.id, actorId, status: "APPROVED" })).resolves.toMatchObject({ status: "APPROVED" });
      }
    } finally {
      await db.sellerMembership.update({ where: { userId: actors.staff! }, data: { permissions: ["*"] } });
    }
  });

  it.each(["view-only", "inactive-membership", "suspended-user", "deleted-user", "wrong-role", "suspended-seller", "deleted-seller", "foreign-seller"])("denies %s staff even when other wildcard conditions hold", async (state) => {
    const f = await fixture();
    const actorId = state === "foreign-seller" ? actors.otherStaff! : actors.staff!;
    try {
      if (state === "view-only") await db.sellerMembership.update({ where: { userId: actorId }, data: { permissions: ["returns.view"] } });
      if (state === "inactive-membership") await db.sellerMembership.update({ where: { userId: actorId }, data: { isActive: false } });
      if (state === "suspended-user") await db.user.update({ where: { id: actorId }, data: { status: "SUSPENDED" } });
      if (state === "deleted-user") await db.user.update({ where: { id: actorId }, data: { deletedAt: new Date() } });
      if (state === "wrong-role") await db.user.update({ where: { id: actorId }, data: { role: "CONSUMER" } });
      if (state === "suspended-seller") await db.sellerProfile.update({ where: { id: sellerIds[0]! }, data: { status: "SUSPENDED" } });
      if (state === "deleted-seller") await db.sellerProfile.update({ where: { id: sellerIds[0]! }, data: { deletedAt: new Date() } });
      await expect(setReturnStatus({ returnId: f.ret.id, actorId, status: "REFUNDED", refundReference: `DENIED-${f.ret.id}` })).rejects.toThrow(/authority/i);
      await expectUnchanged(f);
    } finally {
      await db.sellerMembership.update({ where: { userId: actors.staff! }, data: { permissions: ["*"], isActive: true } });
      await db.user.update({ where: { id: actors.staff! }, data: { status: "ACTIVE", deletedAt: null, role: "SELLER_STAFF" } });
      await db.sellerProfile.update({ where: { id: sellerIds[0]! }, data: { status: "ACTIVE", deletedAt: null } });
    }
  });

  it("waits for a competing staff revocation and denies the refund after revocation commits", async () => {
    const f = await fixture();
    let release!: () => void, locked!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { locked = resolve; });
    const revocation = db.$transaction(async (tx) => {
      await lockUserCommerceRows(tx, [actors.staff!]);
      await tx.sellerMembership.update({ where: { userId: actors.staff! }, data: { permissions: ["returns.view"] } });
      locked(); await held;
    });
    await ready;
    const refund = setReturnStatus({ returnId: f.ret.id, actorId: actors.staff!, status: "REFUNDED", refundReference: `DENIED-${f.ret.id}` }).then(() => "committed", (error: Error) => error.message);
    try {
      await expect.poll(async () => {
        const rows = await db.$queryRaw<Array<{ waiting: boolean }>>(Prisma.sql`
          SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
            AND objid = (hashtext(${`user-commerce:${actors.staff!}`})::bigint & 4294967295)::oid) AS waiting`);
        return rows[0]?.waiting;
      }, { timeout: 1500, interval: 20 }).toBe(true);
    } finally {
      release(); await revocation;
      const outcome = await refund;
      await db.sellerMembership.update({ where: { userId: actors.staff! }, data: { permissions: ["*"] } });
      expect(outcome).toMatch(/authority/i);
    }
    await expectUnchanged(f);
  });
});
