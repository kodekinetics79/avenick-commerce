import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as { model: string; method: string; args: any }[]);
/** What `product.findMany` answers: the catalogue as it stands before the import. */
const stored = vi.hoisted(() => ({ products: [] as Record<string, unknown>[] }));

/** A transaction that records every write and answers with just enough shape. */
vi.mock("../client", () => {
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => async (args: any) => {
          calls.push({ model: name, method, args });
          if (method === "findMany") return name === "product" ? stored.products : [];
          if (method === "findUnique" || method === "findFirst") return null;
          return { id: `${name}-1`, nameEn: "Part", nameAr: "" };
        },
      },
    );
  const tx = new Proxy({}, { get: (_target, name: string) => model(name) });
  return { db: { $transaction: (work: (client: unknown) => unknown) => work(tx) } };
});

vi.mock("../services/checkout-invariants", () => ({
  lockInventoryStockRows: vi.fn(),
  lockPilotSellerKeys: vi.fn(),
  lockProductCommercialRows: vi.fn(),
  lockSellerCommercialRows: vi.fn(),
  requireCurrentAdminActor: vi.fn(),
}));

import { applyPilotCatalog, type PilotCatalogFile } from "../services/pilot-catalog";

describe("pilot re-import leaves moderation decisions alone", () => {
  it("never writes a status onto an existing seller or seller user", async () => {
    await applyPilotCatalog({
      version: 1,
      records: [{ sourceSheet: "S", sourceRow: 1, sellerKey: "mennekes", sku: "SKU-1", name: "Part" }],
    } as PilotCatalogFile);

    for (const model of ["user", "sellerProfile"]) {
      const upsert = calls.find((call) => call.model === model && call.method === "upsert");
      expect(upsert, `${model} upsert`).toBeDefined();
      expect(upsert!.args.update, `${model} update`).not.toHaveProperty("status");
      // A seller that does not exist yet still starts out usable.
      expect(upsert!.args.create.status).toBe("ACTIVE");
    }
  });

  it.each([
    { status: "SUPPRESSED", deletedAt: null },
    { status: "SUSPENDED", deletedAt: null },
    { status: "REJECTED", deletedAt: null },
    { status: "ACTIVE", deletedAt: new Date("2026-01-01") },
  ])("leaves a $status product (archived: $deletedAt) withheld", async (state) => {
    calls.length = 0;
    stored.products = [{
      id: "product-1", sku: "SKU-1", sellerId: "sellerProfile-1",
      commercialMetadata: { sourceSystem: "CLIENT_PILOT_CATALOG" }, ...state,
    }];

    await applyPilotCatalog({
      version: 1,
      records: [{ sourceSheet: "S", sourceRow: 1, sellerKey: "mennekes", sku: "SKU-1", name: "Part", unitPriceSAR: 10 }],
    } as PilotCatalogFile);

    const update = calls.find((call) => call.model === "product" && call.method === "upsert")!.args.update;
    // Source facts still land; the platform's decision about visibility does not move.
    expect(update).toMatchObject({ nameEn: "Part" });
    for (const field of ["status", "publishedAt", "isPubliclyDiscoverable", "deletedAt"]) {
      expect(update, field).not.toHaveProperty(field);
    }
  });
});
