import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import en from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({ order: vi.fn(), documents: vi.fn(), locale: "en" }));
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
vi.mock("@avenick/database", () => ({ db: { order: { findFirst: mocks.order } }, listBuyerDocuments: mocks.documents }));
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

beforeEach(() => {
  mocks.order.mockResolvedValue(order);
  mocks.documents.mockReset().mockResolvedValue([]);
});

const document = {
  id: "document-1", taxInvoiceId: "invoice-1", number: "SBX-INV-000001", kind: "INVOICE",
  total: "115.00", currency: "SAR", issuedAt: new Date(), isTest: true,
};
const note = { ...document, id: "document-2", number: "SBX-CRN-000001", kind: "CREDIT_NOTE", total: "23.00" };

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

it("links each invoice and credit note on the order, and marks test documents", async () => {
  mocks.documents.mockResolvedValue([document, note]);

  const html = await render("en");

  expect(mocks.documents).toHaveBeenCalledWith({ userId: "buyer", companyId: null }, { id: order.id });
  for (const id of ["document-1", "document-2"]) {
    expect(html).toContain(`href="/invoices/invoice-1/print?document=${id}"`);
    expect(html).toContain(`href="/api/invoices/invoice-1/xml?document=${id}"`);
  }
  expect(html).toContain("SBX-CRN-000001");
  expect(html).toContain(en.einvoicing.creditNote);
  expect(html.split(en.einvoicing.test).length - 1).toBe(2);
  expect(await render("ar")).toContain(ar.einvoicing.test);
});

it("keeps saying e-invoicing is not connected until a real document is listed", async () => {
  mocks.order.mockResolvedValue({ ...order, taxInvoices: [{ id: "invoice-1", invoiceNo: "SBX-INV-000001" }, { id: "old", invoiceNo: "OLD-7" }] });
  mocks.documents.mockResolvedValue([document]);
  const testing = await render("en");
  expect(testing).toContain(en.einvoicing.notConnected);
  expect(testing).toContain("OLD-7");
  // A listed document is not repeated as an unconnected reference.
  expect(testing.split("SBX-INV-000001</").length - 1).toBe(1);

  mocks.documents.mockResolvedValue([{ ...document, number: "INV-000001", isTest: false }]);
  const live = await render("en");
  expect(live).not.toContain(en.einvoicing.notConnected);
  expect(live).not.toContain(en.einvoicing.test);
});
