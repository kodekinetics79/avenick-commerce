// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("../actions", () => ({ adjustSellerStockAction: vi.fn() }));

import { adjustSellerStockAction } from "../actions";
import { AdjustStock } from "../adjust-stock";

it("starts the quantity box empty so Receive cannot add the current stock again", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<AdjustStock stockId="stock" currentQty={40} reservedQty={0} />));
  await act(async () => container.querySelector("button")!.click());

  const quantity = container.querySelector<HTMLInputElement>('input[name="quantity"]')!;
  expect(quantity.value).toBe("");
  expect(quantity.required).toBe(true);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("keeps the chosen type and quantity after a refused save, so a retry cannot overwrite stock", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(adjustSellerStockAction).mockResolvedValue({ error: "reserved" });
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<AdjustStock stockId="stock" currentQty={40} reservedQty={0} />));
  await act(async () => container.querySelector("button")!.click());
  const type = container.querySelector<HTMLSelectElement>("select")!;
  const quantity = container.querySelector<HTMLInputElement>('input[name="quantity"]')!;
  type.value = "IN";
  quantity.value = "2";
  await act(async () => container.querySelector("form")!.requestSubmit());

  expect(container.querySelector('[role="alert"]'), "setup: the refusal is shown").toBeTruthy();
  expect([type.value, quantity.value]).toEqual(["IN", "2"]);
  const sent = vi.mocked(adjustSellerStockAction).mock.calls[0]![2];
  expect([sent.get("type"), sent.get("quantity"), sent.get("expectedQty")]).toEqual(["IN", "2", "40"]);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
