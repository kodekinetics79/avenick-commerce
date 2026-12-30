// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), user: "buyer", items: [{ id: "line", productId: "p1", qty: 2, channel: "B2B", currency: "AED", unitPrice: 10, nameEn: "Cement", sku: "C1" }], setActiveChannel: vi.fn(), clearCart: vi.fn() }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: mocks.user } } }) }));
vi.mock("@/stores/cart", () => ({ useCartStore: () => ({ items: mocks.items, setActiveChannel: mocks.setActiveChannel, clearCart: mocks.clearCart, removeItem: vi.fn() }), cartItemsForChannel: (items: unknown) => items }));
vi.mock("@/components/b2b/use-b2b-t", () => { const t = (key: string) => key; return { useB2BT: () => t }; });
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => children }));
import NewPurchaseOrderPage from "./page";
vi.stubGlobal("React", React);
afterEach(cleanup);
beforeEach(() => {
  sessionStorage.clear(); vi.clearAllMocks(); mocks.user = "buyer"; mocks.items[0]!.qty = 2;
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) => init?.method === "POST"
    ? { ok: false, json: async () => ({ success: false, error: "Lost response" }) }
    : { ok: true, json: async () => ({ success: true, data: { companyId: "co1", companyName: "Company", currency: "AED", memberRole: "COMPANY_BUYER", spendLimit: null, creditLimit: null,
      deliverySites: [{ id: "site1", label: "Warehouse", line1: "Road", city: "Dubai" }] } }) });
});
const requests = () => mocks.fetch.mock.calls.filter(([, init]) => init?.method === "POST");
// The button stays disabled until the saved draft is restored; typing earlier gets overwritten.
async function ready() {
  return waitFor(() => {
    const button = screen.getByRole("button", { name: "newPo.submit" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    return button;
  });
}
async function submit() {
  fireEvent.click(await ready());
  await screen.findByRole("alert");
}
it("reuses the same attempt after failure and reload, rotates for cart and delivery changes", async () => {
  const page = render(<NewPurchaseOrderPage />);
  await ready();
  fireEvent.change(screen.getByLabelText("po.deliverySite"), { target: { value: "site1" } });
  fireEvent.change(screen.getByLabelText("newPo.field.notes"), { target: { value: "Use side entrance" } });
  fireEvent.change(screen.getByLabelText("newPo.field.requiredBy"), { target: { value: "2028-03-01" } });
  await submit();
  const key = requests()[0]![1].headers["Idempotency-Key"];
  expect(key).toEqual(expect.any(String));
  await submit(); expect(requests()[1]![1].headers["Idempotency-Key"]).toBe(key);
  page.unmount(); const remounted = render(<NewPurchaseOrderPage />);
  await ready();
  expect((screen.getByLabelText("newPo.field.notes") as HTMLTextAreaElement).value).toBe("Use side entrance");
  expect((screen.getByLabelText("newPo.field.requiredBy") as HTMLInputElement).value).toBe("2028-03-01");
  expect((screen.getByLabelText("po.deliverySite") as HTMLSelectElement).value).toBe("site1");
  await submit(); expect(requests()[2]![1].headers["Idempotency-Key"]).toBe(key);
  fireEvent.change(screen.getByLabelText("po.deliverySite"), { target: { value: "" } });
  await submit(); const addressKey = requests()[3]![1].headers["Idempotency-Key"];
  expect(addressKey).not.toBe(key);
  mocks.items[0]!.qty = 3; remounted.rerender(<NewPurchaseOrderPage />);
  await submit(); expect(requests()[4]![1].headers["Idempotency-Key"]).not.toBe(addressKey);
  mocks.user = "other"; remounted.rerender(<NewPurchaseOrderPage />);
  await submit(); expect(requests()[5]![1].headers["Idempotency-Key"]).not.toBe(requests()[4]![1].headers["Idempotency-Key"]);
});

it("retains the attempt when a success envelope has no purchase order identity", async () => {
  const implementation = mocks.fetch.getMockImplementation()!;
  let posts = 0;
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST" && posts++ === 0) return { ok: true, json: async () => ({ success: true }) };
    return implementation(url, init);
  });
  render(<NewPurchaseOrderPage />);
  await submit();
  const first = requests()[0]![1].headers["Idempotency-Key"];
  await submit();
  expect(requests()[1]![1].headers["Idempotency-Key"]).toBe(first);
});
