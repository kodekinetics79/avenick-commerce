import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), locale: "en", permissions: ["*"] as string[] }));
vi.mock("@/lib/auth", () => ({ requireSellerAnyPermission: async () => ({
  seller: { id: "seller-a", businessNameEn: "Seller", tier: "STANDARD" },
  membership: { permissions: mocks.permissions },
}) }));
vi.mock("@/components/layout/seller-layout", () => ({ SellerLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@avenick/database", () => ({ db: { returnRequest: { findMany: mocks.findMany } } }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => false }),
  getLocale: async () => mocks.locale,
}));
vi.mock("../actions", () => ({ setReturnStatus: async () => {} }));
import Page from "../page";

const received = {
  id: "return-a", returnNumber: "RET-1", status: "RECEIVED", reason: "Damaged",
  createdAt: new Date("2026-01-05"), refundAmount: 1105.5,
  order: { orderNumber: "ORD-1", currency: "AED", user: { firstName: "A", lastName: "B" }, company: null },
  items: [
    { id: "line-1", quantity: 2, orderItem: { nameEn: "Steel bolt", nameAr: "برغي فولاذي" } },
    { id: "line-2", quantity: 7, orderItem: { nameEn: "Washer", nameAr: "حلقة" } },
  ],
};

async function markup(returns: unknown[] = [received]) {
  vi.stubGlobal("React", React);
  mocks.findMany.mockResolvedValue(returns);
  return renderToStaticMarkup(await Page({}));
}

beforeEach(() => { mocks.locale = "en"; mocks.permissions = ["*"]; });

describe("seller returns screen", () => {
  it("shows what is coming back, how many and how much", async () => {
    const html = await markup();
    expect(html).toContain("Steel bolt × 2");
    expect(html).toContain("Washer × 7");
    expect(html).toContain("1,105.50");
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { sellerId: "seller-a" } }));
  });

  it("names the items in Arabic on an Arabic desk", async () => {
    mocks.locale = "ar";
    expect(await markup()).toContain("برغي فولاذي × 2");
  });

  it("ends the seller's part at goods received and says finance confirms the refund", async () => {
    const html = await markup();
    expect(html).not.toContain("refundReference");
    expect(html).not.toContain("returns.refund<");
    expect(html).toContain("returns.awaitingRefund");
  });

  it.each(["APPROVED", "IN_TRANSIT"])("asks, unticked, whether the goods can be sold again when a %s return is marked received", async (status) => {
    const html = await markup([{ ...received, status }]);
    const box = html.match(/<input[^>]*name="resaleable"[^>]*>/)?.[0];
    expect(box).toContain('type="checkbox"');
    expect(box).not.toMatch(/checked/);
    expect(html).toContain("returns.resaleable");
  });

  it("says so when a return carries no line or amount detail", async () => {
    const html = await markup([{ ...received, status: "REQUESTED", refundAmount: null, items: [] }]);
    expect(html).toContain("returns.notItemised");
    expect(html).toContain("returns.amountNotSet");
  });
});

describe("what happened to the stock", () => {
  const row = (status: string, resaleable: boolean, items = received.items) =>
    markup([{ ...received, status, resaleable, items }]);
  const inventoryLink = /<a[^>]*href="\/inventory"/;

  it.each([["RECEIVED", "returns.willRestock"], ["REFUNDED", "returns.restocked"]])("says a sellable %s return goes back", async (status, note) => {
    const html = await row(status, true);
    expect(html).toContain(note);
    expect(html).not.toMatch(inventoryLink);
  });

  it.each([["RECEIVED", "returns.wontRestock"], ["REFUNDED", "returns.notRestocked"]])("points an unticked %s return at the inventory page", async (status, note) => {
    const html = await row(status, false);
    expect(html).toContain(note);
    expect(html).toMatch(inventoryLink);
  });

  // Without inventory.manage there is no "Adjust stock" button to send them to.
  it.each([[["returns.manage"]], [["returns.manage", "inventory.view"]]])("offers no inventory link to someone who cannot adjust stock (%j)", async (permissions) => {
    mocks.permissions = permissions;
    const html = await row("RECEIVED", false);
    expect(html).toContain("returns.wontRestock");
    expect(html).not.toMatch(inventoryLink);
  });

  it("does not promise a restock when the return has no lines", async () => {
    const html = await row("REFUNDED", true, []);
    expect(html).toContain("returns.stockUnknown");
    expect(html).not.toContain("returns.restocked");
    expect(html).toMatch(inventoryLink);
  });
});
