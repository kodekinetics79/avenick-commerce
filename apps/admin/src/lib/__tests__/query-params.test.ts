import { expect, it } from "vitest";
import { normalizeSearchParams } from "../query-params";
it("uses the first repeated filter without throwing and bounds database offsets", () => {
  expect(normalizeSearchParams({ search: [" first ", "second"], page: "1e100" })).toEqual({ search: "first", page: "10000" });
  for (const page of ["Infinity", "NaN", "-10", "0"]) expect(normalizeSearchParams({ page }).page).toBe("1");
  expect(normalizeSearchParams({ search: "x".repeat(500) }).search).toHaveLength(200);
});
