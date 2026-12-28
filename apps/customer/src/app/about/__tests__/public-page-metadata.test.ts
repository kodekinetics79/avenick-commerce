import React from "react";
import { afterAll, expect, it, vi } from "vitest";
import { canonicalFor } from "@/lib/page-metadata";
vi.stubGlobal("React", React);
afterAll(() => vi.unstubAllGlobals());
const locale = vi.hoisted(() => ({ value: "ar" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => locale }) }));
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: () => null }));
const pages = [
  ["about", () => import("../page")],
  ["contact", () => import("../../contact/page")],
  ["cookies", () => import("../../cookies/page")],
  ["privacy", () => import("../../privacy/page")],
  ["terms", () => import("../../terms/page")],
  ["shipping", () => import("../../shipping/page")],
  ["returns-policy", () => import("../../returns-policy/page")],
  ["warranty", () => import("../../warranty/page")],
] as const;
it.each(pages)("localizes /%s metadata without changing its canonical", async (route, load) => {
  const page = await load();
  locale.value = "ar";
  const arabic = await page.generateMetadata();
  expect(arabic.title).toMatch(/[\u0600-\u06ff]/);
  expect(arabic.description).toMatch(/[\u0600-\u06ff]/);
  expect(arabic.alternates).toEqual(canonicalFor(`/${route}`).alternates);
  locale.value = "en";
  const english = await page.generateMetadata();
  expect(english.title).not.toMatch(/[\u0600-\u06ff]/);
  expect(english.description).not.toMatch(/[\u0600-\u06ff]/);
  expect(english.alternates).toEqual(arabic.alternates);
}, 20_000);
