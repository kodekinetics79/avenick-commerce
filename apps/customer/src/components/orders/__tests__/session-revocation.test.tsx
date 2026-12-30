import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), orders: vi.fn(), order: vi.fn(), locale: vi.fn() }));
vi.stubGlobal("React", React);
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/auth-instance", () => ({ auth: async () => ({ user: { id: "buyer" }, authAt: 1 }) }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: async () => null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: mocks.locale() }) }) }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("LOGIN_REDIRECT"); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next-intl/server", () => ({ getLocale: async () => "en", getTranslations: async () => Object.assign((key: string) => key, { has: () => false }) }));
vi.mock("@avenick/database", () => ({ db: { user: { findUnique: mocks.user }, order: { findMany: mocks.orders, findFirst: mocks.order } } }));
import { OrderHistoryPage } from "../order-history-page";
import OrderDetailPage from "@/app/orders/[id]/page";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.locale.mockReturnValue("en");
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: new Date(2000) });
  mocks.orders.mockResolvedValue([]);
  mocks.order.mockResolvedValue(null);
});
it("redirects revoked personal history sessions before reading orders", async () => {
  await expect(OrderHistoryPage({ searchParams: Promise.resolve({}), scope: "individual" })).rejects.toThrow("LOGIN_REDIRECT");
  expect(mocks.orders).not.toHaveBeenCalled();
});
it("refuses revoked detail sessions before reading an order", async () => {
  await expect(OrderDetailPage({ params: Promise.resolve({ id: "cmyaudit000000000000000001" }) })).rejects.toThrow("NOT_FOUND");
  expect(mocks.order).not.toHaveBeenCalled();
});
it("offers issued tax invoices and their credit notes on the order detail", async () => {
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  mocks.order.mockResolvedValue({
    id: "cmyaudit000000000000000001", orderNumber: "AUDIT-ORDER", type: "B2C", status: "DELIVERED",
    createdAt: new Date(), shippingAddress: {}, subtotal: 100, vatAmount: 5, discountAmount: 0,
    shippingAmount: 0, total: 105, currency: "AED", paymentStatus: "PAID", purchaseOrderId: null,
    company: null, items: [], statusHistory: [], taxInvoices: [{ id: "invoice", invoiceNo: "AUDIT-INVOICE-001", creditNotes: [{ id: "note", creditNoteNo: "AUDIT-CN-001" }] }],
  });
  const result = await OrderDetailPage({ params: Promise.resolve({ id: "cmyaudit000000000000000001" }) });
  const html = renderToStaticMarkup(result);
  expect(html).toContain('href="/api/invoices/invoice/xml"');
  expect(html).toContain("AUDIT-INVOICE-001");
  expect(html).toContain('href="/api/credit-notes/note/xml"');
  expect(mocks.order.mock.calls[0]![0].include.taxInvoices.where).toEqual({ issuedAt: { not: null }, submissionStatus: { not: "REJECTED" } });
});

it.each([["ar", "صمام تجريبي", "صمام تجريبي"], ["en", "صمام تجريبي", "Audit valve"], ["ar", "", "Audit valve"]])("uses the stored item name for history locale %s", async (locale, nameAr, expected) => {
  mocks.locale.mockReturnValue(locale);
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  mocks.orders.mockResolvedValue([{ id: "order", orderNumber: "AUDIT-LOCALE", type: "B2C", status: "DELIVERED", createdAt: new Date(), total: 105, currency: "AED", statusHistory: [], items: [{ nameEn: "Audit valve", nameAr, quantity: 1 }] }]);
  const result = await OrderHistoryPage({ searchParams: Promise.resolve({}), scope: "individual" });
  expect(renderToStaticMarkup(result)).toContain(expected);
});
