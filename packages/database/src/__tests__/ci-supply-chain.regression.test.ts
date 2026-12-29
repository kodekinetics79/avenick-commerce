import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const workflow = () => readFileSync(join(repoRoot, ".github/workflows/ci.yml"), "utf8");

describe("CI supply chain", () => {
  it("gives the workflow token read access to contents and nothing else", () => {
    expect(workflow()).toMatch(/^permissions:\n {2}contents: read\n(?! )/m);
    expect(workflow(), "no job widens the token").not.toMatch(/^ +permissions:/m);
  });

  it("fails on critical advisories in shipped code and only reports the rest", () => {
    // Dev tooling is reported, not gated: it carries criticals that only a
    // major upgrade clears, and none of it is deployed.
    expect(workflow()).toMatch(/run: pnpm audit --prod --audit-level=critical$/m);
    expect(workflow()).toMatch(/pnpm audit --audit-level=high \|\| echo "::warning::/);
  });

  it("has dependabot watching packages and actions", () => {
    const path = join(repoRoot, ".github/dependabot.yml");
    expect(existsSync(path)).toBe(true);
    const config = readFileSync(path, "utf8");
    expect(config).toContain("package-ecosystem: npm");
    expect(config).toContain("package-ecosystem: github-actions");
  });
});
