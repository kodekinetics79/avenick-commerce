import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
import en from "../../../../messages/en.json";

const session = vi.hoisted(() => ({ sellerId: "" }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async (namespace: "sellerOps") => createTranslator({ locale: "en", messages: en, namespace }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock("@/lib/auth", () => ({
  requireSellerAnyPermission: async () => ({
    seller: await db.sellerProfile.findUniqueOrThrow({ where: { id: session.sellerId } }),
    membership: { permissions: ["*"] },
  }),
}));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/app/shipments/actions", () => ({ createShipment: async () => ({}) }));
import SellerOrderDetailPage from "../[id]/page";

const run = integrationSuite();
const stamp = `seller-order-page-${Date.now()}`;
const users: string[] = [];
const sellers: string[] = [];
const orders: string[] = [];
const products: string[] = [];
let categoryId = "";
let buyerId = "";
let seq = 0;

async function makeSeller() {
  const tag = `${stamp}-${seq++}`;
  const owner = await db.user.create({ data: { email: `${tag}@example.test`, firstName: "Page", lastName: "Seller", role: "SELLER_OWNER", status: "ACTIVE" } });
  users.push(owner.id);
  const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: tag, crNumber: tag, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" } });
  sellers.push(seller.id);
  const product = await db.product.create({ data: { sellerId: seller.id, categoryId, sku: tag, slug: tag, nameEn: tag, nameAr: tag, status: "ACTIVE" } });
  products.push(product.id);
  return { id: seller.id, productId: product.id, sku: tag };
}

async function makeOrder(
  lines: Array<{ seller: Awaited<ReturnType<typeof makeSeller>>; status?: "CONFIRMED" | "SHIPPED" | "RETURNED" | "CANCELLED" }>,
  extra: { notes?: string; shippingAddress?: Record<string, string>; status?: "PENDING_PAYMENT" | "CANCELLED" } = {},
) {
  const order = await db.order.create({ data: {
    orderNumber: `${stamp}-${seq++}`, userId: buyerId, type: "B2C", status: extra.status ?? "CONFIRMED", paymentStatus: extra.status ? "UNPAID" : "PAID",
    currency: "SAR", subtotal: 100 * lines.length, vatAmount: 0, total: 100 * lines.length,
    shippingAddress: extra.shippingAddress ?? { label: "Home", line1: "1 Test Street", city: "Riyadh", country: "SA" },
    notes: extra.notes,
    items: { create: lines.map((line) => ({
      sellerId: line.seller.id, productId: line.seller.productId, sku: line.seller.sku, nameEn: line.seller.sku, nameAr: line.seller.sku,
      quantity: 1, unitPrice: 100, vatAmount: 0, total: 100, status: line.status ?? "CONFIRMED",
    })) },
  } });
  orders.push(order.id);
  return order.id;
}

async function render(sellerId: string, orderId: string) {
  session.sellerId = sellerId;
  const page = await SellerOrderDetailPage({ params: Promise.resolve({ id: orderId }) });
  return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{page}</NextIntlClientProvider>);
}

run("seller order detail page", () => {
  beforeAll(async () => {
    buyerId = (await db.user.create({ data: { email: `${stamp}-buyer@example.test`, firstName: "Page", lastName: "Buyer", role: "CONSUMER", status: "ACTIVE" } })).id;
    users.push(buyerId);
    categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
  });
  beforeEach(() => vi.stubGlobal("React", React));
  afterAll(async () => {
    await db.order.deleteMany({ where: { id: { in: orders } } });
    await db.product.deleteMany({ where: { id: { in: products } } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.sellerProfile.deleteMany({ where: { id: { in: sellers } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  });

  it("offers tracking for shipped lines that have no shipment, and stops once one exists", async () => {
    const seller = await makeSeller();
    const order = await makeOrder([{ seller, status: "SHIPPED" }]);
    const html = await render(seller.id, order);
    expect(html).toContain('name="trackingNumber"');
    expect(html).toContain(en.sellerOps.shipments.create.lateHeading);
    await db.shipment.create({ data: { shipmentNumber: `${stamp}-shipment`, orderId: order, sellerId: seller.id, trackingNumber: "T-1" } });
    expect(await render(seller.id, order)).not.toContain('name="trackingNumber"');
    await db.shipment.deleteMany({ where: { orderId: order } });
  });

  it("labels the order with this seller's own progress, as the order list does", async () => {
    const seller = await makeSeller();
    const other = await makeSeller();
    const order = await makeOrder([{ seller, status: "SHIPPED" }, { seller: other }]);
    const html = await render(seller.id, order);
    expect(html.match(new RegExp(`${en.sellerOps.orderDetail.orderStatusLabel}</span>([^<]*)<`))?.[1]).toBe("Shipped");
  });

  it("still offers tracking when one of the seller's shipped lines has been returned", async () => {
    const seller = await makeSeller();
    const order = await makeOrder([{ seller, status: "RETURNED" }, { seller, status: "SHIPPED" }]);
    expect(await render(seller.id, order)).toContain(en.sellerOps.shipments.create.lateHeading);
  });

  it("shows the delivery address and order notes, without other sellers' lines", async () => {
    const seller = await makeSeller();
    const other = await makeSeller();
    const order = await makeOrder([{ seller }, { seller: other }], {
      notes: "Call the site gate before arrival",
      shippingAddress: { label: "Warehouse 4", line1: "12 Industrial Road", line2: "Gate C", city: "Jubail", country: "SA", postalCode: "35718" },
    });
    const html = await render(seller.id, order);
    for (const value of ["Warehouse 4", "12 Industrial Road", "Gate C", "Jubail", "35718", "Call the site gate before arrival"]) {
      expect(html).toContain(value);
    }
    // The notes are not always the buyer's words (a quote order carries the quote's).
    expect(html).toContain("Order notes");
    expect(html).toContain(seller.sku);
    expect(html).not.toContain(other.sku);
  });

  it.each(["PENDING_PAYMENT", "CANCELLED", "own lines cancelled"] as const)(
    "keeps the buyer's address and notes back when the order is not released to the seller (%s)",
    async (state) => {
      const seller = await makeSeller();
      const other = await makeSeller();
      const lines = state === "own lines cancelled" ? [{ seller, status: "CANCELLED" as const }, { seller: other }] : [{ seller }];
      const order = await makeOrder(lines, {
        notes: "Call the site gate before arrival",
        shippingAddress: { label: "Warehouse 4", line1: "12 Industrial Road", city: "Jubail", country: "SA" },
        status: state === "own lines cancelled" ? undefined : state,
      });
      const html = await render(seller.id, order);
      for (const value of ["Warehouse 4", "12 Industrial Road", "Jubail", "Call the site gate before arrival"]) {
        expect(html).not.toContain(value);
      }
      expect(html).toContain(en.sellerOps.orderDetail.delivery.notReleased);
    },
  );

  it("shows nothing about an order that holds none of the seller's lines", async () => {
    const seller = await makeSeller();
    const other = await makeSeller();
    const order = await makeOrder([{ seller: other }], { notes: "Private note" });
    await expect(render(seller.id, order)).rejects.toThrow("NOT_FOUND");
  });
});
