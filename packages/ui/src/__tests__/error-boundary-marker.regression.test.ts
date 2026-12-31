import { existsSync, readdirSync, readFileSync } from "node:fs";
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
    // Only the route trees: a recursive listing of `apps` walks node_modules and times out in CI.
    const boundaries = readdirSync(apps)
      .map((app) => path.join(app, "src", "app"))
      .filter((routes) => existsSync(path.join(apps, routes)))
      .flatMap((routes) => readdirSync(path.join(apps, routes), { recursive: true, encoding: "utf8" }).map((file) => path.join(routes, file)))
      .filter((file) => /[\\/](global-)?error\.tsx$/.test(file));
    expect(boundaries.length).toBeGreaterThanOrEqual(6);
    expect(boundaries.filter((file) => !readFileSync(path.join(apps, file), "utf8").includes("data-error-boundary"))).toEqual([]);
  });
});
