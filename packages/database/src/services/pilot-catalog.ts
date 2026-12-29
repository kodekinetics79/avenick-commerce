import bcrypt from "bcryptjs";
import { createHash } from "node:crypto";
import {
  AuditAction,
  ProductIssueType,
  ProductStatus,
  SellerStatus,
  SellerTier,
  SellerType,
  UserRole,
  UserStatus,
  type Prisma,
} from "@prisma/client";
import { db } from "../client";
import { lockInventoryStockRows, lockPilotSellerKeys, lockProductCommercialRows, lockSellerCommercialRows, requireCurrentAdminActor } from "./checkout-invariants";

export type PilotAssetSet = { images?: string[]; documents?: string[] };

export type PilotCatalogRecord = {
  sourceSheet: string;
  sourceRow: number;
  sellerKey: string;
  brand?: string | null;
  manufacturer?: string | null;
  family?: string | null;
  subcategory?: string | null;
  name: string;
  description?: string | null;
  // Optional Arabic counterparts. A source that genuinely carries Arabic is
  // honoured; nothing is ever synthesised to fill them.
  nameAr?: string | null;
  descriptionAr?: string | null;
  brandAr?: string | null;
  familyAr?: string | null;
  subcategoryAr?: string | null;
  partNumberItem?: string | number | null;
  partNumber?: string | number | null;
  externalItemNumber?: string | number | null;
  filterElements?: string | number | null;
  erpCode?: string | number | null;
  sku: string;
  purchasePrice?: number | null;
  purchaseCurrency?: string | null;
  purchaseLandedCost?: number | null;
  unitPriceSAR?: number | null;
  perCarton?: number | null;
  perPallet?: number | null;
  stockAvailable?: number | null;
  uom?: string | null;
  safetyStock?: number | null;
  moqSales?: number | null;
  moqPurchase?: number | null;
  maxVolumeLeadTime?: string | number | null;
  deliveryLeadTime?: string | number | null;
  hsCode?: string | number | null;
  incoterms?: string | null;
  dimensionsCm?: { length?: number | null; width?: number | null; height?: number | null } | null;
  netWeightKg?: number | null;
  grossWeightKg?: number | null;
  cbm?: number | null;
  priceValidity?: string | null;
  vendorCode?: string | number | null;
  vendorLegalName?: string | null;
  productGroup?: string | null;
  assetKey?: string | null;
  assets?: PilotAssetSet;
  /**
   * Consumer-channel commitment for this row. Unlike every other field above,
   * this is not an observation copied out of a supplier sheet — it is a
   * decision, so the three states are kept distinct and none of them is
   * inferred:
   *
   *   `true`      — sell this product to consumers.
   *   `false`     — quote-only; revert a product that was flagged before.
   *   absent/null — the source states nothing. The import then falls back to
   *                 `applyPilotCatalog`'s `defaultB2CEnabled` option, and if
   *                 that is also unstated it leaves an existing product's flag
   *                 exactly as it found it (see PILOT_DEFAULT_B2C_ENABLED).
   *
   * Only a real boolean counts. A truthy string such as "FALSE" or "0" is a
   * validation error rather than a coercion, because guessing wrong here sells
   * something the business never agreed to sell.
   */
  isB2CEnabled?: boolean | null;
};

export type PilotCatalogFile = {
  version: number;
  generatedFrom?: string;
  purpose?: string;
  sellerKeys?: string[];
  records: PilotCatalogRecord[];
};

const SELLERS: Record<string, { name: string; city: string }> = {
  mennekes: { name: "Pilot Catalog — Mennekes", city: "Riyadh" },
  plymouth: { name: "Pilot Catalog — Plymouth", city: "Riyadh" },
  eaton: { name: "Pilot Catalog — Eaton", city: "Riyadh" },
  "bg-nexus": { name: "Pilot Catalog — BG Nexus", city: "Riyadh" },
  "3m": { name: "Pilot Catalog — 3M", city: "Riyadh" },
  "bid-source-demo": { name: "Avenick Quote Desk — Demo", city: "Riyadh" },
};

type CatalogClient = Prisma.TransactionClient;

const slugify = (value: string) =>
  value.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 90) || "item";
