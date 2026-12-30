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

function markup(
  status: string,
  panel: "approve" | "reject" | "refund" | null,
  locale: "en" | "ar" = "en",
  goods: { resaleable?: boolean; itemised?: boolean } = {},
) {
  vi.stubGlobal("React", React);
  openPanel = panel;
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} timeZone="UTC" messages={locale === "en" ? en : ar}>
      <ReturnActions returnId="return-a" returnNumber="RET-1" status={status} orderTotal={105} currency="AED" resaleable={goods.resaleable ?? false} itemised={goods.itemised ?? true} />
    </NextIntlClientProvider>,
);
}

const render = (...args: Parameters<typeof markup>) => markup(...args).replace(/<[^>]*>/g, " ");

/** What an operator reads or hears: text nodes and the labelling attributes. */
function words(html: string) {
  const attributes = [...html.matchAll(/(?:aria-label|placeholder|title|alt)="([^"]*)"/g)].map((match) => match[1]);
  return [html.replace(/<[^>]*>/g, " "), ...attributes].join(" ").replace(/RET-1|AED|&[a-z#0-9]+;/g, "");
}

describe("return decision controls in Arabic", () => {
  it.each([
    ["REQUESTED", null], ["REQUESTED", "approve"], ["REQUESTED", "reject"],
    ["APPROVED", null], ["APPROVED", "refund"], ["RECEIVED", "refund"],
    ["IN_TRANSIT", null], ["REFUNDED", null],
  ] as const)("shows no English for a %s return with the %s panel", (status, panel) => {
    expect(words(markup(status, panel, "ar")).match(/[A-Za-z]{2,}/g)).toBeNull();
  });
});

describe("refund confirmation", () => {
  it.each([["en", en], ["ar", ar]] as const)("says before confirming that unreceived goods are not restocked (%s)", (locale, messages) => {
    const note = (messages.adminCommerce.returns as { actions?: { notReceived?: string } }).actions?.notReceived;
    expect(note).toBeTruthy();
    expect(render("APPROVED", "refund", locale)).toContain(note);
    expect(render("RECEIVED", "refund", locale)).not.toContain(note);
  });
});

describe("whether a refund puts the units back into stock", () => {
  const notes = (messages: typeof en) =>
    messages.adminCommerce.returns.actions as unknown as Record<"willRestock" | "willRestockUnitemised" | "willNotRestock", string>;

  it.each([["en", en], ["ar", ar]] as const)("is stated before a received return is refunded (%s)", (locale, messages) => {
    const { willRestock, willRestockUnitemised, willNotRestock } = notes(messages as typeof en);
    for (const note of [willRestock, willRestockUnitemised, willNotRestock]) expect(note).toBeTruthy();

    const sellable = render("RECEIVED", "refund", locale, { resaleable: true });
    expect(sellable).toContain(willRestock);
    expect(sellable).not.toContain(willNotRestock);

    const unsellable = render("RECEIVED", "refund", locale, { resaleable: false });
    expect(unsellable).toContain(willNotRestock);
    expect(unsellable).not.toContain(willRestock);

    // With no lines recorded, only a refund of everything sold says which units came back.
    const unitemised = render("RECEIVED", "refund", locale, { resaleable: true, itemised: false });
    expect(unitemised).toContain(willRestockUnitemised);
    expect(unitemised).not.toContain(willRestock);
  });
});
