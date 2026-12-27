import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("never offers a native GET submission for Seller credentials", () => {
  const source = readFileSync(new URL("../page.tsx", import.meta.url), "utf8");
  expect(source).toContain('method="post"');
  expect(source).toContain('action="/login"');
});

it("keeps the real no-JavaScript browser reproducer in Task 8 evidence", () => {
  const source = readFileSync(
    new URL(
      "../../../../../../.superpowers/sdd/2026-12-26-seller-module-audit/reports/task-8-deferred-login.cjs",
      import.meta.url,
    ),
    "utf8",
  );
  expect(source).toContain("javaScriptEnabled: false");
  expect(source).toContain("searchParams.has('password'), false");
});
