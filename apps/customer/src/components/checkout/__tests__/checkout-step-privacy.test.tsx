// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CheckoutForm } from "../checkout-form";
import { serializeCheckoutDraft } from "../checkout-attempt";
import { useCartStore } from "@/stores/cart";

const i18n = vi.hoisted(() => ({ locale: "en" }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "buyer-a" } }, status: "authenticated" }) }));
vi.mock("next-intl", () => ({ useLocale: () => i18n.locale, useTranslations: () => (key: string) => key }));

beforeEach(() => {
  vi.stubGlobal("React", React);
  i18n.locale = "en";
  localStorage.clear();
  sessionStorage.clear();
  sessionStorage.setItem("avenick-checkout-draft", serializeCheckoutDraft({
    ownerId: "buyer-a",
    idempotencyKey: null,
    attemptSignature: null,
    address: { label: "Office", line1: "1 Audit Street", city: "Dubai", country: "AE" },
    paymentMethod: "BANK_TRANSFER",
    couponCode: "",
  }));
  useCartStore.setState({ items: [], activeChannel: "B2C" });
  useCartStore.getState().addItem({ productId: "p1", nameEn: "Audit item", nameAr: "عنصر", sku: "AUDIT", channel: "B2C", qty: 1, unitPrice: 100, vatRate: 5, sellerId: "s1", currency: "AED" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const form = () => <CheckoutForm coverage={{ configured: false, zones: [] }} mockPaymentsEnabled={false} />;

it("brings in an unmirrored tick without animating the step's digit, and still says so", async () => {
  const { container } = render(form());
  const next = await screen.findByRole("button", { name: "Continue to payment" });
  const first = () => container.querySelector("ol li")!;
  const swap = first().querySelector("[data-state]")!;
  expect(swap.getAttribute("data-state")).toBe("off");

  fireEvent.click(next);
  expect(first().querySelector("[data-state]")).toBe(swap);
  expect(swap.getAttribute("data-state")).toBe("on");
  expect(first().querySelector(".sr-only")?.textContent).toBe("completed");
  expect(swap.querySelector("svg")?.getAttribute("class")).not.toMatch(/rtl:|scale-x/);
  // DESIGN_SYSTEM §8: the digits of a number never animate.
  const [digit, tick] = Array.from(swap.children);
  expect(digit.textContent).toBe("1");
  expect(digit.className).toContain("transition-none");
  expect(tick.className).not.toContain("transition-none");
});

it.each([
  ["en", "Privacy Policy", /details in this order/],
  ["ar", "سياسة الخصوصية", /البيانات الواردة في هذا الطلب/],
])("states the privacy notice beside the submit button in %s", async (locale, link, notice) => {
  i18n.locale = locale;
  render(form());
  fireEvent.click(await screen.findByRole("button", { name: "Continue to payment" }));
  fireEvent.click(screen.getByRole("button", { name: "Review order" }));
  const anchor = screen.getByRole("link", { name: new RegExp(`^${link}`) });
  expect(anchor.getAttribute("href")).toBe("/privacy");
  expect(anchor.getAttribute("target")).toBe("_blank");
  expect(anchor.querySelector(".sr-only")?.textContent).toMatch(/new tab|علامة تبويب جديدة/);
  expect(anchor.parentElement?.textContent).toMatch(notice);
});
