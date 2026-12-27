import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("never offers a native GET submission for Seller credentials", () => {
  const source = readFileSync(new URL("../page.tsx", import.meta.url), "utf8");
  expect(source).toContain('method="post"');
  expect(source).toContain('action="/login"');
});
