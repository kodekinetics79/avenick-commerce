import { describe, expect, it } from "vitest";
import {
  getSpatialCommerceRuntime,
  shouldBlockSpatialCommerceRequest,
} from "./spatial-commerce-flag";

describe("spatial commerce feature flag", () => {
  it("is disabled by default", () => {
    expect(getSpatialCommerceRuntime({})).toEqual({ enabled: false });
  });

  it("never exposes a synthetic catalogue, even when the fixture flag is set", () => {
    expect(getSpatialCommerceRuntime({
      NODE_ENV: "test",
      SPATIAL_COMMERCE_3D_ENABLED: "true",
      SPATIAL_COMMERCE_FIXTURES: "true",
    })).toEqual({ enabled: true });
  });

  it("cannot enable fixtures in a Vercel preview or production build", () => {
    for (const VERCEL_ENV of ["preview", "production"]) {
      expect(getSpatialCommerceRuntime({
        NODE_ENV: "production",
        VERCEL_ENV,
        SPATIAL_COMMERCE_3D_ENABLED: "true",
        SPATIAL_COMMERCE_FIXTURES: "true",
      })).toEqual({ enabled: true });
    }
  });
});

describe("shouldBlockSpatialCommerceRequest", () => {
  it("blocks canonical and trailing-slash routes before auth when disabled", () => {
    expect(shouldBlockSpatialCommerceRequest("/b2b/spatial-commerce", {})).toBe(true);
    expect(shouldBlockSpatialCommerceRequest("/b2b/spatial-commerce/", {})).toBe(true);
  });

  it("does not intercept enabled or unrelated routes", () => {
    expect(
      shouldBlockSpatialCommerceRequest("/b2b/spatial-commerce", {
        SPATIAL_COMMERCE_3D_ENABLED: "true",
      }),
    ).toBe(false);
    expect(shouldBlockSpatialCommerceRequest("/b2b", {})).toBe(false);
  });
});
