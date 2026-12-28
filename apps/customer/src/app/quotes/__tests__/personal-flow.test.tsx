// @vitest-environment jsdom
import * as React from "react";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ detail: vi.fn(), list: vi.fn(), actor: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@avenick/database", () => ({ getRFQForBuyer: mocks.detail, getRFQsForBuyer: mocks.list }));
vi.mock("../personal-rfq", () => ({ getPersonalRfqActor: mocks.actor }));
vi.mock("../actions", () => ({ submitPersonalRfq: vi.fn(), decidePersonalRfq: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
  redirect: () => { throw new Error("redirect"); }, notFound: () => { throw new Error("not found"); },
}));
import { PersonalRfqForm } from "../new/personal-rfq-form";
import PersonalRfqDetailPage from "../[id]/page";
import PersonalQuotesPage from "../page";

// Vitest uses the classic JSX runtime for the Next.js source in this repository.
vi.stubGlobal("React", React);
afterAll(() => vi.unstubAllGlobals());
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue({ userId: "buyer_a" });
});

it("requires an explicit supplier selection and caps the browser picker at three", () => {
  const sellers = [1, 2, 3, 4].map((id) => ({ id: `seller_${id}`, businessNameEn: `Supplier ${id}` }));
  const { container } = render(<PersonalRfqForm product={null} sellers={sellers} />);
  const submit = screen.getByRole("button", { name: "Request quote" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  for (const seller of sellers.slice(0, 3)) fireEvent.click(screen.getByLabelText(seller.businessNameEn));
  expect(submit.disabled).toBe(false);
  expect((screen.getByLabelText("Supplier 4") as HTMLInputElement).disabled).toBe(true);
  const form = new FormData(container.querySelector("form")!);
  expect(form.getAll("inviteSellerIds")).toEqual(["seller_1", "seller_2", "seller_3"]);
  expect(form.has("companyId")).toBe(false);
  fireEvent.click(screen.getByLabelText("Supplier 2"));
  expect((screen.getByLabelText("Supplier 4") as HTMLInputElement).disabled).toBe(false);
});

function quotedRfq() {
  return {
    id: "rfq_1", rfqNumber: "RFQ-PERSONAL", status: "QUOTED", currency: "AED", createdAt: new Date(),
    quoteVersion: 2, acceptedQuoteId: null, totalQuoted: 31.17, seller: null, notes: null,
    items: [{ id: "item_1", quantity: 2, nameEn: "Pump", notes: null }], invitations: [{ id: "invite_1" }], messages: [],
    supplierQuotes: [{ id: "quote_2", revision: 2, status: "SUBMITTED", commercialFingerprint: "a".repeat(64),
      seller: { businessNameEn: "Public supplier" }, currency: "AED", subtotal: 24.69, vatAmount: 1.23, freightAmount: 5, freightVatAmount: 0.25, total: 31.17,
      validUntil: new Date(Date.now() + 86400000), leadTimeDays: 7, paymentTermsDays: 0, notes: "Available now",
      items: [{ id: "quote_item", quantity: 2, nameEn: "Mapped pump", sku: "PUMP", lineTotal: 25.92 }],
    }],
  };
}

it("renders the supplier response with the exact immutable award identity and no legacy decision", async () => {
  mocks.detail.mockResolvedValue(quotedRfq());
  const { container } = render(await PersonalRfqDetailPage({ params: Promise.resolve({ id: "rfq_1" }) }));
  expect(mocks.detail).toHaveBeenCalledWith({ rfqId: "rfq_1", buyerId: "buyer_a" });
  expect(screen.getByRole("heading", { name: "Public supplier" })).toBeTruthy();
  expect(screen.getByText(/Total.*31.17/)).toBeTruthy();
  expect(screen.getByText("Available now")).toBeTruthy();
  const form = new FormData(container.querySelector("form")!);
  expect(form.get("quoteId")).toBe("quote_2");
  expect(form.get("expectedFingerprint")).toBe("a".repeat(64));
  expect(form.has("companyId")).toBe(false);
  expect(screen.queryByRole("button", { name: "Reject quote" })).toBeNull();
});

it("shows the response in the personal list and preserves the accepted snapshot on detail", async () => {
  const rfq = quotedRfq();
  mocks.list.mockResolvedValue([rfq]);
  render(await PersonalQuotesPage());
  expect(screen.getByText("Latest supplier response")).toBeTruthy();
  expect(screen.getByText(/31.17/)).toBeTruthy();
  expect(mocks.list).toHaveBeenCalledWith({ buyerId: "buyer_a" });
  cleanup();
  mocks.detail.mockResolvedValue({ ...rfq, status: "ACCEPTED", acceptedQuoteId: "quote_2",
    supplierQuotes: [{ ...rfq.supplierQuotes[0], status: "ACCEPTED" }] });
  render(await PersonalRfqDetailPage({ params: Promise.resolve({ id: "rfq_1" }) }));
  expect(screen.getByText(/Revision 2 · accepted/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Accept quote" })).toBeNull();
});
