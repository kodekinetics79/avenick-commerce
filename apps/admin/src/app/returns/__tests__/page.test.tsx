import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const received = {
  id: "return-a", returnNumber: "RET-1", status: "RECEIVED", reason: "Damaged", resolution: null,
  createdAt: new Date("2026-01-05"), refundAmount: 105, resaleable: true,
  seller: { businessNameEn: "Seller" },
  order: { id: "order-a", orderNumber: "ORD-1", total: 315, currency: "AED", user: { firstName: "A", lastName: "B", email: "a@b.invalid" }, company: null },
  items: [
    { id: "line-1", quantity: 2, orderItem: { nameEn: "Steel bolt", nameAr: "مسمار فولاذي" } },
    { id: "line-2", quantity: 7, orderItem: { nameEn: "Washer", nameAr: "" } },
  ],
};

vi.mock("@/lib/auth", () => ({ requireAdminSession: async () => ({}) }));
vi.mock("@/components/layout/admin-layout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@avenick/database", () => ({
  ReturnStatus: { REQUESTED: "REQUESTED", APPROVED: "APPROVED", IN_TRANSIT: "IN_TRANSIT", RECEIVED: "RECEIVED", REFUNDED: "REFUNDED", REJECTED: "REJECTED" },
  db: {
    returnRequest: {
      findMany: async () => [received],
      groupBy: async () => [{ status: "RECEIVED", _count: { _all: 1 } }],
      aggregate: async () => ({ _sum: { refundAmount: null } }),
    },
    order: { groupBy: async () => [] },
  },
}));
const state = vi.hoisted(() => ({ locale: "en" }));
vi.mock("next-intl/server", () => ({ getLocale: async () => state.locale, getTranslations: async () => Object.assign((key: string) => key, { rich: (key: string) => key }) }));
vi.mock("@/app/finance/money-figures", () => ({ CountStat: () => null }));
vi.mock("@/components/console/chrome", () => ({ FilterTabs: () => null }));
vi.mock("../../disputes/return-actions", () => ({ ReturnActions: (props: { status: string; resaleable: boolean; itemised: boolean }) => <button data-status={props.status} data-resaleable={String(props.resaleable)} data-itemised={String(props.itemised)}>actions</button> }));
import Page from "../page";

describe("admin returns screen", () => {
  it("lists every returned line and quantity beside the refund decision", async () => {
    vi.stubGlobal("React", React);
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    // Text on the screen, not a hover title: every line has to be readable.
    const text = html.replace(/<[^>]*>/g, "");
    expect(text).toContain("Steel bolt × 2");
    expect(text).toContain("Washer × 7");
    expect(html).toContain('data-status="RECEIVED" data-resaleable="true" data-itemised="true"');
  });
  it("names returned items in Arabic for an Arabic admin, and in English where there is no Arabic name", async () => {
    vi.stubGlobal("React", React);
    state.locale = "ar";
    const text = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })).replace(/<[^>]*>/g, "");
    state.locale = "en";
    expect(text).toContain("مسمار فولاذي × 2");
    expect(text).toContain("Washer × 7");
  });
});

it("is not badged as example data in the console navigation: it reads the live register", async () => {
  const { NON_OPERATIONAL } = await vi.importActual<typeof import("@/components/layout/admin-layout")>("@/components/layout/admin-layout");
  expect(NON_OPERATIONAL["/returns"]).toBeUndefined();
});
