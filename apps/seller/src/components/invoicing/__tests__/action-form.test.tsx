import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withZatcaMessages } from "@avenick/utils/zatca-messages";
import own from "../../../../messages/en.json";
import { ActionForm } from "../action-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const en = { ...own, sellerInvoicing: withZatcaMessages(own.sellerInvoicing, "en") };

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

// What the browser holds before the page is interactive is the server's markup.
// A submit at that moment must not put a one-time code in the URL.
const serverMarkup = () =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <ActionForm action={async () => ({})} submitLabel="Connect">
        <input name="otp" />
      </ActionForm>
    </NextIntlClientProvider>,
  );

it("would post, never get, if the browser submitted it by itself", () => {
  expect(serverMarkup()).toMatch(/<form[^>]*method="post"/);
});

it("cannot be submitted until it is mounted", () => {
  expect(serverMarkup()).toMatch(/<button[^>]*disabled=""[^>]*type="submit"|<button[^>]*type="submit"[^>]*disabled=""/);
});
