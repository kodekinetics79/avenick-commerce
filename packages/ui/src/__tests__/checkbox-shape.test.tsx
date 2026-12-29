import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The portal's --radius-sm is half the box or more, so `rounded` drew a 16px
// checkbox as a circle, which reads as a radio button.
it("keeps a checkbox square-cornered, whatever the portal radius is", () => {
  const source = readFileSync(new URL("../checkbox.tsx", import.meta.url), "utf8");
  expect(source).toContain("rounded-[4px]");
  expect(source).not.toMatch(/\srounded\s/);
});
