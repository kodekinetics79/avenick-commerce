// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Header } from "../header";
import { useCartStore } from "@/stores/cart";
import { useWishlist } from "@/stores/wishlist";
import { COMMERCE_OWNER_KEY } from "@/lib/commerce-storage-scope";
const session = vi.hoisted(() => ({ data: null as any, status: "loading" }));
vi.mock("next-auth/react", () => ({ useSession: () => session, signOut: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("@/lib/brand-menu-client", () => ({ useBrandMenu: () => [] }));
vi.mock("@/lib/category-menu-client", () => ({ useCategoryMenu: () => [] }));
vi.mock("@/lib/search-suggest-client", () => ({ useSearchSuggest: () => ({ status: "idle", suggestions: [] }) }));
vi.mock("@/components/discovery/discovery-context", () => ({ useDiscoveryLauncher: () => null }));
vi.mock("../mobile-nav", () => ({ MobileNav: () => null }));
vi.mock("../mega-menu", () => ({ MegaMenu: () => null }));
vi.mock("../locale-toggle", () => ({ LocaleToggle: () => null }));
const item = {productId:"breaker",nameEn:"Breaker",nameAr:"قاطع",sku:"BR1",qty:1,unitPrice:10,vatRate:5,sellerId:"seller",currency:"AED"};
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({matches:false,addEventListener(){},removeEventListener(){}}));
  vi.stubGlobal("fetch", vi.fn(async () => ({ok:true,json:async()=>({success:false})})));
  localStorage.clear();session.data=null;session.status="loading";
  useCartStore.setState({items:[]});useWishlist.setState({items:[]});
});
afterEach(() => {cleanup();vi.unstubAllGlobals();});
it("preserves a fresh guest item added while NextAuth is still resolving", () => {
  const view=render(<Header />);
  act(()=>useCartStore.getState().addItem(item));
  session.status="unauthenticated";
  view.rerender(<Header />);
  expect(useCartStore.getState().items).toHaveLength(1);
  expect(localStorage.getItem(COMMERCE_OWNER_KEY)).toBe("guest");
});
it("keeps an existing owner during loading and clears when user A changes to user B", () => {
  localStorage.setItem(COMMERCE_OWNER_KEY,"user:a");
  useCartStore.getState().addItem(item);
  const view=render(<Header />);
  expect(useCartStore.getState().items).toHaveLength(1);
  session.data={user:{id:"a"}};session.status="authenticated";view.rerender(<Header />);
  expect(useCartStore.getState().items).toHaveLength(1);
  session.data={user:{id:"b"}};view.rerender(<Header />);
  expect(useCartStore.getState().items).toHaveLength(0);
  expect(localStorage.getItem(COMMERCE_OWNER_KEY)).toBe("user:b");
});
it("clears unclaimed legacy state before accepting a new guest basket and adopting it on sign-in", () => {
  useCartStore.getState().addItem(item);
  const view=render(<Header />);
  expect(useCartStore.getState().items).toHaveLength(0);
  act(()=>useCartStore.getState().addItem(item));
  session.data={user:{id:"a"}};session.status="authenticated";view.rerender(<Header />);
  expect(useCartStore.getState().items).toHaveLength(1);
  expect(localStorage.getItem(COMMERCE_OWNER_KEY)).toBe("user:a");
});
