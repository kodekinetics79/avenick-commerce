import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = resolve(__dirname, "../../../../scripts/restore-database.sh");

describe("restore-database.sh refusal message", () => {
  it.each([
    "postgresql://owner:s3cr3t-pw@db.example.test:5432/avenick?sslmode=require",
    "postgresql://owner:s3cr3t@pw@db.example.test/avenick",
    "postgresql://db.example.test/avenick?user=owner&password=s3cr3t-pw",
  ])("refuses without echoing the credentials: %#", (url) => {
    const run = spawnSync("bash", [SCRIPT, "db-backups/x.dump", url], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "" },
    });

    expect(run.status).toBe(3);
    expect(run.stderr).toContain("REFUSING");
    expect(run.stderr).not.toContain("s3cr3t");
  });
});
