// @vitest-environment jsdom
import * as React from "react";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ detail: vi.fn(), list: vi.fn(), actor: vi.fn(), push: vi.fn(), refresh: vi.fn(), locale: "en", submit: vi.fn() }));
vi.mock("next-intl", () => ({ useLocale: () => mocks.locale }));
vi.mock("next-intl/server", () => ({ getLocale: async () => mocks.locale }));
vi.mock("@avenick/database", () => ({ getRFQForBuyer: mocks.detail, getRFQsForBuyer: mocks.list }));
vi.mock("../personal-rfq", () => ({ getPersonalRfqActor: mocks.actor }));
vi.mock("../actions", () => ({ submitPersonalRfq: mocks.submit, decidePersonalRfq: vi.fn() }));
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
  mocks.locale = "en";
  mocks.actor.mockResolvedValue({ userId: "buyer_a" });
});

it("localizes the personal request form and both read surfaces into Arabic", async () => {
  mocks.locale = "ar";
  render(<PersonalRfqForm buyerId="buyer_a" product={null} sellers={[]} />);
  expect(screen.getByRole("heading", { name: "طلب عرض سعر" })).toBeTruthy();
  expect(screen.getByLabelText("الكمية")).toBeTruthy();
  expect(screen.getByText("لا يوجد موردون متاحون حاليًا.")).toBeTruthy();
  cleanup();
  mocks.list.mockResolvedValue([]);
  render(await PersonalQuotesPage());
  expect(screen.getByRole("heading", { name: "طلبات عروض الأسعار الشخصية" })).toBeTruthy();
  expect(screen.getByText("لا توجد طلبات شخصية بعد")).toBeTruthy();
  cleanup();
  mocks.detail.mockResolvedValue(quotedRfq());
  render(await PersonalRfqDetailPage({ params: Promise.resolve({ id: "rfq_1" }) }));
  expect(screen.getByRole("button", { name: "قبول عرض السعر" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Accept quote" })).toBeNull();
});

it("requires an explicit supplier selection and caps the browser picker at three", () => {
  const sellers = [1, 2, 3, 4].map((id) => ({ id: `seller_${id}`, businessNameEn: `Supplier ${id}` }));
  const { container } = render(<PersonalRfqForm buyerId="buyer_a" product={null} sellers={sellers} />);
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

it.each(["quote", "award", "request"])("does not offer acceptance after the %s deadline", async (deadline) => {
  const rfq = quotedRfq();
  const past = new Date(Date.now() - 1000);
  mocks.detail.mockResolvedValue({ ...rfq,
    ...(deadline === "award" ? { awardByAt: past } : {}),
    ...(deadline === "request" ? { expiresAt: past } : {}),
    supplierQuotes: [{ ...rfq.supplierQuotes[0], ...(deadline === "quote" ? { validUntil: past } : {}) }],
  });
  render(await PersonalRfqDetailPage({ params: Promise.resolve({ id: rfq.id }) }));
  expect(screen.queryByRole("button", { name: "Accept quote" })).toBeNull();
  expect(screen.getByText("This quote can no longer be accepted because its acceptance window has closed.")).toBeTruthy();
});

it("persists the personal request key across failed actions and remounts", async () => {
  sessionStorage.clear();
  mocks.submit.mockResolvedValue({ error: "Try again" });
  const sellers = [{ id: "seller_a", businessNameEn: "Supplier A" }];
  async function send(container: HTMLElement) {
    fireEvent.change(container.querySelector('[name="nameEn"]')!, { target: { value: "Cement" } });
    if (!(screen.getByLabelText("Supplier A") as HTMLInputElement).checked) fireEvent.click(screen.getByLabelText("Supplier A"));
    fireEvent.submit(container.querySelector("form")!);
    await screen.findByRole("alert");
  }
  const first = render(<PersonalRfqForm buyerId="buyer_a" product={null} sellers={sellers} />);
  await send(first.container);
  expect((first.container.querySelector('[name="nameEn"]') as HTMLInputElement).value).toBe("Cement");
  const key = mocks.submit.mock.calls[0]![1].get("creationKey");
  expect(key).toEqual(expect.any(String));
  expect(key.length).toBeGreaterThan(0);
  first.unmount(); const next = render(<PersonalRfqForm buyerId="buyer_a" product={null} sellers={sellers} />);
  expect((next.container.querySelector('[name="nameEn"]') as HTMLInputElement).value).toBe("Cement");
  expect((screen.getByLabelText("Supplier A") as HTMLInputElement).checked).toBe(true);
  await send(next.container);
  expect(mocks.submit.mock.calls[1]![1].get("creationKey")).toBe(key);
});

it("does not reuse a completed result after the buyer identity changes", async () => {
  sessionStorage.clear();
  mocks.submit.mockResolvedValueOnce({ rfqId: "rfq_a" }).mockResolvedValueOnce({ rfqId: "rfq_b" });
  const sellers = [{ id: "seller_a", businessNameEn: "Supplier A" }];
  const page = render(<PersonalRfqForm buyerId="buyer_a" product={null} sellers={sellers} />);
  fireEvent.change(page.container.querySelector('[name="nameEn"]')!, { target: { value: "Cement" } });
  fireEvent.click(screen.getByLabelText("Supplier A"));
  fireEvent.submit(page.container.querySelector("form")!);
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/quotes/rfq_a"));
  page.rerender(<PersonalRfqForm buyerId="buyer_b" product={null} sellers={sellers} />);
  if (!(screen.getByLabelText("Supplier A") as HTMLInputElement).checked) fireEvent.click(screen.getByLabelText("Supplier A"));
  fireEvent.submit(page.container.querySelector("form")!);
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/quotes/rfq_b"));
});
