import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const PRISMA_DIR = join(__dirname, "..", "..", "prisma");
const SEED = readFileSync(join(PRISMA_DIR, "seed.ts"), "utf8");

/**
 * The development seed creates access identities. Catalogue and transactional
 * records are source data and belong to the governed importer or test fixtures.
 *
 * This is intentionally a source-level gate. A seed that quietly regrows a
 * demo catalogue makes hardcoded commerce look live again, and the browser
 * cannot distinguish those rows from imported buyer data.
 */
describe("catalogue-free development seed", () => {
  it("does not create products, catalogue taxonomy, pricing, stock or commercial transactions", () => {
    for (const forbidden of [
      ".product.create",
      ".product.upsert",
      ".productPrice.create",
      ".productImage.create",
      ".inventoryStock.create",
      ".category.upsert",
      ".brand.upsert",
      ".warehouse.upsert",
      ".order.create",
      ".rFQRequest.create",
      ".productReview.",
      ".sellerPayout.create",
      ".supportTicket.create",
      ".messageThread.create",
    ]) {
      expect(SEED, `seed.ts must not contain ${forbidden}`).not.toContain(forbidden);
    }
  });

  it("ships no separate demo or certification catalogue generator", () => {
    const names = new Set(readdirSync(PRISMA_DIR));
    for (const removed of [
      "enrich-demo-products.ts",
      "provision-industrial-demo.ts",
      "seed-certification.ts",
    ]) {
      expect(names.has(removed), `${removed} must not return`).toBe(false);
    }
  });
});
