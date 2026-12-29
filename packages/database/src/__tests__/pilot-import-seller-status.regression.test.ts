import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as { model: string; method: string; args: any }[]);

/** A transaction that records every write and answers with just enough shape. */
vi.mock("../client", () => {
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => async (args: any) => {
          calls.push({ model: name, method, args });
          if (method === "findMany") return [];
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
});
