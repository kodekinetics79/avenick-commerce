/** Which carrier fields the list offers to fill in. The data is a fixture; the message file is real. */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";

const state = vi.hoisted(() => ({ shipment: {} as Record<string, unknown> }));
vi.stubGlobal("React", React);
afterAll(() => vi.unstubAllGlobals());
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "sellerOps") => createTranslator({ locale: "en", messages: en, namespace }),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/lib/auth", () => ({
  requireSellerAnyPermission: async () => ({ seller: { id: "s1", businessNameEn: "Acme", tier: "STANDARD" }, membership: { permissions: ["*"] } }),
}));
vi.mock("@/components/layout/seller-layout", () => ({ SellerLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("../actions", () => ({ advanceShipment: vi.fn(), updateShipmentDetails: vi.fn() }));
vi.mock("@avenick/database", () => ({
  canAdvanceShipment: () => true,
  db: { shipment: { findMany: async () => [{
    id: "sh1", shipmentNumber: "SHP-1", status: "PENDING", carrier: null, trackingNumber: null, shippedAt: null,
    updatedAt: new Date("2026-12-20T00:00:00Z"), events: [],
    order: { orderNumber: "O-1", status: "SHIPPED", items: [{ status: "SHIPPED" }] }, ...state.shipment,
  }] } },
}));

import ShipmentsPage from "../page";

const render = async () =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {await ShipmentsPage({ searchParams: Promise.resolve({}) })}
    </NextIntlClientProvider>,
  );
const input = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0];

beforeEach(() => { state.shipment = {}; });

it("offers both fields before pickup", async () => {
  state.shipment = { carrier: "Carrier" };
  const html = await render();
  expect(html).toContain(en.sellerOps.shipments.create.edit);
  expect(input(html, "carrier")).not.toMatch(/readonly/i);
});

it.each(["PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY"])("offers only the missing tracking number once %s", async (status) => {
  state.shipment = { status, carrier: "Carrier" };
  const html = await render();
  expect(html).toContain(en.sellerOps.shipments.create.addMissing);
  expect(input(html, "carrier")).toMatch(/readonly/i);
  expect(input(html, "trackingNumber")).not.toMatch(/readonly/i);
});

it.each([
  ["on the way with both recorded", { status: "IN_TRANSIT", carrier: "Carrier", trackingNumber: "T-1" }],
  ["delivered", { status: "DELIVERED", carrier: "Carrier" }],
])("offers no edit for a shipment %s", async (_, shipment) => {
  state.shipment = shipment;
  expect(input(await render(), "trackingNumber")).toBeUndefined();
});

it("still offers the missing tracking number when another of the seller's lines was returned", async () => {
  state.shipment = { status: "IN_TRANSIT", carrier: "Carrier", order: { orderNumber: "O-1", status: "DELIVERED", items: [{ status: "DELIVERED" }, { status: "RETURNED" }] } };
  expect(input(await render(), "trackingNumber")).toBeDefined();
});

it("offers no edit once every line of the seller was returned", async () => {
  state.shipment = { status: "IN_TRANSIT", carrier: "Carrier", order: { orderNumber: "O-1", status: "DELIVERED", items: [{ status: "RETURNED" }] } };
  expect(input(await render(), "trackingNumber")).toBeUndefined();
});