const clean = (value: unknown) => {
  if (value == null) return undefined;
  const text = String(value).trim();
  return text && !["#N/A", "N/A", "-"].includes(text.toUpperCase()) ? text : undefined;
};
/**
 * An Arabic column holds a genuine Arabic value or nothing at all.
 *
 * This importer used to mirror the English name into every Arabic column. That
 * made the RTL storefront render English while presenting itself as Arabic, and
 * left Arabic-language search structurally unable to match an imported row —
 * wrong in a way no error ever surfaced. Do not restore the mirroring: an
 * absent Arabic name is honest, an English one is not.
 *
 * Nullable Arabic columns get a real NULL. Product.nameAr and Category.nameAr
 * are NOT NULL, so those two record absence as `?? ""` at the call site — which
 * is already this codebase's encoding of a missing Arabic title, since
 * calculateListingHealth raises MISSING_ARABIC_TITLE below three characters and
 * the seed writes "" for the same case. Widening them to nullable would take a
 * schema migration; it is not a reason to mirror English back into them.
 */
const arabicOrNull = (value: unknown) => clean(value) ?? null;
const positiveInt = (value: unknown, fallback = 1) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n)) : fallback;
};
const nonNegativeInt = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
};

/**
 * A product this importer CREATES is quote-only until somebody says otherwise.
 *
 * `isB2CEnabled` is not a description of a product, it is a commitment to sell
 * it: `orders.ts:288` refuses any B2C order line whose product lacks the flag,
 * so setting it is a promise that the price, the stock figure, the lead time
 * and the returns handling behind that SKU are good enough to take a
 * consumer's money against. This catalogue is imported supplier data — nothing
 * in the source file carries that promise — so the honest default is `false`
 * and it stays `false`.
 *
 * What used to be wrong was not the default. It was that `false` was written
 * as a hardcoded literal on both the create and the update path, so the flag
 * could not be stated by a caller at all, and a value set by hand afterwards
 * was silently reverted by the next re-import. The default is unchanged; it is
 * now a default rather than a fact.
 */
export const PILOT_DEFAULT_B2C_ENABLED = false;

/**
 * The consumer-channel flag this import should write for a row, or `undefined`
 * when neither the row nor the caller has stated one.
 *
 * Precedence is row, then the import-wide option, then nothing. `undefined` is
 * a meaningful third answer and not a synonym for `false`: the caller in
 * `upsertProduct` writes `PILOT_DEFAULT_B2C_ENABLED` when creating a product
 * and omits the column entirely when updating one, which is what makes a
 * hand-set or admin-set `true` survive a re-import.
 *
 * An explicit `false` — on the row or in the option — is honoured as an
 * explicit answer and DOES clear a previously flagged product. That is the
 * intended lever for taking a product back off the consumer channel.
 */
export function resolvePilotB2CEnabled(
  row: Pick<PilotCatalogRecord, "isB2CEnabled">,
  defaultB2CEnabled?: boolean,
): boolean | undefined {
  if (typeof row.isB2CEnabled === "boolean") return row.isB2CEnabled;
  return typeof defaultB2CEnabled === "boolean" ? defaultB2CEnabled : undefined;
}

export function pilotCatalogFingerprint(row: PilotCatalogRecord) {
  return createHash("sha256")
    .update(JSON.stringify({
      sheet: row.sourceSheet,
      row: row.sourceRow,
      sku: row.sku,
      erp: row.erpCode,
      part: row.partNumber ?? row.partNumberItem,
      price: row.unitPriceSAR,
      stock: row.stockAvailable,
    }))
    .digest("hex")
    .slice(0, 24);
}

