// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CheckoutForm } from "../checkout-form";
import { checkoutIntentSignature, serializeCheckoutDraft } from "../checkout-attempt";
import { useCartStore } from "@/stores/cart";

const auth = vi.hoisted(() => ({
  data: { user: { id: "buyer-a" } } as any,
  status: "authenticated",
}));
vi.mock("next-auth/react", () => ({ useSession: () => auth }));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));
const address = { label: "Office", line1: "1 Audit Street", city: "Dubai", country: "AE" };
const line = {
  productId: "p1",
  nameEn: "Audit item",
  nameAr: "عنصر",
  sku: "AUDIT",
  channel: "B2C" as const,
  qty: 1,
  unitPrice: 100,
  vatRate: 5,
  sellerId: "s1",
  currency: "AED",
};
const signature = checkoutIntentSignature({
  items: [{ productId: "p1", quantity: 1 }],
  currency: "AED",
  paymentMethod: "BANK_TRANSFER",
  couponCode: "",
  shippingAddress: address,
});
function draft(key: string | null = null) {
  return serializeCheckoutDraft({
    ownerId: "buyer-a",
    idempotencyKey: key,
    attemptSignature: key ? signature : null,
    address,
    paymentMethod: "BANK_TRANSFER",
    couponCode: "",
  });
}
function form() {
  return <CheckoutForm coverage={{ configured: false, zones: [] }} mockPaymentsEnabled={false} />;
}
async function review() {
  fireEvent.click(await screen.findByRole("button", { name: "Continue to payment" }));
  fireEvent.click(screen.getByRole("button", { name: "Review order" }));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  auth.data = { user: { id: "buyer-a" } };
  auth.status = "authenticated";
  localStorage.clear();
  sessionStorage.clear();
  sessionStorage.setItem("avenick-checkout-draft", draft());
  useCartStore.setState({ items: [], activeChannel: "B2C" });
  useCartStore.getState().addItem(line);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 503 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it("persists the submitted key before a lost response and reuses it after remount", async () => {
  const attempts: string[] = [];
  const persisted: Array<string | null> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init) => {
      if (url === "/api/orders") {
        attempts.push(init.headers["Idempotency-Key"]);
        persisted.push(
          JSON.parse(sessionStorage.getItem("avenick-checkout-draft")!).idempotencyKey,
        );
        throw new TypeError("response lost after commit");
      }
      return new Response("{}", { status: 503 });
    }),
  );
  const view = render(form());
  await review();
  fireEvent.click(screen.getByRole("button", { name: "Submit order" }));
  await screen.findByRole("alert");
  expect(persisted[0]).toBe(attempts[0]);
  view.unmount();
  render(form());
  await review();
  fireEvent.click(screen.getByRole("button", { name: "Submit order" }));
  await screen.findByRole("alert");
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
});

it("waits for the session before reading or overwriting the owner's draft", async () => {
  const saved = draft("saved-attempt");
  sessionStorage.setItem("avenick-checkout-draft", saved);
  auth.data = undefined;
  auth.status = "loading";
  const view = render(form());
  expect(sessionStorage.getItem("avenick-checkout-draft")).toBe(saved);
  auth.data = { user: { id: "buyer-a" } };
  auth.status = "authenticated";
  view.rerender(form());
  await waitFor(() =>
    expect((screen.getByLabelText(/Address label/) as HTMLInputElement).value).toBe("Office"),
  );
  expect(JSON.parse(sessionStorage.getItem("avenick-checkout-draft")!).idempotencyKey).toBe(
    "saved-attempt",
  );
});

it("clears the previous buyer's address when the active session changes in place", async () => {
  const view = render(form());
  expect((screen.getByLabelText(/Address label/) as HTMLInputElement).value).toBe("Office");
  auth.data = { user: { id: "buyer-b" } };
  view.rerender(form());
  await waitFor(() =>
    expect((screen.getByLabelText(/Address label/) as HTMLInputElement).value).toBe(""),
  );
  expect(JSON.parse(sessionStorage.getItem("avenick-checkout-draft")!).owner).toBe("buyer-b");
});

it("can retry an existing attempt even when its reservation exhausted catalogue stock", async () => {
  sessionStorage.setItem("avenick-checkout-draft", draft("committed-attempt"));
  useCartStore.setState({
    items: useCartStore.getState().items.map((i) => ({ ...i, slug: "audit-item" })),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => {
      if (String(url).startsWith("/api/products/"))
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              id: "p1",
              moq: 1,
              isB2CEnabled: true,
              variants: [],
              inventory: [{ availableQty: 0, status: "OUT_OF_STOCK" }],
            },
          }),
        );
      return new Response("{}", { status: 503 });
    }),
  );
  render(form());
  await review();
  await screen.findByText(/Only 0 of Audit item available/);
  expect((screen.getByRole("button", { name: "Submit order" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

it("allows only one in-flight submission before React paints the loading state", async () => {
  let posts = 0;
  vi.stubGlobal("fetch", (url: unknown) => {
    if (url === "/api/orders") {
      posts++;
      return new Promise(() => {});
    }
    return Promise.resolve(new Response("{}", { status: 503 }));
  });
  render(form());
  await review();
  const submit = screen.getByRole("button", { name: "Submit order" });
  act(() => {
    submit.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    submit.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(posts).toBe(1);
});

it("does not restore a cleared private draft while sign-out navigation is pending", async () => {
  localStorage.setItem("avenick-commerce-owner", "user:buyer-a");
  render(form());
  await waitFor(() => expect(sessionStorage.getItem("avenick-checkout-draft")).not.toBeNull());
  act(() => {
    useCartStore.getState().clearAllCarts();
    sessionStorage.removeItem("avenick-checkout-draft");
    localStorage.setItem("avenick-commerce-owner", "guest");
  });
  expect(sessionStorage.getItem("avenick-checkout-draft")).toBeNull();
});
