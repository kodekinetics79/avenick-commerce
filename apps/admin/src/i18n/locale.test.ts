import { describe, expect, it } from "vitest";
import { resolveAdminLocale } from "./locale";

describe("resolveAdminLocale", () => {
  it.each([undefined, "", "bogus", "../../etc/passwd", "AR", "en-US"])(
    "falls back to English for malformed cookie value %j",
    (value) => expect(resolveAdminLocale(value)).toBe("en"),
  );

  it("admits only the two shipped message bundles", () => {
    expect(resolveAdminLocale("en")).toBe("en");
    expect(resolveAdminLocale("ar")).toBe("ar");
  });
});
