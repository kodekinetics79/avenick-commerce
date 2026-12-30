// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Header } from "../header";

const session = vi.hoisted(() => ({ data: null as any, status: "unauthenticated" }));
vi.mock("next-auth/react", () => ({ useSession: () => session, signOut: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key}:${values.count}` : key),
}));
vi.mock("@/lib/brand-menu-client", () => ({ useBrandMenu: () => [] }));
vi.mock("@/lib/category-menu-client", () => ({ useCategoryMenu: () => [] }));
vi.mock("@/lib/search-suggest-client", () => ({ useSearchSuggest: () => ({ status: "idle", suggestions: [] }) }));
vi.mock("@/components/discovery/discovery-context", () => ({ useDiscoveryLauncher: () => null }));
vi.mock("../mobile-nav", () => ({ MobileNav: () => null }));
vi.mock("../mega-menu", () => ({ MegaMenu: () => null }));
vi.mock("../locale-toggle", () => ({ LocaleToggle: () => null }));

const fetchMock = vi.fn(async (url: string) => ({
  ok: true,
  json: async () => (url === "/api/account/notifications" ? { success: true, data: { unread: 4 } } : { success: false }),
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows a signed-in buyer the unread count on a link to their notifications", async () => {
  session.data = { user: { id: "a" } };
  session.status = "authenticated";
  render(<Header />);
  const link = await screen.findByRole("link", { name: "notificationsWithCount:4" });
  expect(link.getAttribute("href")).toBe("/account/notifications");
  expect(link.textContent).toContain("4");
});

it("offers no notifications link and asks for no count when signed out", async () => {
  session.data = null;
  session.status = "unauthenticated";
  render(<Header />);
  await waitFor(() => expect(screen.queryByRole("link", { name: /^notifications/ })).toBeNull());
  expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain("/api/account/notifications");
});
