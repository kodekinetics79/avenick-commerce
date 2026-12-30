// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
import { SellerBankReveal } from "../seller-bank-reveal";

it("shows when the payout account changed in Arabic", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true, status: 200,
    json: async () => ({ success: true, data: { iban: "SA00", bankName: "B", accountName: "A", updatedAt: "2026-12-20T00:00:00.000Z" } }),
  })));
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(
    <NextIntlClientProvider locale="ar" messages={ar} timeZone="UTC"><SellerBankReveal sellerId="s1" /></NextIntlClientProvider>,
  ));
  await act(async () => container.querySelector("button")!.click());

  expect(container.textContent).toContain(
    new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date("2026-12-20T00:00:00.000Z")),
  );
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
