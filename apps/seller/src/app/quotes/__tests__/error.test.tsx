import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import QuoteError from "../error";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

describe("quote page recovery", () => {
  it.each([
    ["en", en, "We couldn't load this quote page", "Try again"],
    ["ar", ar, "تعذّر تحميل صفحة عروض الأسعار", "حاول مرة أخرى"],
  ] as const)("renders a localized retry and a safe reference in %s", (locale, messages, title, retry) => {
    const error = Object.assign(new Error("secret backend configuration"), { digest: "abc123" });
    const html = renderToStaticMarkup(
      createElement(NextIntlClientProvider, { locale, messages, timeZone: "UTC", children:
        createElement(QuoteError, { error, reset: () => {} }),
      }),
    );
    expect(html).toContain(title.replace("'", "&#x27;"));
    expect(html).toContain(retry);
    expect(html).toContain("abc123");
    expect(html).not.toContain(error.message);
    expect(html).toContain('href="/dashboard"');
  });
});
