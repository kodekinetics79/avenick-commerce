import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function filesBelow(directory: string): string[] {
  return readdirSync(directory).filter((entry) => !entry.startsWith(".") && entry !== "node_modules").flatMap((entry) => {
    const path = resolve(directory, entry);
    return statSync(path).isDirectory() ? filesBelow(path) : [path];
  });
}

describe("route request-body readers", () => {
  it("never buffers an unbounded JSON or text mutation body", () => {
    const apps = resolve(__dirname, "../../../../apps");
    const routeRoots = ["customer", "seller", "admin"].map((app) => resolve(apps, app, "src/app"));
    const offenders = routeRoots.flatMap(filesBelow)
      .filter((file) => file.endsWith("/route.ts"))
      .filter((file) => /await\s+(?:req|request)\.(?:json|text|arrayBuffer|formData)\s*\(/.test(readFileSync(file, "utf8")))
      .map((file) => file.slice(apps.length + 1));

    expect(offenders).toEqual([]);
  });
});
