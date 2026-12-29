import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

// The panels open on a click and this suite renders to a string, so the first
// null-initialised state of the component (its open panel) is seeded instead.
let openPanel: string | null = null;
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const useState = (initial: unknown) => {
    const seeded = initial === null && openPanel ? openPanel : initial;
    if (initial === null) openPanel = null;
    return actual.useState(seeded);
  };
  return { ...actual, default: actual, useState };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { ReturnActions } from "../return-actions";

function render(status: string, panel: "approve" | "reject" | "refund" | null, locale: "en" | "ar" = "en") {
  vi.stubGlobal("React", React);
  openPanel = panel;
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} timeZone="UTC" messages={locale === "en" ? en : ar}>
      <ReturnActions returnId="return-a" returnNumber="RET-1" status={status} orderTotal={105} currency="AED" />
    </NextIntlClientProvider>,
  ).replace(/<[^>]*>/g, " ");
}

describe("refund confirmation", () => {
  it.each([["en", en], ["ar", ar]] as const)("says before confirming that unreceived goods are not restocked (%s)", (locale, messages) => {
    const note = (messages.adminCommerce.returns as { actions?: { notReceived?: string } }).actions?.notReceived;
    expect(note).toBeTruthy();
    expect(render("APPROVED", "refund", locale)).toContain(note);
    expect(render("RECEIVED", "refund", locale)).not.toContain(note);
  });
});
