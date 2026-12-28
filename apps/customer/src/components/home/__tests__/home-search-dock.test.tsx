// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HomeSearchDock } from "../home-search-dock";
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("@/components/discovery", () => ({ useDiscoveryLauncher: () => null }));
vi.mock("@/lib/search-suggest-client", () => ({ useSearchSuggest: () => ({ status: "ready", suggestions: [{kind:"product",label:"Breaker",href:"/products/breaker",sku:"BR1"}] }) }));
afterEach(() => { cleanup(); push.mockClear(); });
it("submits the chosen category and query to the filtered catalog", () => {
  render(<HomeSearchDock categories={[{slug:"breakers",label:"Breakers"}]} />);
  fireEvent.change(screen.getByRole("combobox", { name: "searchLabel" }), { target: { value: "industrial" } });
  fireEvent.change(screen.getByRole("combobox", { name: "searchCategoryLabel" }), { target: { value: "breakers" } });
  fireEvent.submit(screen.getByRole("search"));
  expect(push).toHaveBeenCalledWith("/products?category=breakers&search=industrial");
});
it("removes the active descendant when Escape closes suggestions", () => {
  render(<HomeSearchDock categories={[]} />);
  const input = screen.getByRole("combobox", { name: "searchLabel" });
  fireEvent.change(input, { target: { value: "breaker" } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input.getAttribute("aria-activedescendant")).toBeTruthy();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(input.getAttribute("aria-activedescendant")).toBeNull();
});
