import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const row = (id: string, resaleable: boolean, lines: number) => ({
  id, returnNumber: id, status: "RECEIVED", reason: "Damaged", resolution: null,
  createdAt: new Date("2026-01-05"), refundAmount: 105, resaleable, _count: { items: lines },
  seller: { businessNameEn: "Seller" },
  order: { id: "order-a", orderNumber: "ORD-1", total: 315, currency: "AED", user: { firstName: "A", lastName: "B", email: "a@b.invalid" } },
});

vi.mock("@/lib/auth", () => ({ requireAdminSession: async () => ({}) }));
vi.mock("@/components/layout/admin-layout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@avenick/database", () => ({
  ReturnStatus: { REQUESTED: "REQUESTED", APPROVED: "APPROVED", IN_TRANSIT: "IN_TRANSIT", RECEIVED: "RECEIVED", REFUNDED: "REFUNDED", REJECTED: "REJECTED" },
  getAdminReturns: async () => ({
    returns: [row("RET-1", true, 2), row("RET-2", false, 0)],
    total: 2,
    statusCounts: [{ status: "RECEIVED", _count: { _all: 2 } }],
  }),
}));
vi.mock("@/components/console/chrome", () => ({ FilterTabs: () => null, Pager: () => null, queryHref: () => "/disputes" }));
vi.mock("../return-actions", () => ({
  ReturnActions: (props: { returnId: string; resaleable: boolean; itemised: boolean }) => (
    <button data-return={props.returnId} data-resaleable={String(props.resaleable)} data-itemised={String(props.itemised)}>actions</button>
  ),
}));
import Page from "../page";

describe("admin disputes screen", () => {
  it("tells the refund decision whether the goods are sellable and whether lines are recorded", async () => {
    vi.stubGlobal("React", React);
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('data-return="RET-1" data-resaleable="true" data-itemised="true"');
    expect(html).toContain('data-return="RET-2" data-resaleable="false" data-itemised="false"');
  });
});
