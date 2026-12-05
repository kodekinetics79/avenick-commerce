import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(fileURLToPath(new URL("../route.ts", import.meta.url)), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");

describe("business join identity separation", () => {
  it("stores requested authority only on the join request", () => {
    const userCreate = source.match(/tx\.user\.create\(\{[\s\S]*?\n\s*\}\);/)?.[0] ?? "";
    const requestCreate =
      source.match(/tx\.companyJoinRequest\.create\(\{[\s\S]*?\n\s*\}\);/)?.[0] ?? "";

    expect(userCreate).toContain('role: "CONSUMER"');
    expect(userCreate).not.toContain("role: requestedRole");
    expect(requestCreate).toContain("requestedRole");
  });
});
