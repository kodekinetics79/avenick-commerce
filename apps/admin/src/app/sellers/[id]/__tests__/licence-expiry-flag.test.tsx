/** The expiry date a reviewer reads is written in their language, year included. Prisma hands over a Date. */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterAll, expect, it, vi } from "vitest";
import { formatCalendarDate } from "@avenick/utils";
import en from "../../../../../messages/en.json";
import ar from "../../../../../messages/ar.json";
import { LicenceExpiryFlag } from "../licence-expiry-flag";

vi.stubGlobal("React", React);
afterAll(() => vi.unstubAllGlobals());

const expiryDate = new Date("2027-01-14T00:00:00Z");

it.each([["en", en], ["ar", ar]] as const)("writes the licence expiry date in the reader's language (%s)", (locale, messages) => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <LicenceExpiryFlag doc={{ type: "TRADE_LICENSE", status: "APPROVED", expiryDate }} />
    </NextIntlClientProvider>,
  );
  expect(html).toContain(messages.adminReview.licenceExpiry.expires.replace("{date}", formatCalendarDate(expiryDate, locale)));
});
