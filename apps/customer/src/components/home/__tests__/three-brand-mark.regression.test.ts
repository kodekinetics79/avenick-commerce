import { describe, expect, it } from "vitest";
import {
  markFrameLoop,
  markScrollProgress,
  markYaw,
  shouldMountThreeBrandMark,
} from "../three-brand-mark";

describe("the dimensional Avenick mark", () => {
  it("clamps scroll-led rotation progress to the visible journey", () => {
    expect(markScrollProgress(900, 800, 160)).toBe(0.0625);
    expect(markScrollProgress(2_000, 800, 160)).toBe(0);
    expect(markScrollProgress(-300, 800, 160)).toBe(1);
  });

  it("mounts WebGL only after intersection and never in forced-colors mode", () => {
    expect(shouldMountThreeBrandMark(false, false)).toBe(false);
    expect(shouldMountThreeBrandMark(true, false)).toBe(true);
    expect(shouldMountThreeBrandMark(true, true)).toBe(false);
  });

  it("renders continuously only while visible and motion is allowed", () => {
    expect(markFrameLoop(false, true, true)).toBe("always");
    expect(markFrameLoop(true, true, true)).toBe("demand");
    expect(markFrameLoop(false, false, true)).toBe("demand");
    expect(markFrameLoop(false, true, false)).toBe("demand");
  });

  it("keeps the brand face readable throughout the scroll arc", () => {
    expect(markYaw(0, 0)).toBeCloseTo(-0.35);
    expect(markYaw(0.5, 0)).toBeCloseTo(0);
    expect(markYaw(1, 0)).toBeCloseTo(0.35);
    expect(markYaw(0.5, 0.1)).toBeCloseTo(0.1);
  });
});
