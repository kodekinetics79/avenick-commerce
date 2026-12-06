import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  fileURLToPath(
    new URL(
      "../../prisma/migrations/20261206060000_remove_persisted_demo_content/migration.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

/**
 * The code cleanup stopped future demo rows. This migration is the one-time
 * production repair for rows that had already reached PostgreSQL. Keep it
 * deliberately marker-bound: a future broad DELETE would erase real commerce
 * under the name "demo cleanup".
 */
describe("persisted demo-content cleanup", () => {
  it("deletes reviews only from demo-only accounts and only when the review is marked", () => {
    expect(migration).toMatch(/actor\.email\s+LIKE\s+'demo-reviewer-%@demo-reviewer\.avenick\.test'/);
    expect(migration).toMatch(/review\.title\s+LIKE\s+'\[DEMO REVIEW%'/);
    expect(migration).toMatch(/review\.body\s+LIKE\s+'%Placeholder copy seeded for the POC demo%'/);
    expect(migration).toMatch(/marked_reviews_outside_demo_accounts/);
  });

  it("refuses demo accounts that own ordinary commerce records", () => {
    expect(migration).toMatch(/FROM\s+"Order"/);
    expect(migration).toMatch(/FROM\s+"SellerProfile"/);
    expect(migration).toMatch(/FROM\s+"CompanyMember"/);
    expect(migration).toMatch(/FROM\s+"SupportTicket"/);
    expect(migration).toMatch(/Refusing demo-user cleanup/);
  });

  it("limits images and brand cleanup to explicit placeholder/demo markers", () => {
    expect(migration).toMatch(/url\s+LIKE\s+'https:\/\/placehold\.co\/%'/);
    expect(migration).toMatch(/"altEn"\s+ILIKE\s+'%DEMO IMAGE%'/);
    expect(migration).toMatch(/"logoUrl"\s+LIKE\s+'\/brands\/demo-%'/);
    expect(migration).not.toMatch(/DELETE\s+FROM\s+"Product"\b/i);
    expect(migration).not.toMatch(/DELETE\s+FROM\s+"ProductImage"\s*;/i);
  });
});
