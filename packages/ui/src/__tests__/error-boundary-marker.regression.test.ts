import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * An error boundary answers HTTP 200, so the e2e page check can only tell that
 * one rendered by its `data-error-boundary` marker. A boundary without it lets a
 * broken page pass as a healthy one.
 */
const apps = path.resolve(__dirname, "../../../../apps");

describe("portal error boundaries", () => {
  it("all carry the marker the e2e page check looks for", () => {
    const boundaries = readdirSync(apps, { recursive: true, encoding: "utf8" }).filter(
      (file) => /[\\/]src[\\/]app[\\/](.*[\\/])?(global-)?error\.tsx$/.test(file) && !file.includes("node_modules"),
    );
    expect(boundaries.length).toBeGreaterThanOrEqual(6);
    expect(boundaries.filter((file) => !readFileSync(path.join(apps, file), "utf8").includes("data-error-boundary"))).toEqual([]);
  });
});
