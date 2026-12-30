import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({ threads: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireSellerPermission: async () => ({
    seller: { id: "seller", businessNameEn: "Supplier", tier: "STANDARD" },
    membership: { permissions: ["rfqs.view"] },
    userRole: "SELLER_STAFF",
  }),
}));
vi.mock("@avenick/database", () => ({
  listSellerThreads: mocks.threads,
  countSellerUnreadMessages: async () => 0,
  listSellerRfqInvitations: async () => [],
  countSellerRfqInvitations: async () => 0,
  sellerInvitationPosture: () => "open",
  SELLER_INVITED_RFQ_LIMIT: 100,
  SELLER_MESSAGING_PERMISSION: "rfqs.view",
  THREAD_INBOX_LIMIT: 50,
}));
vi.mock("@/components/layout/seller-layout", () => ({ SellerLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/ai-assist", () => ({ AiAssist: () => null }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: messages } = await import("../../../../messages/en.json");
  return { getTranslations: async (namespace: "sellerRelations") => createTranslator({ locale: "en", messages, namespace }) };
});
import MessagesPage from "../page";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

it("says plainly that direct messages are not available instead of showing an inbox that cannot fill", async () => {
  mocks.threads.mockResolvedValue([]);
  const html = renderToStaticMarkup(await MessagesPage());
  expect(html).toContain("Direct messages between buyers and suppliers are not available");
  expect(html).toContain(en.sellerRelations.inbox.empty.headline);
  expect(html).not.toMatch(/Message threads|opened a conversation|opened with you/);
});
