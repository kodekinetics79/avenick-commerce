import { createTranslator } from "next-intl";
import { expect, it } from "vitest";
import ar from "../../../messages/ar.json";

const t = createTranslator({ locale: "ar", messages: ar, namespace: "adminCommerce.vat" });

it.each([
  [1, "سجل فاتورة محفوظ"],
  [2, "سجلا فاتورة محفوظان"],
  [3, "سجلات فواتير محفوظة"],
  [11, "سجل فاتورة محفوظًا"],
  [100, "سجل فاتورة محفوظ"],
])("words %i invoice record(s) in the right Arabic form", (count, phrase) => {
  expect(t.markup("invoices.footer", { total: String(count), count, n: (chunks) => chunks })).toBe(`${count} ${phrase}`);
});