export function validatePilotCatalog(file: PilotCatalogFile) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const skus = new Set<string>();
  const counts: Record<string, number> = {};
  let verifiedPriceRows = 0;
  let sourceStockRows = 0;
  let mediaMappedRows = 0;
  let b2cEnabledRows = 0;

  if (file?.version !== 1 || !Array.isArray(file.records)) {
    return { errors: ["Unsupported catalog format; expected version 1 with records[]"], warnings, counts, verifiedPriceRows, sourceStockRows, mediaMappedRows, b2cEnabledRows };
  }
  if (file.records.length > 20_000) errors.push("A single pilot import is limited to 20,000 product rows");

  for (const row of file.records) {
    if (!row.sourceSheet?.trim()) errors.push(`row ${row.sourceRow}: sourceSheet is required`);
    if (!Number.isInteger(row.sourceRow) || row.sourceRow < 1) errors.push(`${row.sourceSheet}: invalid source row`);
    if (!row.sku?.trim()) errors.push(`${row.sourceSheet}:${row.sourceRow} missing SKU`);
    if (!row.name?.trim()) errors.push(`${row.sourceSheet}:${row.sourceRow} missing product name`);
    if (!SELLERS[row.sellerKey]) errors.push(`${row.sourceSheet}:${row.sourceRow} unknown sellerKey ${row.sellerKey}`);
    if (skus.has(row.sku)) errors.push(`${row.sourceSheet}:${row.sourceRow} duplicate SKU ${row.sku}`);
    skus.add(row.sku);
    counts[row.sellerKey] = (counts[row.sellerKey] ?? 0) + 1;
    if (Number(row.unitPriceSAR) > 0) verifiedPriceRows += 1;
    else warnings.push(`${row.sku}: no verified SAR sales price; will remain DRAFT`);
    if (row.stockAvailable != null && Number.isFinite(Number(row.stockAvailable))) sourceStockRows += 1;
    if ((row.assets?.images?.length ?? 0) > 0 || (row.assets?.documents?.length ?? 0) > 0) mediaMappedRows += 1;
    // The consumer-channel flag is a commitment, so it is never coerced. A
    // sheet-to-JSON converter that emits "TRUE" or 1 must be fixed at the
    // converter; silently reading a string as truthy would put a product on
    // sale that nobody agreed to sell.
    if (row.isB2CEnabled != null && typeof row.isB2CEnabled !== "boolean") {
      errors.push(`${row.sourceSheet}:${row.sourceRow} isB2CEnabled must be true, false or absent (received ${typeof row.isB2CEnabled})`);
    } else if (row.isB2CEnabled === true) {
      b2cEnabledRows += 1;
      // Public discovery does not imply consumer checkout. A quote-only row
      // remains unable to take an order until a verified current price exists.
      if (!(Number(row.unitPriceSAR) > 0)) {
        warnings.push(`${row.sku}: flagged consumer-sellable but has no verified SAR price; it is quote-only and cannot be ordered`);
      }
    }
  }

  return { errors, warnings, counts, verifiedPriceRows, sourceStockRows, mediaMappedRows, b2cEnabledRows };
}

async function ensureSeller(client: CatalogClient, sellerKey: string, testPassword?: string) {
  const config = SELLERS[sellerKey];
  if (!config) throw new Error(`Unsupported seller ${sellerKey}`);
  const email = `pilot.catalog+${sellerKey}@avenick.test`;
  const passwordHash = testPassword ? await bcrypt.hash(testPassword, 12) : null;
  const user = await client.user.upsert({
    where: { email },
    // No status on update, here or on the profile below: a re-import must not
    // lift a suspension or a rejection.
    update: {
      role: UserRole.SELLER_OWNER,
      ...(passwordHash ? { passwordHash } : {}),
    },
    create: {
      email,
      passwordHash,
      firstName: "Pilot",
      lastName: config.name.replace("Pilot Catalog — ", ""),
      role: UserRole.SELLER_OWNER,
      status: UserStatus.ACTIVE,
      language: "EN",
    },
  });
  const seller = await client.sellerProfile.upsert({
    where: { userId: user.id },
    // STANDARD, on create AND on update. These are synthetic sellers the
    // importer invents to hold client catalogue rows — their own description
    // below says it is test data — and nothing reviewed a document for any of
    // them. Stamping VERIFIED here put a "Verified" mark on every product page
    // they sell, and because this is an upsert, a data fix alone would be undone
    // by the next import. A tier is earned elsewhere or not at all.
    update: { businessNameEn: config.name, tier: SellerTier.STANDARD },
    create: {
      userId: user.id,
      businessNameEn: config.name,
      // No Arabic trading name exists for these synthetic pilot sellers, and
      // the English one is not a translation of itself.
      businessNameAr: sellerKey === "bid-source-demo" ? "مكتب عروض فينيك — عرض تجريبي" : null,
      crNumber: `PILOT-CATALOG-${sellerKey.toUpperCase()}`,
      type: SellerType.DISTRIBUTOR,
      country: "SA",
      city: config.city,
      description: sellerKey === "bid-source-demo"
        ? "Demo supplier for a reviewed subset of the client's quoted products. Listings are quote-only; no current price, stock or consumer checkout is claimed."
        : "Pilot seller created from client-supplied industrial catalog data. This is test data and is not a claim of manufacturer authorization.",
      tier: SellerTier.STANDARD,
      status: SellerStatus.ACTIVE,
      commissionRate: 5,
    },
  });
  const warehouse = await client.warehouse.upsert({
    where: { id: `pilot-wh-${sellerKey}` },
    update: { sellerId: seller.id, isActive: true },
    create: { id: `pilot-wh-${sellerKey}`, sellerId: seller.id, nameEn: `${config.name} Warehouse`, type: "SELLER", country: "SA", city: config.city },
  });
  const location = await client.inventoryLocation.upsert({
    where: { warehouseId_code: { warehouseId: warehouse.id, code: "MAIN" } },
    update: { isActive: true },
    create: { warehouseId: warehouse.id, code: "MAIN", zone: "PILOT" },
  });
  return { seller, location };
}

