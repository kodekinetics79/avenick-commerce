import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import { B2B_MESSAGES } from "@/components/b2b/messages";

/*
 * WCAG 2.5.3: a control's aria-label must contain the words people see on it, in
 * order, or speech users cannot name it. axe compares whole words this way.
 */
const words = (text: string) =>
  ` ${text.normalize("NFKD").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().toLowerCase()} `;

describe.each([
  ["en", en, B2B_MESSAGES.en],
  ["ar", ar, B2B_MESSAGES.ar],
] as const)("label in name (%s)", (locale, messages, b2b) => {
  it.each([
    ["new RFQ link", b2b["shell.newRfq"], b2b["shell.newRfqFull"]],
    ["reorder", b2b["lists.reorder"], b2b["lists.reorder.enabled"]],
    ["reorder, disabled", b2b["lists.reorder"], b2b["lists.reorder.disabled"]],
    ["view invoice", messages.einvoicing.view, messages.einvoicing.viewLabel],
    ["invoice XML", messages.einvoicing.xml, messages.einvoicing.xmlLabel],
    ["remove from cart", messages.cart.remove, messages.cart.removeNamed],
  ])("%s", (_control, visible, name) => {
    expect(words(name)).toContain(words(visible));
  });

  it.each([1, 2, 5, 11, 100])("cart link says the %i its badge shows", (count) => {
    const t = createTranslator({ locale, messages });
    const badge = count > 99 ? "99+" : String(count);
    expect(words(t("nav.cartWithCount", { count, n: badge }))).toContain(words(badge));
  });
});
