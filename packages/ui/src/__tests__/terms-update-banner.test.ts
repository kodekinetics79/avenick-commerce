import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TermsUpdateBanner } from "../terms-update-banner";

const render = (locale: string) =>
  renderToStaticMarkup(
    createElement(TermsUpdateBanner, {
      locale,
      termsHref: "https://shop.example/terms",
      privacyHref: "https://shop.example/privacy",
      accept: async () => true,
    }),
  );

it.each([
  ["en", "Terms of Service", "I agree"],
  ["ar", "شروط الخدمة", "أوافق"],
])("links both documents and offers agreement in %s", (locale, terms, agree) => {
  const html = render(locale);
  expect(html).toContain('href="https://shop.example/terms"');
  expect(html).toContain('href="https://shop.example/privacy"');
  expect(html).toContain(terms);
  expect(html).toMatch(new RegExp(`<button[^>]*>${agree}</button>`));
});
