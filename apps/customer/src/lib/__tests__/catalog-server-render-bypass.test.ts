import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const files = [
  "src/app/products/page.tsx",
  "src/app/search/page.tsx",
  "src/app/deals/page.tsx",
  "src/app/categories/[slug]/page.tsx",
];

describe("server-rendered catalogue reads", () => {
  it.each(files)("%s does not route its page render through the public API throttle", (file) => {
    const source = readFileSync(resolve(process.cwd(), file), "utf8");
    expect(source).not.toContain("fetchBackendJson");
    expect(source).not.toContain('"/api/products');
    expect(source).toContain("readCatalogPage");
  });
});
