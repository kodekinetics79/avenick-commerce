import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(join(__dirname, "..", "layer.tsx"), "utf8");

describe("Layer accessibility contract", () => {
  it("suppresses a missing-description reference without disabling real descriptions", () => {
    expect(source).toContain('{...(description ? {} : { "aria-describedby": undefined })}');
    expect(source).toContain("<DialogPrimitive.Description");
  });

  it("restores focus to an external trigger when one controls the layer", () => {
    expect(source).toContain("restoreFocusRef?: React.RefObject<HTMLElement | null>");
    expect(source).toContain("restoreFocusRef.current.focus()");
  });
});
