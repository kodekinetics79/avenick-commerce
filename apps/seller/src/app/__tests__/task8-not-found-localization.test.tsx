import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
vi.mock("next-intl/server", async () => {
  const actual = await vi.importActual<typeof import("next-intl/server")>("next-intl/server");
  const { createTranslator } = await import("next-intl");
  return {
    ...actual,
    getTranslations: async (namespace: "sellerRelations") =>
      createTranslator({ locale: "ar", messages: ar, namespace }),
  };
});
import NotFound from "../not-found";
afterEach(() => vi.unstubAllGlobals());
it("renders 404 recovery in Arabic through the capability-aware landing route", async () => {
  vi.stubGlobal("React", React);
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="ar" messages={ar} timeZone="UTC">
      {await NotFound()}
    </NextIntlClientProvider>,
  );
  expect(html).toContain(ar.sellerRelations.notFound.headline);
  expect(html).toContain('href="/"');
  expect(html).not.toContain('href="/dashboard"');
});