async function ensureCategory(client: CatalogClient, row: PilotCatalogRecord) {
  const familyName = row.family?.trim() || "Industrial Products";
  const familySlug = `pilot-${slugify(familyName)}`;
  const familyAr = arabicOrNull(row.familyAr);
  const parent = await client.category.upsert({
    where: { slug: familySlug },
    // Categories are shared by many rows and outlive any one import, so the
    // Arabic name is written only when this row actually supplies one. A row
    // without Arabic must not blank out an Arabic name another row, or a
    // translator, already provided.
    update: { nameEn: familyName, isActive: true, ...(familyAr ? { nameAr: familyAr } : {}) },
    create: { nameEn: familyName, nameAr: familyAr ?? "", slug: familySlug, isActive: true },
  });
  const childName = row.subcategory?.trim() || "General";
  const childSlug = `${familySlug}-${slugify(childName)}`;
  const childAr = arabicOrNull(row.subcategoryAr);
  return client.category.upsert({
    where: { slug: childSlug },
    update: { nameEn: childName, parentId: parent.id, isActive: true, ...(childAr ? { nameAr: childAr } : {}) },
    create: { nameEn: childName, nameAr: childAr ?? "", slug: childSlug, parentId: parent.id, isActive: true },
  });
}

async function ensureBrand(client: CatalogClient, name?: string | null, nameAr?: string | null) {
  const brandName = name?.trim() || "Unspecified";
  const slug = `pilot-${slugify(brandName)}`;
  const brandAr = arabicOrNull(nameAr);
  return client.brand.upsert({
    where: { slug },
    update: { nameEn: brandName, isActive: true, ...(brandAr ? { nameAr: brandAr } : {}) },
    create: { nameEn: brandName, nameAr: brandAr, slug, isActive: true },
  });
}

function commercialPayload(row: PilotCatalogRecord): Prisma.InputJsonValue {
  // Prisma distinguishes database-null sentinels from JSON null at the type
  // level. Round-tripping through JSON produces a plain, serializable JSON value
  // while preserving explicit nulls inside the source-evidence object.
  const payload = {
    filterElements: clean(row.filterElements) ?? null,
    maxVolumeLeadTime: clean(row.maxVolumeLeadTime) ?? null,
    dimensionsCm: row.dimensionsCm ?? null,
    netWeightKg: row.netWeightKg ?? null,
    grossWeightKg: row.grossWeightKg ?? null,
    cbm: row.cbm ?? null,
    priceValidity: row.priceValidity ?? null,
    assetKey: row.assetKey ?? null,
    assets: row.assets ?? null,
  };
  return JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue;
}

