import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { withZatcaMessages } from "@avenick/utils/zatca-messages";

const folder = resolve(dirname(fileURLToPath(import.meta.url)), "../invoicing");
const keys = readdirSync(folder).flatMap((file) =>
  [...readFileSync(resolve(folder, file), "utf8").matchAll(/\bt\(\s*"([A-Za-z0-9_.]+)"/g)].map((match) => match[1]!),
);

// The shared screens are given each portal's translator, so no portal's own scan sees the keys they ask for.
describe("the shared invoicing screens", () => {
  it.each(["en", "ar"])("ask only for words both portals are served in %s", (locale) => {
    expect(keys.length).toBeGreaterThan(50);
    const tree = withZatcaMessages({}, locale);
    const missing = keys.filter((key) => {
      const value = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);
      return typeof value !== "string";
    });
    expect(missing).toEqual([]);
  });
});
