// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/console/chrome", () => ({ CONTROL_SM: "" }));
vi.mock("../actions", () => ({ adjustStockAction: vi.fn() }));

import { adjustStockAction } from "../actions";
import { AdjustStock } from "../adjust-stock";

it("refuses a cleared count instead of setting the stock to zero", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<AdjustStock stockId="stock" qty={40} reservedQty={0} />));
  await act(async () => container.querySelector("button")!.click());
  const set = async (element: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await set(container.querySelector<HTMLInputElement>('input[type="number"]')!, "");
  await set(container.querySelector<HTMLInputElement>('input[aria-label="reasonLabel"]')!, "cycle count");
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

  expect(adjustStockAction).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("wholeNumber");
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
