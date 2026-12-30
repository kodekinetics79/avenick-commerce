import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({ create: vi.fn(), reply: vi.fn(), list: vi.fn() }));
vi.mock("@avenick/database", () => ({
  createSellerSupportTicket: mocks.create,
  replyToSellerSupportTicket: mocks.reply,
  listSellerSupportTickets: mocks.list,
}));
vi.mock("@/lib/auth", () => ({
  requireSellerActionPermission: async () => ({ seller: { id: "seller-a" }, userId: "actor-a" }),
  requireSellerPermission: async () => ({
    seller: { id: "seller-a", businessNameEn: "Seller A", tier: "BASIC" },
    membership: { permissions: ["support.view"] },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(url), { digest: "NEXT_REDIRECT" });
  },
}));
vi.mock("@avenick/auth/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }),
  RATE_LIMITS: { sellerSupportWrite: {} },
}));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("next-intl/server", async () => {
  const actual = await vi.importActual<typeof import("next-intl/server")>("next-intl/server");
  const { createTranslator } = await import("next-intl");
  return {
    ...actual,
    getLocale: async () => "en",
    getTranslations: async (namespace: "sellerRelations") =>
      createTranslator({ locale: "en", messages: en, namespace }),
  };
});
vi.mock("../tickets/support-form", () => ({
  SupportTicketForm: () => null,
  SupportReplyForm: () => null,
}));
import { createSupportTicketAction, replySupportTicketAction } from "../actions";
import TicketsPage from "../tickets/page";
import ContactAdminPage from "../contact/page";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
});
describe("Task 5 support recovery and conversation", () => {
  it.each(["create", "reply"])(
    "does not expose internal errors containing not found during %s",
    async (kind) => {
      const internal = "Database host private-db.internal not found; connection secret";
      mocks.create.mockRejectedValue(new Error(internal));
      mocks.reply.mockRejectedValue(new Error(internal));
      const form = new FormData();
      form.set("subject", "Help");
      form.set("description", "Details");
      form.set("body", "Reply");
      const error = await (
        kind === "create"
          ? createSupportTicketAction(form)
          : replySupportTicketAction("ticket-a", form)
      ).catch((value) => value);
      const url = new URL(error.message, "https://seller.test");
      expect(url.searchParams.get("supportError")).not.toContain("private-db.internal");
      expect(url.searchParams.get("supportError")).toContain("Support could not save");
    },
  );
  it("renders the first real reply on a legacy ticket with no synthetic opening message", async () => {
    mocks.list.mockResolvedValue({
      total: 1,
      open: 1,
      tickets: [
        {
          id: "ticket-a",
          ticketNumber: "SUP-A",
          subject: "Legacy request",
          description: "Original description",
          status: "OPEN",
          priority: "NORMAL",
          createdAt: new Date("2026-01-01"),
          orderRef: null,
          replyTotal: 1,
          replies: [{ id: "reply-a", body: "Platform answer visible", authorRole: "PLATFORM" }],
        },
      ],
    });
    const html = renderToStaticMarkup(await TicketsPage({}));
    expect(html).toContain("Platform answer visible");
  });
  it("labels a buyer's reply as the customer's, not the seller's", async () => {
    mocks.list.mockResolvedValue({
      total: 1,
      open: 1,
      tickets: [
        {
          id: "ticket-b",
          ticketNumber: "SUP-B",
          subject: "Order question",
          description: "Original description",
          status: "OPEN",
          priority: "NORMAL",
          createdAt: new Date("2026-01-01"),
          orderRef: null,
          replyTotal: 1,
          replies: [{ id: "reply-b", body: "Still waiting", authorRole: "CUSTOMER" }],
        },
      ],
    });
    const html = renderToStaticMarkup(await TicketsPage({}));
    expect(html).toContain(`>${en.sellerRelations.support.customer}:</span>`);
    expect(html).not.toContain(`>${en.sellerRelations.support.seller}:</span>`);
  });
  it("states the available support ticket channel on the contact page", async () => {
    const html = renderToStaticMarkup(await ContactAdminPage());
    expect(html).toContain('href="/support/tickets"');
    expect(html).not.toContain("not connected");
    expect(html).not.toContain("accept a message and drop it");
  });
});
