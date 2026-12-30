import { describe, expect, it } from "vitest";
import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";

/* WCAG 2.5.3: an aria-label contains the words people see on the button, in order. */
const words = (text: string) =>
  ` ${text.normalize("NFKD").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().toLowerCase()} `;

describe.each([["en", en], ["ar", ar]] as const)("label in name (%s)", (_locale, { sellerOps }) => {
  it.each(["approve", "reject"] as const)("return %s button", (verb) => {
    expect(words(sellerOps.returns[`${verb}Aria`])).toContain(words(sellerOps.returns[verb]));
  });
});
