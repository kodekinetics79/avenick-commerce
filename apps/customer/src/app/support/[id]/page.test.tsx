import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

const mocks = vi.hoisted(() => ({ ticket: vi.fn(), withheld: vi.fn(), locale: "en" }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => mocks.locale,
  getTranslations: async (namespace: string) => (key: string) => `${namespace}.${key}` === "supportVisibility.supplier"
    ? messages[mocks.locale as "en" | "ar"].supportVisibility.supplier
    : `${namespace}.${key}` === "supportVisibility.platformOnly"
      ? messages[mocks.locale as "en" | "ar"].supportVisibility.platformOnly
      : key,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@avenick/database", () => ({ getBuyerSupportTicket: mocks.ticket, listWithheldSupportTicketIds: mocks.withheld }));
vi.mock("@/lib/signed-in-buyer", () => ({ signedInBuyerId: async () => "buyer" }));
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/b2b/validated-form", () => ({ ValidatedForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form> }));
vi.mock("./actions", () => ({ replyTicket: vi.fn() }));

import Page from "./page";

const messages = { en, ar } as const;
const ticket = (sellerId: string | null, storeRecord = false) => ({
  id: "cm0000000000000000000000a", ticketNumber: "TKT-1", subject: "s", description: "d", status: "OPEN",
  sellerId, storeRecord, canReply: !storeRecord, replies: [], createdAt: new Date("2026-12-01T00:00:00Z"),
});
const render = async () => renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "cm0000000000000000000000a" }) })).replaceAll("&#x27;", "'");

beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("React", React); mocks.locale = "en"; mocks.withheld.mockResolvedValue([]); });
afterEach(() => vi.unstubAllGlobals());

it.each(["en", "ar"] as const)("tells the buyer in %s that the supplier reads the ticket before they reply", async (locale) => {
  mocks.locale = locale;
  mocks.ticket.mockResolvedValue(ticket("seller"));
  expect(await render()).toContain(messages[locale].supportVisibility.supplier);
});

it.each([
  ["no supplier is attached", null, []],
  ["the order has more than one supplier", "seller", ["cm0000000000000000000000a"]],
] as const)("says only the platform team reads it when %s", async (_why, sellerId, withheld) => {
  mocks.ticket.mockResolvedValue(ticket(sellerId));
  mocks.withheld.mockResolvedValue(withheld);
  const html = await render();
  expect(html).toContain(en.supportVisibility.platformOnly);
  expect(html).not.toContain(en.supportVisibility.supplier);
});

it("adds no buyer visibility line to a store's own record", async () => {
  mocks.ticket.mockResolvedValue(ticket("seller", true));
  const html = await render();
  expect(html).not.toContain(en.supportVisibility.supplier);
  expect(html).not.toContain(en.supportVisibility.platformOnly);
});
