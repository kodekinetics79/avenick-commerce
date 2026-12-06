import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const normalizer = readFileSync(
  fileURLToPath(new URL("../../scripts/normalize-pilot-catalog.py", import.meta.url)),
  "utf8",
);
const migration = readFileSync(
  fileURLToPath(
    new URL(
      "../../prisma/migrations/20261206080000_repair_plymouth_source_taxonomy/migration.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

/**
 * Seven Plymouth source rows put HS code 39199000 in the Brand column. The
 * importer must prefer the real manufacturer, and the already-persisted rows
 * must be repaired without touching any other catalogue row.
 */
describe("Plymouth source taxonomy", () => {
  it("cannot turn a duplicated HS code into a manufacturer brand", () => {
    expect(normalizer).toMatch(/hs_code = clean\(get\(row, "HS Code"\)\)/);
    expect(normalizer).toMatch(/if brand and hs_code and brand == hs_code:/);
    expect(normalizer).toMatch(/brand = manufacturer or sheet/);
  });

  it("repairs only the seven source-identified Plymouth rows", () => {
    expect(migration.match(/PILOT-PLYMOUTH-/g)?.length).toBeGreaterThanOrEqual(21);
    expect(migration).toMatch(/"nameEn" = 'PLYMOUTH N-15'/);
    expect(migration).toMatch(/"brandId" = \(SELECT id FROM "Brand" WHERE slug = 'pilot-plymouth'\)/);
    expect(migration).toMatch(/"hsCode" = '39199000'/);
    expect(migration).toMatch(/numeric_brand\.slug = 'pilot-39199000'/);
    expect(migration).not.toMatch(/DELETE\s+FROM\s+"Product"/i);
  });

  it("fails closed if the source shape or destination brand conflicts", () => {
    expect(migration).toMatch(/Refusing Plymouth taxonomy repair/);
    expect(migration).toMatch(/name and brand repairs disagree/);
    expect(migration).toMatch(/rows carry a conflicting HS code/);
  });
});
