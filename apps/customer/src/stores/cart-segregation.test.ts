import { beforeEach, describe, expect, it } from "vitest";

import { cartItemsForChannel, useCartStore } from "./cart";

const line = (channel: "B2C" | "B2B") => ({
  productId: "product-1",
  channel,
  nameEn: "Valve",
  nameAr: "صمام",
  sku: "VALVE-1",
  qty: 1,
  unitPrice: channel === "B2B" ? 80 : 100,
  sellerId: "seller-1",
  currency: "AED",
});

describe("personal and company cart segregation", () => {
  beforeEach(() => useCartStore.setState({ items: [], activeChannel: "B2C" }));

  it("keeps the same product in independent personal and business baskets", () => {
    useCartStore.getState().addItem(line("B2C"));
    useCartStore.getState().addItem(line("B2B"));

    const state = useCartStore.getState();
    expect(state.items).toHaveLength(2);
    expect(cartItemsForChannel(state.items, "B2C")).toMatchObject([{ channel: "B2C", unitPrice: 100 }]);
    expect(cartItemsForChannel(state.items, "B2B")).toMatchObject([{ channel: "B2B", unitPrice: 80 }]);
    expect(state.activeChannel).toBe("B2B");
  });

  it("clears only the selected account basket", () => {
    useCartStore.getState().addItem(line("B2C"));
    useCartStore.getState().addItem(line("B2B"));
    useCartStore.getState().clearCart();

    expect(cartItemsForChannel(useCartStore.getState().items, "B2B")).toEqual([]);
    expect(cartItemsForChannel(useCartStore.getState().items, "B2C")).toHaveLength(1);
  });
});
