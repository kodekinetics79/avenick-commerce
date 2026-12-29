import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locale: "ar", businessNameAr: "أكمي للتوريد" as string | null }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next-intl/server", () => ({ getLocale: async () => state.locale, getTranslations: async () => (key: string) => key }));
vi.mock("@avenick/database", () => ({
  listApprovedLicencesMissingExpiry: async () => [
    { id: "d1", fileName: "licence.pdf", seller: { id: "s1", businessNameEn: "Acme Supply", businessNameAr: state.businessNameAr } },
  ],
}));

import { MissingExpiryNotice } from "./missing-expiry-notice";

const render = async () => {
  vi.stubGlobal("React", React);
  return renderToStaticMarkup(<>{await MissingExpiryNotice()}</>);
};

it("names the supplier in Arabic to an Arabic admin", async () => {
  expect(await render()).toContain("أكمي للتوريد");
});

it("falls back to the English name", async () => {
  state.businessNameAr = null;
  expect(await render()).toContain("Acme Supply");
});
