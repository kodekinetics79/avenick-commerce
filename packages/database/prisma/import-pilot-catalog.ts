import { readFile, stat } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { extname, resolve } from "node:path";
import {
  applyPilotCatalog,
  validatePilotCatalog,
  type PilotCatalogFile,
} from "../src/services/pilot-catalog";
import { requireLocalDatabase } from "../scripts/host-gate.mjs";
import { DEMO_BID_SOURCE_QUOTE_PRODUCTS } from "../src/services/demo-quote-supplier-selection";

const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
const MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024;

async function load(path: string): Promise<PilotCatalogFile> {
  const metadata = await stat(path);
  if (metadata.size === 0 || metadata.size > MAX_IMPORT_BYTES) {
    throw new Error("Catalog file is empty or exceeds the 8 MB import limit");
  }
  const bytes = await readFile(path);
  const raw = extname(path).toLowerCase() === ".gz"
    ? gunzipSync(bytes, { maxOutputLength: MAX_DECOMPRESSED_BYTES })
    : bytes;
  if (raw.byteLength > MAX_DECOMPRESSED_BYTES) {
    throw new Error("Catalog expands beyond the 32 MB decompressed limit");
  }
  return JSON.parse(raw.toString("utf8")) as PilotCatalogFile;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const publishQuoteOnly = args.includes("--publish-quote-only");
  const demoQuoteSupplier = args.includes("--demo-quote-supplier");
  const fileArg = args.find((arg) => !arg.startsWith("--"));
  if (!fileArg && !demoQuoteSupplier) throw new Error("Usage: pnpm db:import-pilot <catalog.json|catalog.json.gz> [--apply] [--publish-quote-only] [--demo-quote-supplier]");

  const file: PilotCatalogFile = demoQuoteSupplier
    ? {
        version: 1,
        generatedFrom: "Reviewed client quoted-products shortlist",
        purpose: "Quote-only demo supplier",
        sellerKeys: ["bid-source-demo"],
        records: DEMO_BID_SOURCE_QUOTE_PRODUCTS.map((row) => ({ ...row })),
      }
    : await load(resolve(process.cwd(), fileArg!));
  const validation = validatePilotCatalog(file);
  const quoteOnlyRows = file.records.filter((row) => !(Number(row.unitPriceSAR) > 0) && Boolean(row.name?.trim())).length;
  console.log(JSON.stringify({
    rows: file.records?.length ?? 0,
    sellerCounts: validation.counts,
    verifiedPriceRows: validation.verifiedPriceRows,
    quoteOnlyRows,
    sourceStockRows: validation.sourceStockRows,
    mediaMappedRows: validation.mediaMappedRows,
    warnings: validation.warnings.length,
    errors: validation.errors.length,
  }, null, 2));

  if (validation.errors.length) {
    console.error(validation.errors.slice(0, 50).join("\n"));
    throw new Error("Pilot catalog validation failed");
  }
  if (!apply) {
    console.log("Dry run complete. Re-run with --apply to write the catalog.");
    return;
  }
  requireLocalDatabase("db:import-pilot --apply");
  if (process.env.PILOT_CATALOG_IMPORT !== "1") {
    throw new Error("Refusing write: set PILOT_CATALOG_IMPORT=1 for an explicit pilot import");
  }
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_PILOT_CATALOG_IMPORT !== "1") {
    throw new Error("Refusing production import: ALLOW_PILOT_CATALOG_IMPORT=1 is required for the designated pilot database");
  }
  const actorId = process.env.PILOT_IMPORT_ACTOR_ID?.trim();
  if (!actorId) {
    throw new Error("Refusing write: PILOT_IMPORT_ACTOR_ID must identify the authenticated administrator or import service");
  }

  const result = await applyPilotCatalog(file, {
    actorId,
    assetBaseUrl: process.env.PILOT_ASSET_BASE_URL?.trim() || undefined,
    testPassword: process.env.PILOT_TEST_PASSWORD?.trim() || undefined,
    publishQuoteOnly,
  });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
