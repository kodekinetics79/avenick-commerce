import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertProductionSecretIsNotPlaceholder } from "../app-secret";

const root = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8");
// Read from the example file, so editing the placeholder there cannot drift.
const PLACEHOLDER = /^AUTH_SECRET="([^"]+)"/m.exec(root(".env.example"))![1]!;

afterEach(() => vi.unstubAllEnvs());

function env(values: Record<string, string>) {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PHASE", "");
  vi.stubEnv("AUTH_SECRET", "a-real-secret");
  vi.stubEnv("NEXTAUTH_SECRET", "");
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

describe("production placeholder secret", () => {
  it.each(["AUTH_SECRET", "NEXTAUTH_SECRET"])("refuses the .env.example placeholder in %s", (name) => {
    env({ [name]: PLACEHOLDER });
    expect(assertProductionSecretIsNotPlaceholder).toThrow(name);
  });

  it.each([
    ["a short secret", { AUTH_SECRET: "x" }],
    ["an unset secret", { AUTH_SECRET: "" }],
    ["development", { NODE_ENV: "development", AUTH_SECRET: PLACEHOLDER }],
    ["next build", { NEXT_PHASE: "phase-production-build", AUTH_SECRET: PLACEHOLDER }],
  ])("allows %s", (_label, values) => {
    env(values);
    expect(assertProductionSecretIsNotPlaceholder).not.toThrow();
  });

  it.each(["customer", "seller", "admin"])("is checked when the %s server starts", (app) => {
    expect(root(`apps/${app}/src/instrumentation.ts`)).toContain("assertProductionSecretIsNotPlaceholder()");
  });
});
