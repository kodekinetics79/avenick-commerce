import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { VatNumberFact } from "../vat-number-fact";

const render = (vatNumber: unknown) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <VatNumberFact vatNumber={vatNumber} />
    </NextIntlClientProvider>,
  );

describe("the VAT number on the seller record an admin approves", () => {
  beforeAll(() => vi.stubGlobal("React", React));
  afterAll(() => vi.unstubAllGlobals());

  it("shows the number the seller registered", () => {
    expect(render("100000000000003")).toContain("100000000000003");
  });

  it("says so when none is recorded", () => {
    expect(render(null)).toContain("Not recorded");
  });
});
