#!/usr/bin/env node
/**
 * Gate for the destructive Prisma escape hatches.
 *
 * Requires I_KNOW_THIS_HITS_PRODUCTION=1 and prints the host it is about to
 * act on, so the acknowledgement is informed rather than reflexive. A target
 * that cannot be named is refused. Pairs with scripts/refuse-destructive.mjs.
 */
import { checkDatabaseTarget, describeTargets, projectDirFrom } from "./host-gate.mjs";

if (process.env.I_KNOW_THIS_HITS_PRODUCTION !== "1") {
  console.error(
    "\n\x1b[31m\x1b[1mBLOCKED\x1b[0m  set I_KNOW_THIS_HITS_PRODUCTION=1 to run a destructive Prisma command.\n" +
      "        First read: packages/database/scripts/refuse-destructive.mjs\n",
  );
  process.exit(1);
}

// Show which database is about to be hit, resolved from the environment or the
// same .env files Prisma will read. Never print credentials.
const { targets, local } = checkDatabaseTarget({ projectDir: projectDirFrom(process.cwd()) });

if (!targets.length || targets.some((target) => !target.hosts.length)) {
  console.error(
    `\n\x1b[31m\x1b[1mBLOCKED\x1b[0m  cannot tell which database this would act on: ${describeTargets(targets)}\n`,
  );
  process.exit(1);
}

console.error(
  `\n\x1b[33m\x1b[1mPROCEEDING\x1b[0m against: \x1b[1m${describeTargets(targets)}\x1b[0m` +
    (local ? "" : "\n\x1b[31m           This is NOT a local database.\x1b[0m") +
    "\n",
);
