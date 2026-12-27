import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";

const mocks = vi.hoisted(() => ({ context: vi.fn(), tickets: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireSellerPermission: mocks.context,
  requireSellerAnyPermission: mocks.context,
}));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@avenick/database", () => ({ listSellerSupportTickets: mocks.tickets }));
vi.mock("next-intl/server", async () => {
  const actual = await vi.importActual<typeof import("next-intl/server")>("next-intl/server");
  return {
    ...actual,
    getLocale: async () => "ar",
    getTranslations: async (namespace: "sellerRelations") => {
      const { createTranslator } = await import("next-intl");
      return createTranslator({ locale: "ar", messages: ar, namespace });
    },
  };
});
import TicketsPage from "../tickets/page";
import ContactPage from "../contact/page";
const seller = {
  id: "seller",
  businessNameEn: "Supplier",
  businessNameAr: "مورّد",
  tier: "STANDARD",
  status: "ACTIVE",
};
beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.context.mockResolvedValue({
    seller,
    membership: { permissions: ["support.view", "support.manage"] },
  });
  mocks.tickets.mockResolvedValue({ tickets: [], total: 0, open: 0 });
});
async function render(node: React.ReactNode) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="ar" messages={ar} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
}
afterEach(() => vi.unstubAllGlobals());

describe("Task 8 Seller-owned support localization", () => {
  it("renders the contact channel in Arabic without hardcoded English copy", async () => {
    const html = await render(await ContactPage());
    expect(html).toContain(ar.sellerRelations.supportContact.title);
    expect(html).not.toMatch(/>Contact admin<|>View your support tickets</);
  });
  it("renders an empty ticket register in Arabic with translated status and metric labels", async () => {
    mocks.context.mockResolvedValue({ seller, membership: { permissions: ["support.view"] } });
    const html = await render(await TicketsPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain(ar.sellerRelations.support.title);
    expect(html).toContain(ar.sellerRelations.support.waiting);
    expect(html).toContain(ar.sellerRelations.support.emptyHeadline);
    expect(html).toContain(">التواصل مع الإدارة</a>");
    expect(html).not.toMatch(
      />Support tickets<|>Waiting on the platform<|>No support ticket has been raised/,
    );
  });
  it("renders populated ticket status, priority and localized UTC date in Arabic", async () => {
    mocks.tickets.mockResolvedValue({
      tickets: [
        {
          id: "t1",
          ticketNumber: "SUP-1",
          subject: "طلب",
          description: null,
          status: "OPEN",
          priority: "HIGH",
          orderRef: "ORD-1",
          createdAt: new Date("2026-01-02T00:00:00Z"),
          replyTotal: 0,
          replies: [],
        },
      ],
      total: 1,
      open: 1,
    });
    const html = await render(await TicketsPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain(ar.sellerRelations.support.status.OPEN);
    expect(html).toContain(ar.sellerRelations.support.priority.HIGH);
    expect(html.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))).toMatch(
      /2\s+يناير/,
    );
    expect(html).not.toMatch(/>Open<|>High priority<|>raised</);
  });
});
