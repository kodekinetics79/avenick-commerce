// @vitest-environment jsdom

import * as React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useWishlist } from "@/stores/wishlist";
import { ProductCard } from "../product-card";

vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/products",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  useWishlist.setState({ items: [] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("crossfades the heart between outline and filled, keeping the button's state and name", () => {
  render(<ProductCard id="p1" slug="breaker" nameEn="Breaker" nameAr="قاطع" sku="BR1" sellerId="s1" price={10} currency="AED" vatRate={5} inStock priceTiered={false} />);
  const button = screen.getByRole("button", { name: "wishlistAdd" });
  const swap = button.querySelector("[data-state]")!;

  expect(swap.getAttribute("data-state")).toBe("off");
  expect(swap.getAttribute("aria-hidden")).toBe("true");
  expect(swap.querySelectorAll("svg")).toHaveLength(2);

  fireEvent.click(button);
  expect(screen.getByRole("button", { name: "wishlistRemove" })).toBe(button);
  expect(button.getAttribute("aria-pressed")).toBe("true");
  // The same two layers, not a remounted icon — a remount cannot transition.
  expect(button.querySelector("[data-state]")).toBe(swap);
  expect(swap.getAttribute("data-state")).toBe("on");
});
