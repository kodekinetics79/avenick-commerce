import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import en from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({ order: vi.fn(), locale: "en" }));
vi.stubGlobal("React", React);
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/auth-instance", () => ({ auth: async () => ({ user: { id: "buyer" }, authAt: 1 }) }));
vi.mock("@/lib/durable-session", () => ({ hasDurableCustomerSession: async () => true }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: async () => null }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("LOGIN_REDIRECT"); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => mocks.locale,
  getTranslations: async () => createTranslator({ locale: mocks.locale, messages: mocks.locale === "ar" ? ar : en }),
}));
vi.mock("@avenick/database", () => ({ db: { order: { findFirst: mocks.order } } }));
import OrderDetailPage from "@/app/orders/[id]/page";

const order = {
  id: "cmyaudit000000000000000001", orderNumber: "SHIP-ORDER", type: "B2C", status: "SHIPPED",
  createdAt: new Date(), shippingAddress: {}, subtotal: 100, vatAmount: 5, discountAmount: 0,
  shippingAmount: 0, total: 105, currency: "SAR", paymentStatus: "PAID", purchaseOrderId: null,
  company: null, items: [], statusHistory: [], taxInvoices: [],
  shipments: [{ id: "shipment", status: "PICKED_UP", carrier: "Aramex", trackingNumber: "TRK-778" }],
};
const render = async (locale: string) => {
  mocks.locale = locale;
  return renderToStaticMarkup(await OrderDetailPage({ params: Promise.resolve({ id: order.id }) }));
};

beforeEach(() => mocks.order.mockResolvedValue(order));

it("shows the buyer the carrier, tracking number and shipment status", async () => {
  const html = await render("en");
  expect(mocks.order.mock.calls[0]![0].include.shipments.select).toMatchObject({ status: true, carrier: true, trackingNumber: true });
  expect(html).toContain("Aramex");
  expect(html).toContain("TRK-778");
  expect(html).toContain("Picked up");
});

it("shows the shipment status in Arabic", async () => {
  expect(await render("ar")).toContain("استلمتها شركة الشحن");
});

it("offers a return as soon as one line is delivered, but not on a cancelled order", async () => {
  const line = { id: "line", nameEn: "Valve", nameAr: "صمام", sku: "V-1", quantity: 1, unitPrice: 100, total: 105, status: "DELIVERED" };
  mocks.order.mockResolvedValue({ ...order, items: [line, { ...line, id: "other", status: "SHIPPED" }] });
  expect(await render("en")).toContain('href="/returns"');
  mocks.order.mockResolvedValue({ ...order, items: [{ ...line, status: "SHIPPED" }] });
  expect(await render("en")).not.toContain('href="/returns"');
  mocks.order.mockResolvedValue({ ...order, status: "CANCELLED", items: [line] });
  expect(await render("en")).not.toContain('href="/returns"');
});
