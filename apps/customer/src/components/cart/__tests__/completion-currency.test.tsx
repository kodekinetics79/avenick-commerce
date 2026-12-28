// @vitest-environment jsdom
import * as React from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CartDrawerConnected } from "../cart-drawer-connected";
import { useCartStore } from "@/stores/cart";
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (k: string) => k }));
vi.mock("next/navigation", () => ({ usePathname: () => "/cart" }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useCartStore.setState({ items: [] });
});
it("requests completion prices in the basket currency instead of the default storefront currency", async () => {
  vi.stubGlobal("React", React);
  useCartStore.setState({
    activeChannel: "B2C",
    currency: "AED",
    items: [{ id: "p1", productId: "p1", currency: "SAR", channel: "B2C" } as any],
  });
  const bodies: any[] = [];
  vi.stubGlobal("fetch", async (_url: unknown, init: any) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ success: true, data: [] }));
  });
  render(<CartDrawerConnected />);
  await waitFor(() => expect(bodies[0]?.currency).toBe("SAR"));
});
