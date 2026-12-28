// @vitest-environment jsdom
import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCartStore } from "@/stores/cart";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("../use-b2b-t", () => ({ useB2BT: () => (key: string) => key }));
import { ReorderButton } from "../reorder-button";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); useCartStore.setState({ items: [] }); });

it("reprices repeated product lines as one cart selection without losing quantity", async () => {
  vi.stubGlobal("React", React);
  const fetch = vi.fn(async (_url: unknown, options: RequestInit) => {
    const items = JSON.parse(String(options.body)).items as Array<{ productId: string; quantity: number }>;
    return { ok: true, json: async () => ({ success: true, data: { currency: "AED", lines: items.map((item) => ({
      productId: item.productId, qty: item.quantity, unitPrice: item.quantity >= 5 ? 15 : 20,
      slug: "pump", channel: "B2B", nameEn: "Pump", nameAr: "Pump", sku: "PUMP", moq: 1, vatRate: 5, sellerId: "supplier", currency: "AED",
    })) } }) };
  });
  vi.stubGlobal("fetch", fetch);
  useCartStore.setState({ items: [] });
  render(<ReorderButton items={[3, 3].map((qty) => ({ productId: "pump", qty, sku: "PUMP", nameEn: "Pump" }))} />);
  fireEvent.click(screen.getByRole("button"));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/cart?channel=B2B"));
  expect(useCartStore.getState().items).toMatchObject([{ productId: "pump", qty: 6, unitPrice: 15 }]);
});
