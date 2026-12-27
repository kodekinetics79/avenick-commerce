import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const registry = JSON.parse(
  readFileSync(
    new URL("../../../../../ops/release/frontend-availability.json", import.meta.url),
    "utf8",
  ),
);
const screens = registry.apps.seller.screens;
// Release consumers must not classify implemented upload/edit/contact workflows as absent.
it.each([
  ["/documents", "limited", /storage/i],
  ["/settings", "limited", /owner/i],
  ["/support/contact", "read_only", /ticket/i],
])(
  "declares the implemented %s surface with its actual boundary",
  (route, availability, limitation) => {
    expect(screens[route].availability).toBe(availability);
    expect(screens[route].limitation).toMatch(limitation as RegExp);
  },
);
it.each(["/compliance", "/onboarding"])(
  "does not declare connected document delivery absent from %s",
  (route) => {
    expect(screens[route].limitation).not.toMatch(/document (?:upload|delivery).*unavailable/i);
    expect(screens[route].limitation).toMatch(/document center/i);
  },
);
it("describes the listing-issue queue without misidentifying it as the CSV importer", () => {
  expect(screens["/issues"].limitation).toMatch(/listing/i);
  expect(screens["/issues"].limitation).not.toMatch(/CSV imports/);
});
it("includes command palette destinations in the release navigation contract", () => {
  expect(registry.apps.seller.navigationSources).toContain(
    "apps/seller/src/components/command-palette.tsx",
  );
});
it("does not deny supported permission-gated opening inventory on new listings", () => {
  expect(screens["/products/new"].limitation).not.toMatch(/inventory creation.*unavailable/);
  expect(screens["/products/new"].limitation).toMatch(/opening stock/i);
});
it.each(["/products", "/products/[id]/edit"])("qualifies review requirements for %s rather than claiming every save resets approval", (route) => {
  expect(screens[route].limitation).toMatch(/material/i);
});
it("declares existing seller conversations and limits buyer visibility to RFQ-linked threads", () => {
  expect(screens["/messages"].limitation).not.toMatch(/RFQ inbox only/);
  expect(screens["/messages"].limitation).toMatch(/RFQ-linked/);
  expect(screens["/messages"].limitation).toMatch(/general threads/i);
});
