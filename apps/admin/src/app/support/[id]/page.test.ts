import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ locale: "en", auth: vi.fn(), ticket: vi.fn(), withheld: vi.fn() }));
vi.stubGlobal("React", React);
vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.auth }));
vi.mock("@avenick/database", () => ({ getSupportTicket: mocks.ticket, listWithheldSupportTicketIds: mocks.withheld }));
vi.mock("@/components/layout/admin-layout", () => ({ AdminLayout: "main" }));
vi.mock("../actions", () => ({ replyToSupportTicket: vi.fn(), setTicketStatus: vi.fn() }));
vi.mock("@avenick/ui", () => ({ Button: "button", CellGrid: "div", Dateline: "p", Eyebrow: "p", FieldWell: "div", PageHeader: "header", Stat: "div", StatusPill: "span", Surface: "section", Textarea: "textarea" }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: english } = await import("../../../../messages/en.json");
  const { default: arabic } = await import("../../../../messages/ar.json");
  return { getLocale: async () => mocks.locale, getTranslations: async (namespace: string) => createTranslator({ locale: mocks.locale, messages: mocks.locale === "ar" ? arabic : english, namespace: namespace as keyof typeof english }) };
});
vi.mock("next/link", () => ({ default: "a" }));
import Page from "./page";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.ticket.mockResolvedValue({ id: "ticket", ticketNumber: "T-1", subject: "Customer help", description: "Help", status: "OPEN", priority: "NORMAL", category: "OTHER", orderRef: null, createdAt: new Date(), updatedAt: new Date(), user: { firstName: "Buyer", lastName: "One", email: "buyer@example.test", role: "CONSUMER" }, replies: [] });
});
describe("support reply feedback", () => {
  it("displays the persisted reply acknowledgement for customer and seller conversations", async () => {
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "ticket" }), searchParams: Promise.resolve({ reply: "recorded" }) }));
    expect(html).toContain('role="status"');
    expect(html).toContain("Your reply is recorded");
    expect(html).toContain("Reply to the requester");
    expect(html).not.toContain("Reply to seller");
    expect(mocks.auth).toHaveBeenCalledOnce();
  });
  it("labels a buyer's reply as the customer's, not the seller's", async () => {
    mocks.ticket.mockResolvedValue({ ...(await mocks.ticket()), replies: [{ id: "r", body: "Still late", authorRole: "CUSTOMER", createdAt: new Date() }] });
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "ticket" }), searchParams: Promise.resolve({}) }));
    expect(html).toContain("Customer · ");
    expect(html).not.toContain("Seller · ");
  });
  it("renders validation feedback returned by the action", async () => {
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "ticket" }), searchParams: Promise.resolve({ replyError: "invalid" }) }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("between 1 and 5,000 characters");
    expect(html).not.toContain("Your reply is recorded");
  });
});

describe("who else reads the ticket", () => {
  const render = async (sellerId: string | null, withheld: string[]) => {
    const base = await mocks.ticket();
    mocks.ticket.mockResolvedValue({ ...base, sellerId, seller: sellerId ? { businessNameEn: "Acme Supply", businessNameAr: "أكمي للتوريد" } : null });
    mocks.withheld.mockResolvedValue(withheld);
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "ticket" }), searchParams: Promise.resolve({}) }));
  };
  it("warns the admin that the supplier reads the replies", async () => {
    expect(await render("seller", [])).toContain("Visible to Acme Supply");
  });
  it("says no supplier reads a platform-only ticket, including one withheld from its supplier", async () => {
    expect(await render(null, [])).toContain("Not visible to any supplier");
    expect(await render("seller", ["ticket"])).toContain("Not visible to any supplier");
  });
  it("names the supplier in Arabic to an Arabic admin", async () => {
    mocks.locale = "ar";
    const html = await render("seller", []);
    mocks.locale = "en";
    expect(html).toContain("أكمي للتوريد");
    expect(html).not.toContain("Acme Supply");
  });
});
