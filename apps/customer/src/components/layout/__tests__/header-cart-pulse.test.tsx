// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Header } from "../header";
import { useCartStore } from "@/stores/cart";
import { COMMERCE_OWNER_KEY } from "@/lib/commerce-storage-scope";

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null, status: "unauthenticated" }), signOut: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("@/lib/brand-menu-client", () => ({ useBrandMenu: () => [] }));
vi.mock("@/lib/category-menu-client", () => ({ useCategoryMenu: () => [] }));
vi.mock("@/lib/search-suggest-client", () => ({ useSearchSuggest: () => ({ status: "idle", suggestions: [] }) }));
vi.mock("@/components/discovery/discovery-context", () => ({ useDiscoveryLauncher: () => null }));
vi.mock("../mobile-nav", () => ({ MobileNav: () => null }));
vi.mock("../mega-menu", () => ({ MegaMenu: () => null }));
vi.mock("../locale-toggle", () => ({ LocaleToggle: () => null }));

const item = { productId: "breaker", nameEn: "Breaker", nameAr: "قاطع", sku: "BR1", qty: 2, unitPrice: 10, vatRate: 5, sellerId: "seller", currency: "AED" };

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ success: false }) })));
  localStorage.clear();
  localStorage.setItem(COMMERCE_OWNER_KEY, "guest");
  useCartStore.setState({ items: [], activeChannel: "B2C" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const badge = (container: HTMLElement) => container.querySelector('a[href^="/cart"] .u-badge-pulse');

it("pulses the cart count on an increase, never on first mount and never on a decrease", () => {
  useCartStore.getState().addItem(item);
  const { container } = render(<Header />);

  // A persisted basket appearing after hydration is not an increase.
  expect(badge(container)?.textContent).toBe("2");
  expect(badge(container)?.getAttribute("data-pulse")).toBeNull();

  act(() => useCartStore.getState().addItem({ ...item, productId: "cable", qty: 3 }));
  expect(badge(container)?.textContent).toBe("5");
  expect(badge(container)?.getAttribute("data-pulse")).toBe("on");
  const pulsed = badge(container);

  // A second increase remounts the chip, which is what restarts a CSS animation.
  act(() => useCartStore.getState().addItem({ ...item, productId: "socket", qty: 1 }));
  expect(badge(container)).not.toBe(pulsed);
  expect(badge(container)?.getAttribute("data-pulse")).toBe("on");

  act(() => useCartStore.getState().removeItem("B2C-cable-"));
  expect(badge(container)?.textContent).toBe("3");
  expect(badge(container)?.getAttribute("data-pulse")).toBeNull();
});

it("stands still for a quantity stepper: only adding to the cart pulses", () => {
  useCartStore.getState().addItem(item);
  const { container } = render(<Header />);
  const atRest = badge(container);

  act(() => useCartStore.getState().setQty("B2C-breaker-", 7));
  expect(badge(container)?.textContent).toBe("7");
  expect(badge(container)).toBe(atRest);
  expect(badge(container)?.getAttribute("data-pulse")).toBeNull();
});
