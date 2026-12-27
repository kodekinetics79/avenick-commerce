// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
const mocks = vi.hoisted(() => ({ backend: vi.fn(), submit: vi.fn().mockResolvedValue({}) }));
vi.mock("@/lib/backend", () => ({ fetchSellerBackend: mocks.backend }));
vi.mock("@/lib/auth", () => ({ requireSellerPermission: async () => ({ membership: { permissions: ["*"] } }) }));
vi.mock("@/components/layout/seller-layout", () => ({ SellerLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("next-intl/server", () => ({ getLocale: async () => "en", getTranslations: async () => createTranslator({ locale: "en", messages: en, namespace: "sellerRelations" }) }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));
vi.mock("../actions", () => ({ submitQuoteAction: mocks.submit }));
import SubmitQuotePage from "../submit/page";
const rfqId = "cm123456789012345678901234";
function workspace(revision: number, price: number) {
  return { products: [{ id: "product-a", sku: "SKU-A", nameEn: "Pump", variants: [] }], invitation: {
    id: "invite-a", status: "QUOTED", invitedAt: "2026-01-01T00:00:00Z",
    rfq: { id: rfqId, rfqNumber: "RFQ-A", status: "QUOTED", currency: "AED", notes: null, acceptedQuoteId: null, requiredBy: null, responseDueAt: "2027-01-01T00:00:00Z", awardByAt: "2027-01-02T00:00:00Z", expiresAt: "2027-01-02T00:00:00Z", company: { nameEn: "Buyer" }, items: [{ id: "item-a", nameEn: "Pump", quantity: 2, notes: null, productId: null }] },
    quotes: [{ id: `quote-${revision}`, revision, status: "SUBMITTED", currency: "AED", subtotal: price * 2, vatAmount: 0, freightAmount: 0, freightVatRate: 0, freightVatAmount: 0, total: price * 2, validUntil: "2027-01-02T23:59:59.999Z", leadTimeDays: 7, paymentTermsDays: 30, notes: null, submittedAt: "2026-12-26T12:00:00Z", items: [{ rfqItemId: "item-a", productId: "product-a", variantId: null, unitPrice: price, vatRate: 0 }] }],
  } };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });
it("refreshes quote fields and retry identity when a newly submitted revision arrives", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-26T12:00:00Z"));
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  async function render(revision: number, price: number) {
    mocks.backend.mockResolvedValue(workspace(revision, price));
    const page = await SubmitQuotePage({ searchParams: Promise.resolve({ rfq: rfqId }) });
    await act(async () => root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{page}</NextIntlClientProvider>));
  }
  async function submit() {
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    return JSON.parse(mocks.submit.mock.calls.at(-1)![1].get("payload"));
  }
  try {
    await render(1, 12);
    const first = await submit();
    await render(2, 14);
    expect((container.querySelector("#price-item-a") as HTMLInputElement).value).toBe("14");
    const second = await submit();
    expect(second.submissionKey).not.toBe(first.submissionKey);
    expect(second.items[0].unitPrice).toBe(14);
  } finally { await act(async () => root.unmount()); }
});
