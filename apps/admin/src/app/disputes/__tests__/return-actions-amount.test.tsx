// @vitest-environment jsdom
/** The amounts around a refund are written as money in the reader's language. */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import { formatCurrency } from "@avenick/utils";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";
import { ReturnActions } from "../return-actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

afterEach(() => { document.body.innerHTML = ""; vi.unstubAllGlobals(); });

it.each([["en", en], ["ar", ar]] as const)("states the refund limit and the refusal above it as money (%s)", async (locale, messages) => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <ReturnActions returnId="return-a" returnNumber="RET-1" status="APPROVED" orderTotal={315} currency="AED" resaleable={false} itemised />
    </NextIntlClientProvider>,
  ));
  await act(async () => container.querySelector("button")!.click());
  const copy = messages.adminCommerce.returns.actions;
  const money = formatCurrency(315, "AED", locale);
  expect(container.textContent).toContain(copy.amountHint.replace("{amount}", money));

  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount, "400");
    amount.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => container.querySelector("form")!.requestSubmit());
  expect(container.textContent).toContain(copy.amountCeiling.replace("{amount}", money));

  await act(async () => root.unmount());
});
