// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("../actions", () => ({ adjustSellerStockAction: vi.fn() }));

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
