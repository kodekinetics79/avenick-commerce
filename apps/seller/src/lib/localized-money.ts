import { formatCurrency, type SupportedCurrency } from "@avenick/utils";

/**
 * Money in the reader's language, with an optional sign in front. In Arabic a
 * left-to-right mark holds the sign before the digits; without it the sign is
 * laid out after the amount. formatCurrency prints an unrecognised currency code
 * verbatim, so the code is passed through rather than replaced.
 */
export function formatMoney(amount: number, currency: string, locale: string, sign: "" | "+" | "−" = "") {
  const text = formatCurrency(amount, currency as SupportedCurrency, locale === "ar" ? "ar" : "en");
  return sign && locale === "ar" ? `\u200E${sign}${text}` : `${sign}${text}`;
}
