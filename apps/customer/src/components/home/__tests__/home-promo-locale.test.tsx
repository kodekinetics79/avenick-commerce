import React from "react";
import { expect, it, vi } from "vitest";
import { createTranslator } from "next-intl";
import ar from "../../../../messages/ar.json";
import HomePage from "@/app/page";
vi.stubGlobal("React", React);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "ar" }) }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator({ locale: "ar", messages: ar, namespace: "home" }) }));
vi.mock("@/lib/catalog-categories", () => ({ getPublicCategories: async () => [], categoryLabel: () => "" }));
vi.mock("@/lib/home-rails", () => ({ loadHomeRails: async () => ({
  verifiedMedia: [], featured: [], bestSellers: [], topRated: [], trending: [], brands: [],
  newArrivals: [{ id: "new", slug: "new", nameEn: "New product", nameAr: "منتج جديد", images: [], inventory: [] }],
}) }));
function find(node: React.ReactNode): React.ReactElement<any> | undefined {
  if (Array.isArray(node)) return node.map(find).find(Boolean);
  if (!React.isValidElement<{children?: React.ReactNode}>(node)) return;
  if ("hotPromoItems" in node.props) return node;
  return find(node.props.children);
}
it("uses Arabic catalogue labels on the Arabic home promotion", async () => {
  const promo = find(await HomePage());
  expect(promo?.props.hotPromoItems[0].label).toBe(ar.home.marketPulseNew);
});
