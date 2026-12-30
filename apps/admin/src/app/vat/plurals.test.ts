import { createTranslator } from "next-intl";
import { expect, it } from "vitest";
import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";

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

const zatca = createTranslator({ locale: "en", messages: en, namespace: "adminZatca" });

it.each([
  ["documents.footer", "document"],
  ["sellers.footer", "profile"],
  ["invoices.footer", "invoice"],
] as const)("counts one and many in the %s of the e-invoicing lists", (key, noun) => {
  expect(zatca(key, { count: 1 })).toBe(`1 ${noun}`);
  expect(zatca(key, { count: 2 })).toBe(`2 ${noun}s`);
});
