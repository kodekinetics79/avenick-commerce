// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CategoryScrollStory } from "../category-scroll-story";
const locale = vi.hoisted(() => ({ value: "en" }));
vi.mock("next-intl", () => ({ useLocale: () => locale.value }));
vi.mock("../category-scene", () => ({ CategoryScene: () => null }));
vi.mock("next/image", () => ({ default: () => null }));
beforeEach(() => {
  sessionStorage.clear();
  locale.value = "en";
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
it("exposes the real product promo controls and link to keyboard and screen reader users", () => {
  render(<CategoryScrollStory eyebrow="Source" title="Process" description="Steps" steps={[]} adItems={[{id:"one",slug:"breaker",name:"Circuit breaker",detail:null,imageUrl:null,label:"New"}]} />);
  expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
  expect(screen.getByRole("link", { name: /Circuit breaker/ }).tabIndex).toBe(0);
});

it("names the product link in Arabic on the Arabic storefront", () => {
  locale.value = "ar";
  render(<CategoryScrollStory eyebrow="Source" title="Process" description="Steps" steps={[]} adItems={[{id:"one",slug:"breaker",name:"قاطع",detail:null,imageUrl:null,label:"جديد"}]} />);
  expect(screen.getByRole("link", { name: /عرض المنتج/ })).toBeTruthy();
});

it("does not auto-rotate product promos when reduced motion is requested", () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("prefers-reduced-motion"), addEventListener() {}, removeEventListener() {} }));
  render(<CategoryScrollStory eyebrow="Source" title="Process" description="Steps" steps={[]} adItems={[{id:"one",slug:"first",name:"First product",detail:null,imageUrl:null,label:"New"},{id:"two",slug:"second",name:"Second product",detail:null,imageUrl:null,label:"New"}]} />);
  act(() => { vi.advanceTimersByTime(5200); });
  expect(screen.getByRole("link", { name: /First product/ })).toBeTruthy();
});

it("shows the current product detail even when the first product has no detail", () => {
  vi.useFakeTimers();
  render(<CategoryScrollStory eyebrow="Source" title="Process" description="Steps" steps={[]} adItems={[{id:"one",slug:"first",name:"First product",detail:null,imageUrl:null,label:"New"},{id:"two",slug:"second",name:"Second product",detail:"SKU-SECOND",imageUrl:null,label:"New"}]} />);
  act(() => { vi.advanceTimersByTime(5200); });
  expect(screen.getByText("SKU-SECOND")).toBeTruthy();
});
