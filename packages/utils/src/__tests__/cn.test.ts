import { describe, expect, it } from "vitest";
import { cn } from "../cn";

describe("cn", () => {
  it("keeps the shared type scale alongside a text colour", () => {
    expect(cn("text-meta", "text-primary-foreground")).toBe(
      "text-meta text-primary-foreground",
    );
  });

  it("still resolves two shared type-scale classes", () => {
    expect(cn("text-meta", "text-ui", "text-ink-1")).toBe("text-ui text-ink-1");
  });
});
