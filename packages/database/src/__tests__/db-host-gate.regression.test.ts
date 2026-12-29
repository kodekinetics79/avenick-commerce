import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("../../", import.meta.url));
const REMOTE = "postgresql://u:sekret-value@db.example.invalid:5432/app";
const LOCAL = "postgresql://u:p@localhost:5432/app";

const temps: string[] = [];
afterEach(() => temps.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A throwaway project: package.json plus whatever .env files a case needs. */
function fixture(files: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "host-gate-"));
  temps.push(dir);
  mkdirSync(join(dir, "prisma"));
  for (const [name, body] of Object.entries({ "package.json": "{}", ...files })) writeFileSync(join(dir, name), body);
  return dir;
}

/** The ambient environment minus everything that decides the gate. */
function cleanEnv(extra: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of ["DATABASE_URL", "DIRECT_URL", "I_KNOW_THIS_HITS_PRODUCTION", "NODE_ENV", "CI"]) delete env[key];
  return { ...env, ...extra };
}

function run(script: string, args: string[], env: NodeJS.ProcessEnv, cwd = packageDir) {
  const tsx = script.endsWith(".ts") ? ["--import", "tsx"] : [];
  const result = spawnSync(process.execPath, [...tsx, join(packageDir, script), ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 40_000,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe("database host gate", () => {
  const load = () => import("../../scripts/host-gate.mjs");

  it.each([
    LOCAL,
    "postgresql://u:p@127.0.0.1/app",
    "postgresql://u:p@[::1]:5432/app",
    "postgresql://u@localhost/app?host=/var/run/postgresql",
    "postgresql:///app?host=/tmp",
  ])("treats %s as local", async (url) => {
    const { isLocalDatabaseUrl } = await load();
    expect(isLocalDatabaseUrl(url)).toBe(true);
  });

  it.each([
    REMOTE,
    "postgresql://u:p@ep-x.neon.tech/app?application_name=localhost",
    "postgresql://u:p@localhost.example.invalid/app",
    // The query parameter overrides the authority, so it is what must be judged.
    "postgresql://u:p@localhost/app?host=db.example.invalid",
    "prisma://accelerate.example.invalid/?api_key=x",
    "not a url",
    "",
  ])("treats %j as not local", async (url) => {
    const { isLocalDatabaseUrl } = await load();
    expect(isLocalDatabaseUrl(url)).toBe(false);
  });

  it("refuses when any connection string is remote, or none is known", async () => {
    const { checkDatabaseTarget } = await load();
    const projectDir = fixture();
    expect(checkDatabaseTarget({ env: { DATABASE_URL: LOCAL, DIRECT_URL: LOCAL }, projectDir }).allowed).toBe(true);
    expect(checkDatabaseTarget({ env: { DATABASE_URL: LOCAL, DIRECT_URL: REMOTE }, projectDir }).allowed).toBe(false);
    expect(checkDatabaseTarget({ env: {}, projectDir }).allowed).toBe(false);
    expect(
      checkDatabaseTarget({ env: { DATABASE_URL: REMOTE, I_KNOW_THIS_HITS_PRODUCTION: "1" }, projectDir }).allowed,
    ).toBe(true);
  });

  it("reads .env files the way Prisma does, with the environment taking precedence", async () => {
    const { checkDatabaseTarget } = await load();
    const fromRoot = fixture({ ".env": `DATABASE_URL="${REMOTE}"\n` });
    expect(checkDatabaseTarget({ env: {}, projectDir: fromRoot }).allowed).toBe(false);
    expect(checkDatabaseTarget({ env: { DATABASE_URL: LOCAL }, projectDir: fromRoot }).allowed).toBe(true);
    const fromSchemaDir = fixture({ ".env": `DATABASE_URL="${LOCAL}"\n`, "prisma/.env": `DIRECT_URL=${REMOTE}\n` });
    expect(checkDatabaseTarget({ env: {}, projectDir: fromSchemaDir }).allowed).toBe(false);
  });
});

describe("require-ack", () => {
  const ack = { I_KNOW_THIS_HITS_PRODUCTION: "1" };

  it("names the host found in .env without printing credentials", () => {
    const cwd = fixture({ ".env": `DATABASE_URL="${REMOTE}"\n` });
    const { status, output } = run("scripts/require-ack.mjs", [], cleanEnv(ack), cwd);
    expect(status).toBe(0);
    expect(output).toContain("db.example.invalid");
    expect(output).not.toContain("sekret-value");
  });

  it("refuses when the target is unknown", () => {
    const { status, output } = run("scripts/require-ack.mjs", [], cleanEnv(ack), fixture());
    expect(status).toBe(1);
    expect(output).toContain("BLOCKED");
  });

  it("refuses when the connection string cannot be parsed", () => {
    const cwd = fixture({ ".env": "DATABASE_URL=nonsense\n" });
    expect(run("scripts/require-ack.mjs", [], cleanEnv(ack), cwd).status).toBe(1);
  });
});

/**
 * Each of these writes rows an operator would not want on a live database. The
 * host is under .invalid, so nothing can be reached even if a gate is missing.
 */
describe("scripts refuse a remote database", () => {
  const remote = { DATABASE_URL: REMOTE, DIRECT_URL: REMOTE, TEST_PERSONA_PASSWORD: "x".repeat(16) };

  it.each([
    ["scripts/reset-test-personas.mjs", ["apply"], {}],
    ["scripts/seed-shipping-zones.mjs", [], {}],
    ["scripts/reconcile-demo-catalog-assets.ts", [], {}],
    ["prisma/seed.ts", [], {}],
    [
      "prisma/import-pilot-catalog.ts",
      ["--demo-quote-supplier", "--apply"],
      { PILOT_CATALOG_IMPORT: "1", PILOT_IMPORT_ACTOR_ID: "actor" },
    ],
  ] as const)("%s", (script, args, extra) => {
    const { status, output } = run(script, [...args], cleanEnv({ ...remote, ...extra }));
    expect(output).toContain("BLOCKED");
    expect(output).not.toContain("sekret-value");
    expect(status).toBe(1);
  });
});
