/**
 * The one answer to "may this script write to that database?".
 *
 * Yes when every connection string Prisma could use points at this machine.
 * Anything else, including no connection string at all, needs
 * I_KNOW_THIS_HITS_PRODUCTION=1. Only host names are ever printed.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const OVERRIDE = "I_KNOW_THIS_HITS_PRODUCTION";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
/** packages/database: where the Prisma client these scripts use looks for .env. */
const PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));

/** The hosts a connection string reaches; empty when that cannot be told. */
function databaseHosts(url) {
  if (!/^postgres(ql)?:\/\//i.test(url)) return [];
  try {
    const parsed = new URL(url);
    // `?host=` overrides the authority, so it is what has to be judged.
    const override = parsed.searchParams.getAll("host");
    return override.length ? override : [parsed.hostname || "localhost"];
  } catch {
    return [];
  }
}

export function isLocalDatabaseUrl(url) {
  const hosts = databaseHosts(url);
  // A leading slash is a Unix socket directory.
  return hosts.length > 0 && hosts.every((host) => host.startsWith("/") || LOCAL_HOSTS.has(host.toLowerCase()));
}

/** Prisma's root .env sits beside the nearest package.json above the cwd. */
export function projectDirFrom(cwd) {
  let dir = resolve(cwd);
  while (!existsSync(join(dir, "package.json")) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

export function checkDatabaseTarget({ env = process.env, projectDir = PACKAGE_DIR } = {}) {
  const files = [join(projectDir, ".env"), join(projectDir, "prisma/.env")]
    .filter((file) => existsSync(file))
    .map((file) => parseEnv(readFileSync(file, "utf8")));

  // As in Prisma, the environment wins over the files. When only the files
  // speak, every value they hold is judged.
  const targets = ["DIRECT_URL", "DATABASE_URL"].flatMap((name) => {
    const values = env[name] !== undefined ? [env[name]] : files.map((file) => file[name]).filter((v) => v !== undefined);
    return values.map((url) => ({ name, hosts: databaseHosts(url), local: isLocalDatabaseUrl(url) }));
  });

  const local = targets.length > 0 && targets.every((target) => target.local);
  return { targets, local, allowed: local || env[OVERRIDE] === "1" };
}

export function describeTargets(targets) {
  if (!targets.length) return "UNKNOWN (no DIRECT_URL or DATABASE_URL)";
  return targets.map(({ name, hosts }) => `${name} -> ${hosts.join(",") || "UNPARSEABLE"}`).join("; ");
}

/** Exit unless the target is local or the operator has said otherwise. */
export function requireLocalDatabase(action) {
  const { targets, local, allowed } = checkDatabaseTarget();
  if (local) return;
  if (allowed) {
    console.warn(`[db-gate] ${OVERRIDE}=1: running ${action} against ${describeTargets(targets)}`);
    return;
  }
  console.error(
    `\nBLOCKED  ${action} writes to the database, and the target is not local.\n` +
      `         ${describeTargets(targets)}\n` +
      `         Set ${OVERRIDE}=1 only if you mean to write to that database.\n`,
  );
  process.exit(1);
}
