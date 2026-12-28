import { afterAll, expect, it } from "vitest";
import { db } from "../index";
import { getPriceChangeAudit } from "../services/audit";
import { integrationSuite, integrationDbEnabled } from "../testing/integration-db";
const run = integrationSuite();
const entityId = `price-audit-${Date.now()}`;
afterAll(async () => { if (integrationDbEnabled()) await db.auditLog.deleteMany({ where: { entityId } }); });
run("admin price evidence from seller writes", () => {
  it("includes form and CSV price edits but excludes unchanged form resaves and refused CSV cells", async () => {
    const prices = [{ type: "B2C", currency: "AED", price: "10", vatRate: "5", minQty: 1, maxQty: null }];
    const scenarios = [
      { action: "UPDATE" as const, before: { prices }, after: { prices: [{ ...prices[0], price: "12", statutoryCountry: "AE" }] } },
      { action: "STATUS_CHANGE" as const, before: { price: "10" }, after: { price: 11, source: "SELLER_CSV_IMPORT" } },
      { action: "UPDATE" as const, before: { prices }, after: { prices: [{ ...prices[0], statutoryCountry: "AE" }] } },
      { action: "UPDATE" as const, before: { price: "10" }, after: { refused: ["price"] } },
      { action: "UPDATE" as const, before: { price: "10" }, after: { price: 10 } },
      { action: "UPDATE" as const, before: { prices }, after: { prices: "UNCHANGED" } },
    ];
    const rows = [];
    for (const scenario of scenarios) rows.push(await db.auditLog.create({ data: { entityId, entityType: "Product", ...scenario } }));
    const found = (await getPriceChangeAudit(100)).filter((row) => row.entityId === entityId);
    expect(found.map(row => row.id).sort()).toEqual(rows.slice(0, 2).map(row => row.id).sort());
  });
});
