import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** An error can quote what it was working on, so only errorTag() of one reaches a log. */
describe("what the invoicing services log", () => {
  const services = join(__dirname, "../services");
  const files = readdirSync(services).filter((name) => name.startsWith("zatca-") && name.endsWith(".ts"));

  it.each(files)("%s passes no error object or message to the console", (file) => {
    const calls = readFileSync(join(services, file), "utf8").match(/console\.\w+\(.*\)/g) ?? [];
    for (const call of calls) expect(call).not.toMatch(/,\s*[\w.]*(error|reason)\s*\)|\.message|\$\{(error|cause)\b/);
  });
});
