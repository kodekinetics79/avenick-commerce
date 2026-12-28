// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useCartCompletions } from "../use-cart-completions";
import { useCartDrawerStore } from "../cart-drawer-store";
import { useCartStore } from "@/stores/cart";
import type { CartCompletionRow } from "../completions";
afterEach(() => {
  cleanup();
  useCartStore.setState({ items: [] });
  useCartDrawerStore.setState({ completions: [] });
});
const row = (id: string) => ({ id }) as CartCompletionRow;
function basket() {
  useCartStore.setState({
    activeChannel: "B2C",
    items: [{ id: "line", productId: "p1", channel: "B2C" } as any],
  });
}
it("loads fresh recommendations when the commercial loader changes with the same product ids", async () => {
  basket();
  const first = async () => [row("aed")];
  const second = async () => [row("sar")];
  const view = renderHook(({ loader }) => useCartCompletions(loader, true), {
    initialProps: { loader: first },
  });
  await waitFor(() =>
    expect(useCartDrawerStore.getState().completions.map((r) => r.id)).toEqual(["aed"]),
  );
  view.rerender({ loader: second });
  await waitFor(() =>
    expect(useCartDrawerStore.getState().completions.map((r) => r.id)).toEqual(["sar"]),
  );
});
it("recovers when a drawer closes during a request and reopens with the same basket", async () => {
  basket();
  let resolve!: (value: CartCompletionRow[]) => void;
  const pending = new Promise<CartCompletionRow[]>((r) => {
    resolve = r;
  });
  let loads = 0;
  const loader = () => (++loads === 1 ? pending : Promise.resolve([row("fresh")]));
  const view = renderHook(({ active }) => useCartCompletions(loader, active), {
    initialProps: { active: true },
  });
  view.rerender({ active: false });
  await act(async () => resolve([row("stale")]));
  view.rerender({ active: true });
  await waitFor(() =>
    expect(useCartDrawerStore.getState().completions.map((r) => r.id)).toEqual(["fresh"]),
  );
});
