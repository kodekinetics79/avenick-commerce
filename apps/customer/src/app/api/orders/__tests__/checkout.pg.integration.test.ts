import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db, type Prisma } from "@avenick/database";
import { integrationDbEnabled, integrationSuite } from "@avenick/database/testing";
import { POST } from "../route";
const identity = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/auth-instance", () => ({ auth: async () => ({ user: { id: identity.id } }) }));
const run = integrationSuite();
const stamp = `checkout-audit-${Date.now()}`;
let sellerId = "",
  categoryId = "",
  locationId = "",
  warehouseId = "",
  ownerId = "";
const products: string[] = [];
const address = { label: "Office", line1: "1 Audit Street", city: "Dubai", country: "AE" };
async function product(
  options: { qty?: number; moq?: number; variants?: boolean; b2c?: boolean } = {},
) {
  const p = await db.product.create({
    data: {
      sellerId,
      categoryId,
      sku: `${stamp}-${products.length}`,
      slug: `${stamp}-${products.length}`,
      nameEn: "Audit product",
      nameAr: "تدقيق",
      status: "ACTIVE",
      isB2CEnabled: options.b2c ?? true,
      moq: options.moq ?? 1,
      prices: { create: { type: "B2C", currency: "AED", minQty: 1, price: 100, vatRate: 5 } },
    },
  });
  products.push(p.id);
  let variantId: string | undefined;
  if (options.variants)
    variantId = (
      await db.productVariant.create({
        data: {
          productId: p.id,
          sku: `${p.id}-v`,
          nameEn: "Blue",
          nameAr: "أزرق",
          attributes: { color: "blue" },
          prices: { create: { type: "B2C", currency: "AED", minQty: 1, price: 120, vatRate: 5 } },
        },
      })
    ).id;
  await db.inventoryStock.create({
    data: { productId: p.id, variantId, locationId, qty: options.qty ?? 100 },
  });
  return { ...p, variantId };
}
async function submit(productId: string, key: string, over: Record<string, unknown> = {}) {
  return POST(
    new NextRequest("http://localhost/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({
        items: [{ productId, quantity: 1 }],
        shippingAddress: address,
        currency: "AED",
        paymentMethod: "BANK_TRANSFER",
        ...over,
      }),
    }),
  );
}
run("customer order route through real PostgreSQL", () => {
  beforeAll(async () => {
    identity.id = (
      await db.user.create({
        data: {
          email: `${stamp}@example.test`,
          firstName: "Audit",
          lastName: "Buyer",
          role: "CONSUMER",
          status: "ACTIVE",
        },
      })
    ).id;
    ownerId = (
      await db.user.create({
        data: {
          email: `${stamp}-owner@example.test`,
          firstName: "Audit",
          lastName: "Owner",
          role: "SELLER_OWNER",
          status: "ACTIVE",
        },
      })
    ).id;
    sellerId = (
      await db.sellerProfile.create({
        data: {
          userId: ownerId,
          businessNameEn: stamp,
          crNumber: stamp,
          type: "DISTRIBUTOR",
          country: "AE",
          city: "Dubai",
          status: "ACTIVE",
        },
      })
    ).id;
    categoryId = (await db.category.create({ data: { slug: stamp, nameEn: stamp, nameAr: stamp } }))
      .id;
    warehouseId = (
      await db.warehouse.create({
        data: { sellerId, nameEn: stamp, type: "SELLER", country: "AE", city: "Dubai" },
      })
    ).id;
    locationId = (await db.inventoryLocation.create({ data: { warehouseId, code: stamp } })).id;
  });
  afterAll(async () => {
    if (!integrationDbEnabled() || !identity.id) return;
    await db.commission.deleteMany({ where: { order: { userId: identity.id } } });
    await db.order.deleteMany({ where: { userId: identity.id } });
    await db.inventoryStock.deleteMany({ where: { productId: { in: products } } });
    await db.product.deleteMany({ where: { id: { in: products } } });
    await db.inventoryLocation.deleteMany({ where: { id: locationId } });
    await db.warehouse.deleteMany({ where: { id: warehouseId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.sellerProfile.deleteMany({ where: { id: sellerId } });
    await db.user.deleteMany({ where: { id: { in: [identity.id, ownerId] } } });
  });
  it("ignores browser price and seller, replaying one order, reservation and bank instruction", async () => {
    const p = await product();
    const key = `${stamp}-replay`;
    const body = { items: [{ productId: p.id, quantity: 2, unitPrice: 0.01, sellerId: "forged" }] };
    const first = await submit(p.id, key, body);
    expect(first.status).toBe(200);
    const result = await first.json();
    expect(result.data.total).toBe(210);
    await db.productPrice.updateMany({ where: { productId: p.id }, data: { price: 999 } });
    const retry = await submit(p.id, key, body);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({
      idempotent: true,
      data: { id: result.data.id, total: 210 },
    });
    expect(await db.order.count({ where: { userId: identity.id, idempotencyKey: key } })).toBe(1);
    expect(await db.payment.count({ where: { orderId: result.data.id } })).toBe(1);
    expect(
      (await db.inventoryStock.findFirstOrThrow({ where: { productId: p.id } })).reservedQty,
    ).toBe(2);
    expect(await db.order.findUnique({ where: { id: result.data.id } })).toMatchObject({
      status: "PENDING_PAYMENT",
      paymentStatus: "UNPAID",
    });
  });
  it("rejects changed intent under the same key without reserving again", async () => {
    const p = await product();
    const key = `${stamp}-changed`;
    expect((await submit(p.id, key)).status).toBe(200);
    expect((await submit(p.id, key, { items: [{ productId: p.id, quantity: 2 }] })).status).toBe(
      409,
    );
    expect(
      (await db.inventoryStock.findFirstOrThrow({ where: { productId: p.id } })).reservedQty,
    ).toBe(1);
  });
  it("concurrent duplicate requests create one order and payment attempt", async () => {
    const p = await product();
    const key = `${stamp}-parallel`;
    const responses = await Promise.all([submit(p.id, key), submit(p.id, key)]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    const results = await Promise.all(responses.map((r) => r.json()));
    expect(results[0].data.id).toBe(results[1].data.id);
    expect(await db.payment.count({ where: { orderId: results[0].data.id } })).toBe(1);
    expect(
      (await db.inventoryStock.findFirstOrThrow({ where: { productId: p.id } })).reservedQty,
    ).toBe(1);
  });
  it("last-unit races never over-reserve stock", async () => {
    const p = await product({ qty: 1 });
    const responses = await Promise.all([
      submit(p.id, `${stamp}-stock-a`),
      submit(p.id, `${stamp}-stock-b`),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      (await db.inventoryStock.findFirstOrThrow({ where: { productId: p.id } })).reservedQty,
    ).toBe(1);
  });
  it("MOCK is gated and when enabled records one paid simulation", async () => {
    const p = await product();
    vi.stubEnv("PILOT_MODE", "false");
    vi.stubEnv("ALLOW_MOCK_PAYMENTS", "true");
    expect((await submit(p.id, `${stamp}-mock-off`, { paymentMethod: "MOCK" })).status).toBe(409);
    vi.stubEnv("PILOT_MODE", "true");
    const response = await submit(p.id, `${stamp}-mock`, { paymentMethod: "MOCK" });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(await db.order.findUnique({ where: { id: data.id } })).toMatchObject({
      status: "CONFIRMED",
      paymentStatus: "PAID",
    });
    await submit(p.id, `${stamp}-mock`, { paymentMethod: "MOCK" });
    expect(await db.payment.count({ where: { orderId: data.id } })).toBe(1);
    vi.unstubAllEnvs();
  });
  it("card initiation is disabled without creating an order or reservation", async () => {
    const p = await product();
    for (const method of ["CREDIT_CARD", "MADA", "APPLE_PAY", "STC_PAY"])
      expect((await submit(p.id, `${stamp}-${method}`, { paymentMethod: method })).status).toBe(
        503,
      );
    expect(
      (await db.inventoryStock.findFirstOrThrow({ where: { productId: p.id } })).reservedQty,
    ).toBe(0);
  });
  it("rejects MOQ, unavailable stock and consumer-disabled products without orders", async () => {
    for (const options of [{ moq: 5 }, { qty: 0 }, { b2c: false }]) {
      const p = await product(options);
      expect((await submit(p.id, p.id)).status).toBe(409);
      expect(
        (await db.inventoryStock.findFirstOrThrow({ where: { productId: p.id } })).reservedQty,
      ).toBe(0);
    }
  });
  it("a missing variant is a recoverable business refusal rather than a server fault", async () => {
    const p = await product({ variants: true });
    expect((await submit(p.id, p.id)).status).toBe(409);
    expect(
      (
        await submit(p.id, `${p.id}-selected`, {
          items: [{ productId: p.id, variantId: p.variantId, quantity: 1 }],
        })
      ).status,
    ).toBe(200);
  });
  it("validates address and unsupported currency before creating an order", async () => {
    const p = await product();
    expect(
      (await submit(p.id, `${p.id}-address`, { shippingAddress: { ...address, line1: " " } }))
        .status,
    ).toBe(400);
    expect((await submit(p.id, `${p.id}-currency`, { currency: "EUR" })).status).toBe(400);
  });
  it("unserved shipping is a recoverable business refusal without reserving stock", async () => {
    const p = await product();
    // The AE-only zone exists only inside the order's own transaction. Committed,
    // it would fail the orders of suites sharing this database.
    const transaction = db.$transaction.bind(db);
    const spy = vi.spyOn(db, "$transaction").mockImplementation(((
      work: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options?: { isolationLevel?: Prisma.TransactionIsolationLevel },
    ) =>
      transaction(async (tx) => {
        const zone = await tx.shippingZone.create({
          data: {
            code: stamp,
            nameEn: "Audit delivery",
            nameAr: "توصيل",
            countries: ["AE"],
            fallbackPrice: 10,
          },
        });
        const result = await work(tx);
        await tx.shippingZone.delete({ where: { id: zone.id } });
        return result;
      }, options)) as never);
    try {
      expect(
        (await submit(p.id, `${p.id}-shipping`, { shippingAddress: { ...address, country: "SA" } }))
          .status,
      ).toBe(409);
      expect(
        (await db.inventoryStock.findFirstOrThrow({ where: { productId: p.id } })).reservedQty,
      ).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
  it("scopes an identical attempt key to the authenticated buyer", async () => {
    const p = await product();
    const key = `${stamp}-owner-scope`;
    const first = await (await submit(p.id, key)).json();
    const original = identity.id;
    const secondBuyer = await db.user.create({ data: { email: `${stamp}-second@example.test`, firstName: "Other", lastName: "Buyer", role: "CONSUMER", status: "ACTIVE" } });
    try {
      identity.id = secondBuyer.id;
      const response = await submit(p.id, key);
      expect(response.status).toBe(200);
      const second = await response.json();
      expect(second.data.id).not.toBe(first.data.id);
      expect(await db.order.count({ where: { idempotencyKey: key } })).toBe(2);
    } finally {
      identity.id = original;
      await db.order.deleteMany({ where: { userId: secondBuyer.id } });
      await db.user.delete({ where: { id: secondBuyer.id } });
    }
  });

  it("recovers the last-unit duplicate race on retry without a second reservation", async () => {
    const p = await product({ qty: 1 });
    const key = `${stamp}-last-unit-duplicate`;
    const responses = await Promise.all([submit(p.id, key), submit(p.id, key)]);
    // The shared transaction currently checks remaining stock before the unique
    // key insert. A concurrent replay can conflict; a later retry must recover.
    expect(responses.some((response) => response.status === 200)).toBe(true);
    expect(responses.every((response) => [200, 409].includes(response.status))).toBe(true);
    const retry = await submit(p.id, key);
    expect(retry.status).toBe(200);
    const result = await retry.json();
    expect(result.idempotent).toBe(true);
    expect(await db.order.count({ where: { userId: identity.id, idempotencyKey: key } })).toBe(1);
    expect(await db.payment.count({ where: { orderId: result.data.id } })).toBe(1);
    expect((await db.inventoryStock.findFirstOrThrow({ where: { productId: p.id } })).reservedQty).toBe(1);
  });

});
