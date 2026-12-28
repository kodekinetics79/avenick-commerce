import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.stubGlobal("React", React);
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/auth-instance", () => ({ auth: async () => ({ user: { id: "buyer" } }) }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: async () => null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "ar" }) }) }));
vi.mock("@/lib/backend", () => ({ cookieHeaderFromStore: () => "", fetchBackendJsonWithCookies: async () => ({ myReturns: [], eligibleOrders: [{ id: "order", orderNumber: "AUDIT", currency: "AED", total: 105, createdAt: new Date(), items: [{ id: "item", quantity: 5, remainingQuantity: 4, nameEn: "Audit valve", nameAr: "صمام تجريبي", total: 105 }] }] }) }));
vi.mock("./actions", () => ({ createReturnRequest: vi.fn() }));
import ReturnsPage from "./page";
it("shows the Arabic stored item name in the return order selector", async () => {
  expect(renderToStaticMarkup(await ReturnsPage({}))).toContain("صمام تجريبي");
});

it("shows only the remaining quantity in the return selection summary", async () => {
  const html = renderToStaticMarkup(await ReturnsPage({}));
  expect(html).toContain("4×");
  expect(html).not.toContain("5×");
});