async function upsertProduct(
  client: CatalogClient,
  row: PilotCatalogRecord,
  sellerId: string,
  locationId: string,
  assetBaseUrl?: string,
  defaultB2CEnabled?: boolean,
  publishQuoteOnly = false,
  /** An admin takedown or archive: the import must not decide visibility again. */
  withheld = false,
) {
  const category = await ensureCategory(client, row);
  const brand = await ensureBrand(client, row.brand ?? row.manufacturer ?? row.sourceSheet, row.brandAr);
  const arabicName = arabicOrNull(row.nameAr);
  const arabicDescription = arabicOrNull(row.descriptionAr);
  const verifiedPrice = Number(row.unitPriceSAR) > 0 ? Number(row.unitPriceSAR) : null;
  // Public discovery and purchasability are different decisions. A sourced
  // quote-only product is a real catalogue entry even when no current sale
  // price was supplied; `isB2CEnabled=false` and the absence of a live price
  // keep it out of checkout while the RFQ path remains available.
  // A source row is catalogue-visible when it has a usable identity. The
  // normalizer already falls back to the description for a missing title and
  // some legitimate manufacturer sheets omit a separate description, so the
  // identity gate is the product name after that fallback. Absence of a price
  // affects purchasing, not whether procurement can find and request the part.
  const publiclyDiscoverable = Boolean(clean(row.name)) && (Boolean(verifiedPrice) || publishQuoteOnly);
  const status = publiclyDiscoverable ? ProductStatus.ACTIVE : ProductStatus.DRAFT;
  const fingerprint = pilotCatalogFingerprint(row);
  const slug = `${slugify(row.sku)}-${fingerprint.slice(0, 8)}`;
  const moq = positiveInt(row.moqSales, 1);
  const b2cEnabled = resolvePilotB2CEnabled(row, defaultB2CEnabled);

  const product = await client.product.upsert({
    where: { sku: row.sku },
    update: {
      sellerId,
      categoryId: category.id,
      brandId: brand.id,
      slug,
      nameEn: row.name.trim(),
      // Re-import must not destroy Arabic text this importer did not author. A
      // seller or translator may have filled these in after the first import
      // (that is exactly what the MISSING_ARABIC_TITLE issue below asks for),
      // and the source file has no Arabic to replace it with. So the Arabic
      // columns are touched only when this row genuinely supplies Arabic.
      ...(arabicName ? { nameAr: arabicName } : {}),
      ...(arabicDescription ? { descriptionAr: arabicDescription } : {}),
      descriptionEn: row.description?.trim() || null,
      ...(withheld ? {} : { status, isPubliclyDiscoverable: publiclyDiscoverable, publishedAt: publiclyDiscoverable ? new Date() : null }),
      isB2BEnabled: true,
      // The consumer-channel flag is written on re-import ONLY when this import
      // actually states one — on the row, or via the import-wide option. It
      // used to be a hardcoded `false` here, which meant a product flagged
      // consumer-sellable by an admin, a backfill or a seller was silently
      // reverted to quote-only by the next re-import of the same sheet. There
      // is no value in the source file to justify that write, so absent an
      // explicit answer the stored value is left alone. See
      // PILOT_DEFAULT_B2C_ENABLED for why the default is nevertheless `false`.
      ...(b2cEnabled === undefined ? {} : { isB2CEnabled: b2cEnabled }),
      weight: Number(row.netWeightKg) > 0 ? Number(row.netWeightKg) : undefined,
      dimensions: { cm: row.dimensionsCm ?? null, cbm: row.cbm ?? null, grossWeightKg: row.grossWeightKg ?? null },
      tags: ["pilot-catalog", `source:${slugify(row.sourceSheet)}`],
      moq,
    },
    create: {
      sellerId,
      categoryId: category.id,
      brandId: brand.id,
      sku: row.sku,
      slug,
      nameEn: row.name.trim(),
      nameAr: arabicName ?? "",
      descriptionEn: row.description?.trim() || null,
      descriptionAr: arabicDescription,
      status,
      isPubliclyDiscoverable: publiclyDiscoverable,
      isB2BEnabled: true,
      // A product that does not exist yet has no value to preserve, so the
      // default applies here and is written explicitly rather than left to the
      // column default — a reader of this file should be able to see what a
      // fresh pilot product is committed to.
      isB2CEnabled: b2cEnabled ?? PILOT_DEFAULT_B2C_ENABLED,
      weight: Number(row.netWeightKg) > 0 ? Number(row.netWeightKg) : undefined,
      dimensions: { cm: row.dimensionsCm ?? null, cbm: row.cbm ?? null, grossWeightKg: row.grossWeightKg ?? null },
      tags: ["pilot-catalog", `source:${slugify(row.sourceSheet)}`],
      moq,
      listingHealth: 0,
      publishedAt: publiclyDiscoverable ? new Date() : null,
    },
  });

  await client.productCommercialMetadata.upsert({
    where: { productId: product.id },
    update: {
      sourceSystem: "CLIENT_PILOT_CATALOG",
      sourceSheet: row.sourceSheet,
      sourceRow: row.sourceRow,
      erpCode: clean(row.erpCode),
      externalItemNumber: clean(row.externalItemNumber),
      manufacturerPartNumber: clean(row.partNumber ?? row.partNumberItem),
      supplierPartNumber: clean(row.partNumberItem),
      uom: clean(row.uom),
      moqPurchase: row.moqPurchase == null ? null : positiveInt(row.moqPurchase),
      leadTimeText: clean(row.deliveryLeadTime ?? row.maxVolumeLeadTime),
      hsCode: clean(row.hsCode),
      incoterms: clean(row.incoterms),
      purchasePrice: Number(row.purchasePrice) > 0 ? Number(row.purchasePrice) : null,
      purchaseCurrencyCode: clean(row.purchaseCurrency),
      landedCost: Number(row.purchaseLandedCost) > 0 ? Number(row.purchaseLandedCost) : null,
      packQty: row.perCarton == null ? null : positiveInt(row.perCarton),
      palletQty: row.perPallet == null ? null : positiveInt(row.perPallet),
      vendorCode: clean(row.vendorCode),
      vendorLegalName: clean(row.vendorLegalName),
      productGroup: clean(row.productGroup),
      sourcePayload: commercialPayload(row),
      sourceFingerprint: fingerprint,
      observedAt: new Date(),
    },
    create: {
      productId: product.id,
      sourceSystem: "CLIENT_PILOT_CATALOG",
      sourceSheet: row.sourceSheet,
      sourceRow: row.sourceRow,
      erpCode: clean(row.erpCode),
      externalItemNumber: clean(row.externalItemNumber),
      manufacturerPartNumber: clean(row.partNumber ?? row.partNumberItem),
      supplierPartNumber: clean(row.partNumberItem),
      uom: clean(row.uom),
      moqPurchase: row.moqPurchase == null ? null : positiveInt(row.moqPurchase),
      leadTimeText: clean(row.deliveryLeadTime ?? row.maxVolumeLeadTime),
      hsCode: clean(row.hsCode),
      incoterms: clean(row.incoterms),
      purchasePrice: Number(row.purchasePrice) > 0 ? Number(row.purchasePrice) : null,
      purchaseCurrencyCode: clean(row.purchaseCurrency),
      landedCost: Number(row.purchaseLandedCost) > 0 ? Number(row.purchaseLandedCost) : null,
      packQty: row.perCarton == null ? null : positiveInt(row.perCarton),
      palletQty: row.perPallet == null ? null : positiveInt(row.perPallet),
      vendorCode: clean(row.vendorCode),
      vendorLegalName: clean(row.vendorLegalName),
      productGroup: clean(row.productGroup),
      sourcePayload: commercialPayload(row),
      sourceFingerprint: fingerprint,
    },
  });

  await client.productPrice.deleteMany({ where: { productId: product.id, type: "B2B", currency: "SAR" } });
  if (verifiedPrice) {
    await client.productPrice.create({ data: { productId: product.id, type: "B2B", currency: "SAR", minQty: moq, price: verifiedPrice, vatRate: 15, isActive: true } });
  }

  await client.productIssue.deleteMany({
    where: {
      productId: product.id,
      issueType: { in: [ProductIssueType.NO_PRICE, ProductIssueType.MISSING_ARABIC_TITLE, ProductIssueType.MISSING_ENGLISH_DESCRIPTION] },
      resolvedAt: null,
    },
  });
  // Read the stored value rather than the row: on re-import the update above
  // deliberately leaves an existing Arabic title alone, so only the persisted
  // product can say whether one exists.
  //
  // A stored Arabic title byte-identical to the English one is this importer's
  // own historic mirror, not a translation. The update above deliberately does
  // not overwrite it, because it cannot prove the value is not a seller edit —
  // so the row stays wrong, and must therefore stay visible. Flagging it is the
  // whole point: silent wrongness is the defect this change exists to end.
  const storedArabicTitle = product.nameAr.trim();
  const arabicTitleIsMirroredEnglish = storedArabicTitle.length > 0 && storedArabicTitle === product.nameEn.trim();
  if (!storedArabicTitle || arabicTitleIsMirroredEnglish) {
    await client.productIssue.create({
      data: {
        productId: product.id,
        issueType: ProductIssueType.MISSING_ARABIC_TITLE,
        severity: "WARNING",
        message: arabicTitleIsMirroredEnglish
          ? "Arabic title is the English title copied verbatim by an earlier import, not a translation. It is left in place because this importer cannot prove it is not a seller edit; it requires a reviewed backfill and must not be trusted as Arabic."
          : "Source catalog supplied no Arabic title. The Arabic name is stored empty rather than mirrored from English; Arabic-locale product cards, cart lines and checkout lines render no name for this product until a translation is entered.",
      },
    });
  }
  if (!row.description?.trim()) {
    await client.productIssue.create({
      data: { productId: product.id, issueType: ProductIssueType.MISSING_ENGLISH_DESCRIPTION, severity: "WARNING", message: "Source catalog did not include an English product description." },
    });
  }
  if (!verifiedPrice) {
    await client.productIssue.create({
      data: { productId: product.id, issueType: ProductIssueType.NO_PRICE, severity: "WARNING", message: "No verified SAR sales price exists in the supplied source. The product is publicly discoverable for RFQ, but cannot be ordered until a price is verified." },
    });
  }

  const initialStock = await client.inventoryStock.findMany({
    where: { productId: product.id, locationId },
    select: { id: true },
  });
  await lockInventoryStockRows(client, initialStock.map((stock) => stock.id));
  const currentStock = await client.inventoryStock.findMany({
    where: { productId: product.id, locationId },
    orderBy: { id: "asc" },
  });
  if (currentStock.length > 1 || currentStock.some((stock) => stock.variantId != null)) {
    throw new Error(`Catalog stock identity is ambiguous for SKU ${row.sku}`);
  }
  const existingStock = currentStock[0];
  const hasSourceStock = row.stockAvailable != null && Number.isFinite(Number(row.stockAvailable));
  const sourceQty = hasSourceStock ? nonNegativeInt(row.stockAvailable) : null;
  if (existingStock?.reservedQty && (sourceQty == null || sourceQty < existingStock.reservedQty)) {
    throw new Error(`Catalog stock for SKU ${row.sku} cannot be below reserved quantity`);
  }
  if (existingStock && sourceQty != null) {
    const changed = await client.inventoryStock.updateMany({
      where: {
        id: existingStock.id,
        qty: existingStock.qty,
        reservedQty: existingStock.reservedQty,
      },
      data: { qty: sourceQty, reorderPoint: nonNegativeInt(row.safetyStock) },
    });
    if (changed.count !== 1) throw new Error(`Catalog stock changed concurrently for SKU ${row.sku}`);
  } else if (existingStock) {
    await client.inventoryStock.delete({ where: { id: existingStock.id } });
  } else if (sourceQty != null) {
    await client.inventoryStock.create({
      data: { productId: product.id, locationId, qty: sourceQty, reservedQty: 0, reorderPoint: nonNegativeInt(row.safetyStock) },
    });
  }

  if (assetBaseUrl && row.assets?.images?.length) {
    await client.productImage.deleteMany({ where: { productId: product.id } });
    const base = assetBaseUrl.replace(/\/+$/, "");
    await client.productImage.createMany({
      data: row.assets.images.map((filename, index) => ({
        productId: product.id,
        url: `${base}/${encodeURIComponent(row.sellerKey)}/${encodeURIComponent(filename)}`,
        altEn: row.name,
        isPrimary: index === 0,
        sortOrder: index,
      })),
    });
  }
  return {
    active: publiclyDiscoverable,
    hasVerifiedPrice: Boolean(verifiedPrice),
    hasSourceStock: row.stockAvailable != null,
    hasMappedMedia: Boolean(row.assets?.images?.length || row.assets?.documents?.length),
    // What this import STATED, not what is now stored: a row that stayed silent
    // may well be consumer-sellable already. Putting a product on the consumer
    // channel is a commercial decision, so the count of rows that asked for it
    // belongs in the import's audit row.
    flaggedConsumerSellable: b2cEnabled === true,
  };
}

