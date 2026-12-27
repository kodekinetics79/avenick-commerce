import { createTranslator } from "next-intl";
import { it, expect } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
it.each([
  ["en", en, /read-only|cannot change|no per-location/i, /permission/i],
  ["ar", ar, /للقراءة فقط|دون أن تغيّرها|لا تتوفر/, /صلاحية/],
] as const)(
  "describes connected inventory adjustment truthfully in %s",
  (locale, messages, obsolete, permission) => {
    const t = createTranslator({ locale, messages, namespace: "sellerCatalog" });
    const values = {
      count: 2,
      n: "2",
      reserved: "1",
      limit: "100",
      link: (chunks: string) => chunks,
    };
    for (const key of [
      "inventory.dateline",
      "form.stock.split",
      "edit.splitStock.plain",
      "edit.splitStock.withReserved",
    ] as const) {
      const text = t.markup(key, values);
      expect(text).not.toMatch(obsolete);
      expect(text).toMatch(permission);
    }
  },
);
