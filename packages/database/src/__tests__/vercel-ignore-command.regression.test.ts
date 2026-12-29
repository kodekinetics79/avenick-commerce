import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const APPS = ["customer", "seller", "admin"] as const;

/** Vercel reads exit 0 as "skip this deployment" and 1 as "build it". */
const SKIP = 0;
const BUILD = 1;

const ignoreCommand = (app: string) =>
  (JSON.parse(readFileSync(join(repoRoot, `apps/${app}/vercel.json`), "utf8")) as { ignoreCommand: string })
    .ignoreCommand;

let repo: string;
let outside: string;
let base: string;
let appChanged: string;

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd: repo,
    env: gitEnv,
    encoding: "utf8",
  }).trim();

function commit(path: string, body: string) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), body);
  git("add", "-A");
  git("commit", "-q", "-m", path);
  return git("rev-parse", "HEAD");
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "ignore-command-"));
  outside = mkdtempSync(join(tmpdir(), "ignore-command-nogit-"));
  git("init", "-q", "--template=");
  for (const app of APPS) commit(`apps/${app}/file`, "1");
  base = commit("README.md", "1");
  for (const app of APPS) appChanged = commit(`apps/${app}/file`, "2");
  commit("README.md", "2"); // HEAD touches no app: the case HEAD^..HEAD got wrong.
});

afterAll(() => [repo, outside].forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function decide(app: string, ref: string, previous: string | undefined, cwd = join(repo, `apps/${app}`)) {
  const env: NodeJS.ProcessEnv = { ...gitEnv, VERCEL_GIT_COMMIT_REF: ref, GIT_CEILING_DIRECTORIES: tmpdir() };
  delete env.VERCEL_GIT_PREVIOUS_SHA;
  if (previous !== undefined) env.VERCEL_GIT_PREVIOUS_SHA = previous;
  return spawnSync("sh", ["-c", ignoreCommand(app)], { cwd, env }).status;
}

describe.each(APPS)("%s vercel ignoreCommand", (app) => {
  it("builds when an earlier commit of a multi-commit push changed the app", () => {
    expect(decide(app, "main", base)).toBe(BUILD);
  });

  it("skips when nothing relevant changed since the last deployment", () => {
    expect(decide(app, "main", appChanged)).toBe(SKIP);
  });

  it.each([
    ["is unset", undefined],
    ["is empty", ""],
    ["is not in the clone", "0123456789012345678901234567890123456789"],
  ])("builds when the previous SHA %s", (_label, previous) => {
    expect(decide(app, "main", previous)).toBe(BUILD);
  });

  it("builds when git itself fails", () => {
    expect(decide(app, "main", base, outside)).toBe(BUILD);
  });

  it("still skips every branch but main", () => {
    expect(decide(app, "feat/x", undefined)).toBe(SKIP);
    expect(decide(app, "feat/x", base)).toBe(SKIP);
  });

  it("fits Vercel's 256 character limit", () => {
    expect(ignoreCommand(app).length).toBeLessThanOrEqual(256);
  });
});