export async function applyPilotCatalog(file: PilotCatalogFile, options: {
  actorId?: string;
  assetBaseUrl?: string;
  testPassword?: string;
  /**
   * Publish rows that have no verified sale price as quote-only catalogue
   * entries. They remain `isB2CEnabled=false` and carry no ProductPrice, so
   * the storefront can discover them and start an RFQ but checkout cannot sell
   * them. Defaults to false; callers must state this commercial decision.
   */
  publishQuoteOnly?: boolean;
  /**
   * Consumer-channel flag for every row that does not state its own.
   *
   * Unstated (the default) means: create new products quote-only
   * (`PILOT_DEFAULT_B2C_ENABLED`, i.e. `false`) and leave an existing
   * product's flag untouched. Passing `true` or `false` here states an answer
   * for the whole file and overwrites what is stored, which is how a whole
   * sheet is put on, or taken off, the consumer channel in one import.
   *
   * Per-row `isB2CEnabled` wins over this option.
   */
  defaultB2CEnabled?: boolean;
} = {}) {
  const validation = validatePilotCatalog(file);
  if (validation.errors.length) throw new Error(`Catalog validation failed: ${validation.errors.slice(0, 10).join("; ")}`);

  // One transaction makes the import all-or-nothing, including its audit row.
  // A generous explicit timeout is required for the bounded 20k-row pilot file.
  return db.$transaction(async (tx) => {
    if (options.actorId) await requireCurrentAdminActor(tx, options.actorId);
    const sellerKeys = [...new Set(file.records.map((row) => row.sellerKey))].sort();
    await lockPilotSellerKeys(tx, sellerKeys);

    // Every commercial transaction acquires the complete lock set once in the
    // global order: sellers, then products. This prevents checkout/import and
    // reversed multi-seller imports from deadlocking.
    const existingUsers = await tx.user.findMany({
      where: { email: { in: sellerKeys.map((key) => `pilot.catalog+${key}@avenick.test`) } },
      select: { sellerProfile: { select: { id: true } } },
    });
    const existingProductsForLocks = await tx.product.findMany({
      where: { sku: { in: file.records.map((row) => row.sku) } },
      select: { id: true },
    });
    await lockSellerCommercialRows(tx, existingUsers.flatMap((user) => user.sellerProfile ? [user.sellerProfile.id] : []));
    await lockProductCommercialRows(tx, existingProductsForLocks.map(({ id }) => id));

    const contexts = new Map<string, Awaited<ReturnType<typeof ensureSeller>>>();
    for (const key of sellerKeys) {
      contexts.set(key, await ensureSeller(tx, key, options.testPassword));
    }

    // SKU is globally unique. Re-import may update only a product previously
    // created by this importer for the same deterministic pilot seller; never
    // transfer another seller's catalog merely because an input SKU collides.
    const existing = await tx.product.findMany({
      where: { sku: { in: file.records.map((row) => row.sku) } },
      select: { sku: true, sellerId: true, status: true, deletedAt: true, commercialMetadata: { select: { sourceSystem: true } } },
    });
    const withheldSkus = new Set(existing
      .filter((product) => product.deletedAt || product.status === "SUPPRESSED" || product.status === "SUSPENDED" || product.status === "REJECTED")
      .map((product) => product.sku));
    const rowBySku = new Map(file.records.map((row) => [row.sku, row]));
    for (const product of existing) {
      const row = rowBySku.get(product.sku);
      const expectedSeller = row ? contexts.get(row.sellerKey)?.seller.id : undefined;
      if (
        !expectedSeller ||
        product.sellerId !== expectedSeller ||
        product.commercialMetadata?.sourceSystem !== "CLIENT_PILOT_CATALOG"
      ) {
        throw new Error(`Catalog SKU ${product.sku} already belongs to a non-pilot or different seller product`);
      }
    }

    let activeWithVerifiedPrice = 0;
    let quoteOnlyWithoutPrice = 0;
    let draftUnpublishable = 0;
    let rowsWithSourceStock = 0;
    let rowsWithMappedMedia = 0;
    let rowsFlaggedConsumerSellable = 0;
    for (const row of file.records) {
      const context = contexts.get(row.sellerKey);
      if (!context) throw new Error(`Seller context missing for ${row.sellerKey}`);
      const applied = await upsertProduct(
        tx,
        row,
        context.seller.id,
        context.location.id,
        options.assetBaseUrl,
        options.defaultB2CEnabled,
        options.publishQuoteOnly === true,
        withheldSkus.has(row.sku),
      );
      if (applied.hasVerifiedPrice) activeWithVerifiedPrice += 1;
      if (applied.active && !applied.hasVerifiedPrice) quoteOnlyWithoutPrice += 1;
      if (!applied.active) draftUnpublishable += 1;
      if (applied.hasSourceStock) rowsWithSourceStock += 1;
      if (applied.hasMappedMedia) rowsWithMappedMedia += 1;
      if (applied.flaggedConsumerSellable) rowsFlaggedConsumerSellable += 1;
    }

    const result = {
      imported: file.records.length,
      activeWithVerifiedPrice,
      quoteOnlyWithoutPrice,
      draftUnpublishable,
      rowsWithSourceStock,
      rowsWithMappedMedia,
      rowsFlaggedConsumerSellable,
      sellerKeys: [...contexts.keys()],
      source: file.generatedFrom ?? "client-supplied pilot catalog",
    };
    if (options.actorId) {
      const actor = await tx.user.findUniqueOrThrow({ where: { id: options.actorId }, select: { role: true } });
      await tx.auditLog.create({
        data: {
          actorId: options.actorId,
          entityType: "PilotCatalogImport",
          entityId: createHash("sha256").update(JSON.stringify(result)).digest("hex").slice(0, 24),
          action: AuditAction.CREATE,
          after: { ...result, actorRole: actor.role, tenantScope: "pilot-catalog" },
        },
      });
    }
    return result;
  }, { maxWait: 10_000, timeout: 15 * 60_000 });
}
