import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { RATE_LIMITS, checkRateLimit, setRateLimitStore } from "@avenick/auth/rate-limit";
import { integrationDbEnabled, integrationSuite } from "@avenick/database/testing";

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

import { importProductsCsv, updateProduct } from "../actions";
import ProductsPage from "../page";
import IssuesPage from "../../issues/page";
import type { ReactNode, ReactElement } from "react";
import React, { isValidElement } from "react";

function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  return [node, ...elements(node.props.children)];
}
import { buildProductCsv, parseCsv, toImportRows } from "@/components/products/csv";

const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const created = { users: [] as string[], sellers: [] as string[], products: [] as string[], category: "", brand: "" };

function installFreshRateLimitStore() {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  setRateLimitStore({
    async incr(key, windowMs) {
      const now = Date.now();
      const current = buckets.get(key);
      if (!current || current.resetAt <= now) {
        const fresh = { count: 1, resetAt: now + windowMs };
        buckets.set(key, fresh);
        return fresh;
      }
      current.count += 1;
      return current;
    },
  });
}

const storageEnv = {
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION,
  S3_BUCKET: process.env.S3_BUCKET,
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY,
  S3_SECRET_KEY: process.env.S3_SECRET_KEY,
  S3_PUBLIC_BASE_URL: process.env.S3_PUBLIC_BASE_URL,
};
let sellerId = "";

beforeEach(() => {
  vi.stubGlobal("React", React);
  installFreshRateLimitStore();
  // Exercise the same storage namespace validation as the real upload path.
  process.env.S3_ENDPOINT = "https://storage.example.test";
  process.env.S3_REGION = "us-east-1";
  process.env.S3_BUCKET = "certification-media";
  process.env.S3_ACCESS_KEY = "certification-access";
  process.env.S3_SECRET_KEY = "certification-secret";
  process.env.S3_PUBLIC_BASE_URL = "https://storage.example.test";
});

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  const owner = await db.user.create({
    data: { email: `csv-owner-${stamp}@example.test`, firstName: "CSV", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" },
  });
  created.users.push(owner.id);
  const seller = await db.sellerProfile.create({
    data: { userId: owner.id, businessNameEn: `CSV Seller ${stamp}`, crNumber: `CSV-${stamp}`, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" },
  });
  created.sellers.push(seller.id);
  sellerId = seller.id;
  const category = await db.category.create({
    data: { nameEn: `CSV Sensors ${stamp}`, nameAr: `CSV Sensors ${stamp}`, slug: `csv-sensors-${stamp}` },
  });
  created.category = category.id;
  const brand = await db.brand.create({ data: { nameEn: `CSV Brand ${stamp}`, slug: `csv-brand-${stamp}` } });
  created.brand = brand.id;
  authMock.mockResolvedValue({ user: { id: owner.id } });
});

afterAll(async () => {
  for (const [key, value] of Object.entries(storageEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (!integrationDbEnabled()) return;
  await db.product.deleteMany({ where: { sellerId: { in: created.sellers } } });
  if (created.category) await db.category.deleteMany({ where: { id: created.category } });
  if (created.brand) await db.brand.deleteMany({ where: { id: created.brand } });
  await db.sellerProfile.deleteMany({ where: { id: { in: created.sellers } } });
  await db.user.deleteMany({ where: { id: { in: created.users } } });
});

integrationSuite()("CSV product creation through the seller server action", () => {
  it("refuses a bulk import after the per-seller budget is exhausted", async () => {
    const ownerId = created.users[0]!;
    const seller = await db.sellerProfile.findUniqueOrThrow({ where: { userId: ownerId }, select: { id: true } });
    for (let attempt = 0; attempt < RATE_LIMITS.productCsvImport.limit; attempt++) {
      expect((await checkRateLimit(RATE_LIMITS.productCsvImport, seller.id)).ok).toBe(true);
    }
    await expect(importProductsCsv([{ sku: `CSV-RATE-${stamp}`, nameEn: "Blocked import" }]))
      .rejects.toThrow(/rate limit exceeded/i);
    expect(await db.product.findUnique({ where: { sku: `CSV-RATE-${stamp}` } })).toBeNull();
  });


  it("refuses a file over the batch ceiling instead of silently dropping rows", async () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      sku: `CSV-TOO-MANY-${stamp}-${index}`,
    }));
    await expect(importProductsCsv(rows)).rejects.toThrow(/1,000 data rows/i);
  });

  it("creates a draft with identity, description, price, stock, audit, and no public discovery", async () => {
    const sku = `CSV-DRAFT-${stamp}`;
    const result = await importProductsCsv([{
      sku,
      nameEn: "CSV industrial pressure transmitter",
      nameAr: "ناقل ضغط صناعي من CSV",
      descriptionEn: "Source-backed pressure transmitter description.",
      descriptionAr: "",
      categorySlug: `csv-sensors-${stamp}`,
      brandSlug: `csv-brand-${stamp}`,
      origin: "SA",
      isB2CEnabled: "false",
      isB2BEnabled: "true",
      moq: "2",
      status: "DRAFT",
      price: "99.50",
      currency: "SAR",
      stock: "7",
    }]);
    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 0 });
    expect(result.errors).toEqual([]);

    const product = await db.product.findUniqueOrThrow({
      where: { sku },
      include: { prices: true, inventory: true },
    });
    created.products.push(product.id);
    expect(product).toMatchObject({
      nameEn: "CSV industrial pressure transmitter",
      nameAr: "ناقل ضغط صناعي من CSV",
      descriptionEn: "Source-backed pressure transmitter description.",
      status: "DRAFT",
      isB2BEnabled: true,
      isB2CEnabled: false,
      isPubliclyDiscoverable: false,
      publishedAt: null,
      moq: 2,
      categoryId: created.category,
      brandId: created.brand,
      origin: "SA",
    });
    expect(product.prices).toHaveLength(1);
    expect(product.prices[0]).toMatchObject({ type: "B2B", currency: "SAR", minQty: 2 });
    expect(Number(product.prices[0]!.price)).toBe(99.5);
    expect(product.inventory).toHaveLength(1);
    expect(product.inventory[0]).toMatchObject({ qty: 7, reservedQty: 0 });

    const audit = await db.auditLog.findFirstOrThrow({
      where: { entityType: "Product", entityId: product.id, action: "CREATE" },
      select: { after: true },
    });
    expect(audit.after).toMatchObject({ source: "SELLER_CSV_IMPORT", status: "DRAFT", sku });
  });

  it("creates a review submission and refuses a CSV-requested activation", async () => {
    const reviewSku = `CSV-REVIEW-${stamp}`;
    const review = await importProductsCsv([{
      sku: reviewSku,
      nameEn: "CSV review pressure gauge",
      nameAr: "مقياس ضغط للمراجعة",
      descriptionEn: "Review submission from a bulk sheet.",
      categorySlug: `csv-sensors-${stamp}`,
      brandSlug: "",
      isB2CEnabled: "false",
      isB2BEnabled: "true",
      moq: "1",
      status: "SUBMIT_FOR_REVIEW",
      price: "45.00",
      currency: "SAR",
      stock: "0",
      imageUrl: `https://storage.example.test/public/sellers/${sellerId}/products/pressure-0123456789ab.webp`,
    }]);
    expect(review).toMatchObject({ created: 1, updated: 0, skipped: 0 });
    const submitted = await db.product.findUniqueOrThrow({ where: { sku: reviewSku } });
    created.products.push(submitted.id);
    expect(submitted).toMatchObject({ status: "PENDING_REVIEW", isPubliclyDiscoverable: false });

    const activationSku = `CSV-ACTIVATE-${stamp}`;
    const activation = await importProductsCsv([{
      sku: activationSku,
      nameEn: "CSV must not activate",
      nameAr: "يجب ألا يُنشَر",
      categorySlug: `csv-sensors-${stamp}`,
      isB2CEnabled: "false",
      isB2BEnabled: "true",
      status: "ACTIVE",
    }]);
    expect(activation).toMatchObject({ created: 0, updated: 0, skipped: 1 });
    expect(activation.errors[0]).toMatch(/review/i);
    expect(await db.product.findUnique({ where: { sku: activationSku } })).toBeNull();
  });

  it("refuses a placeholder-service image on a review-ready new row", async () => {
    const sku = `CSV-PLACEHOLDER-${stamp}`;
    const result = await importProductsCsv([{
      sku,
      nameEn: "CSV placeholder rejected",
      nameAr: "صورة بديلة مرفوضة",
      categorySlug: `csv-sensors-${stamp}`,
      isB2CEnabled: "false",
      isB2BEnabled: "true",
      status: "SUBMIT_FOR_REVIEW",
      price: "20.00",
      currency: "SAR",
      imageUrl: "https://placehold.co/600x600/png",
    }]);
    expect(result).toMatchObject({ created: 0, updated: 0, skipped: 1 });
    expect(result.errors[0]).toMatch(/only images uploaded through this form/i);
    expect(await db.product.findUnique({ where: { sku } })).toBeNull();
  });

  it("refuses a review-ready new row without a primary image", async () => {
    const sku = `CSV-NO-IMAGE-${stamp}`;
    const result = await importProductsCsv([{
      sku,
      nameEn: "CSV image required",
      nameAr: "صورة مطلوبة",
      categorySlug: `csv-sensors-${stamp}`,
      isB2CEnabled: "false",
      isB2BEnabled: "true",
      status: "SUBMIT_FOR_REVIEW",
      price: "20.00",
      currency: "SAR",
    }]);
    expect(result).toMatchObject({ created: 0, updated: 0, skipped: 1 });
    expect(result.errors[0]).toMatch(/primary imageUrl/i);
    expect(await db.product.findUnique({ where: { sku } })).toBeNull();
  });

  it("creates one base price for every enabled channel and preserves an explicit zero-stock row", async () => {
    const sku = `CSV-DUAL-${stamp}`;
    const result = await importProductsCsv([{
      sku,
      nameEn: "CSV dual-channel listing",
      nameAr: "قائمة ثنائية القناة",
      categorySlug: `csv-sensors-${stamp}`,
      brandSlug: "",
      isB2CEnabled: "true",
      isB2BEnabled: "true",
      moq: "1",
      status: "DRAFT",
      price: "12.25",
      currency: "AED",
      stock: "0",
    }]);
    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 0 });
    const product = await db.product.findUniqueOrThrow({
      where: { sku },
      include: { prices: { orderBy: { type: "asc" } }, inventory: true },
    });
    created.products.push(product.id);
    expect(product.prices.map((price) => ({ type: price.type, amount: Number(price.price), currency: price.currency }))).toEqual([
      { type: "B2B", amount: 12.25, currency: "AED" },
      { type: "B2C", amount: 12.25, currency: "AED" },
    ]);
    expect(product.inventory).toHaveLength(1);
    expect(product.inventory[0]).toMatchObject({ qty: 0, reservedQty: 0 });
  });


  it("refuses a duplicate SKU inside one batch before creating a partial pair", async () => {
    const sku = `CSV-DUPLICATE-${stamp}`;
    const result = await importProductsCsv([
      {
        sku,
        nameEn: "CSV duplicate first row",
        nameAr: "الصف الأول المكرر",
        categorySlug: `csv-sensors-${stamp}`,
        isB2CEnabled: "false",
        isB2BEnabled: "true",
        status: "DRAFT",
      },
      {
        sku,
        nameEn: "CSV duplicate second row",
        nameAr: "الصف الثاني المكرر",
        categorySlug: `csv-sensors-${stamp}`,
        isB2CEnabled: "false",
        isB2BEnabled: "true",
        status: "DRAFT",
      },
    ]);
    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 1 });
    expect(result.errors[0]).toMatch(/appears more than once/i);
    const products = await db.product.findMany({ where: { sku }, select: { id: true, nameEn: true } });
    expect(products).toHaveLength(1);
    created.products.push(products[0]!.id);
    expect(products[0]!.nameEn).toBe("CSV duplicate first row");
  });

  it("updates both channel prices when one price column carries a dual-channel listing", async () => {
    const sku = `CSV-DUAL-UPDATE-${stamp}`;
    const first = await importProductsCsv([{
      sku,
      nameEn: "CSV dual-channel initial",
      nameAr: "قائمة ثنائية أولية",
      categorySlug: `csv-sensors-${stamp}`,
      isB2CEnabled: "true",
      isB2BEnabled: "true",
      moq: "1",
      status: "DRAFT",
      price: "10.00",
      currency: "SAR",
    }]);
    expect(first).toMatchObject({ created: 1, updated: 0, skipped: 0 });
    const product = await db.product.findUniqueOrThrow({ where: { sku } });
    created.products.push(product.id);

    const second = await importProductsCsv([{ sku, price: "12.50", currency: "SAR" }]);
    expect(second).toMatchObject({ created: 0, updated: 1, skipped: 0 });
    const prices = await db.productPrice.findMany({ where: { productId: product.id, isActive: true }, orderBy: { type: "asc" } });
    expect(prices.map((price) => ({ type: price.type, amount: Number(price.price) }))).toEqual([
      { type: "B2B", amount: 12.5 },
      { type: "B2C", amount: 12.5 },
    ]);
  });

  it("round-trips every exported listing field into an existing row", async () => {
    const sku = `CSV-FULL-UPDATE-${stamp}`;
    const initial = await importProductsCsv([{
      sku,
      nameEn: "CSV initial full row",
      nameAr: "الصف الأول",
      descriptionEn: "Initial description",
      categorySlug: `csv-sensors-${stamp}`,
      isB2CEnabled: "false",
      isB2BEnabled: "true",
      moq: "1",
      status: "DRAFT",
    }]);
    expect(initial.created).toBe(1);
    const first = await db.product.findUniqueOrThrow({ where: { sku } });
    created.products.push(first.id);

    const updated = await importProductsCsv([{
      sku,
      nameEn: "CSV fully updated row",
      nameAr: "الصف المحدث",
      descriptionEn: "Updated English description",
      descriptionAr: "وصف عربي محدث",
      categorySlug: `csv-sensors-${stamp}`,
      brandSlug: `csv-brand-${stamp}`,
      origin: "SA",
      isB2CEnabled: "true",
      isB2BEnabled: "true",
      moq: "4",
    }]);
    expect(updated).toMatchObject({ created: 0, updated: 1, skipped: 0 });
    expect(await db.product.findUniqueOrThrow({ where: { sku } })).toMatchObject({
      nameEn: "CSV fully updated row",
      nameAr: "الصف المحدث",
      descriptionEn: "Updated English description",
      descriptionAr: "وصف عربي محدث",
      categoryId: created.category,
      brandId: created.brand,
      origin: "SA",
      isB2CEnabled: true,
      isB2BEnabled: true,
      moq: 4,
    });
  });

  it("updates the existing row by SKU without bypassing the review guard", async () => {
    const sku = `CSV-UPDATE-${stamp}`;
    const first = await importProductsCsv([{
      sku,
      nameEn: "CSV first name",
      nameAr: "الاسم الأول",
      descriptionEn: "First description",
      categorySlug: `csv-sensors-${stamp}`,
      isB2CEnabled: "false",
      isB2BEnabled: "true",
      status: "DRAFT",
    }]);
    expect(first).toMatchObject({ created: 1, updated: 0 });
    const product = await db.product.findUniqueOrThrow({ where: { sku } });
    created.products.push(product.id);

    const second = await importProductsCsv([{ sku, nameEn: "CSV reviewed name" }]);
    expect(second).toMatchObject({ created: 0, updated: 1, skipped: 0 });
    expect(await db.product.findUniqueOrThrow({ where: { sku } })).toMatchObject({
      nameEn: "CSV reviewed name",
      status: "DRAFT",
      isPubliclyDiscoverable: false,
    });
  });
  it("refreshes listing health and issues for a create-only import", async () => {
    const sku = `CSV-HEALTH-${stamp}`;
    expect((await importProductsCsv([{ sku, nameEn: "Health fixture", categorySlug: `csv-sensors-${stamp}`, isB2BEnabled: "true", price: "10", currency: "SAR", stock: "5" }])).created).toBe(1);
    const product = await db.product.findUniqueOrThrow({ where: { sku }, include: { issues: true } });
    expect(product.listingHealth).toBe(35);
    expect(product.issues.map((issue) => issue.issueType).sort()).toEqual(["MISSING_ARABIC_DESCRIPTION", "MISSING_ARABIC_TITLE", "MISSING_IMAGES"]);
  });

  it("allocates another URL when two different SKUs normalize to the same slug", async () => {
    const common = { nameEn: "Slug collision", categorySlug: `csv-sensors-${stamp}`, isB2BEnabled: "true" };
    const result = await importProductsCsv([{ ...common, sku: `COLLIDE_A-${stamp}` }, { ...common, sku: `COLLIDE-A-${stamp}` }]);
    expect(result).toMatchObject({ created: 2, skipped: 0, errors: [] });
    const products = await db.product.findMany({ where: { sellerId, nameEn: common.nameEn } });
    expect(new Set(products.map((product) => product.slug)).size).toBe(2);
  });

  it("records one stock movement and treats a repeated absolute stock import as a no-op", async () => {
    const sku = `CSV-MOVEMENT-${stamp}`;
    await importProductsCsv([{ sku, nameEn: "Movement fixture", categorySlug: `csv-sensors-${stamp}`, isB2BEnabled: "true", stock: "10" }]);
    const product = await db.product.findUniqueOrThrow({ where: { sku }, include: { inventory: true } });
    const stockId = product.inventory[0]!.id;
    expect((await importProductsCsv([{ sku, stock: "8" }])).updated).toBe(1);
    const movements = await db.inventoryMovement.findMany({ where: { stockId, type: "ADJUSTMENT" } });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ qty: 8, createdBy: created.users[0], reference: `CSV_UPDATE:${sku}` });
    expect((await importProductsCsv([{ sku, stock: "8" }])).updated).toBe(0);
    expect(await db.inventoryMovement.count({ where: { stockId, type: "ADJUSTMENT" } })).toBe(1);
  });

  it("round-trips on-hand stock without subtracting reservations a second time", async () => {
    const sku = `CSV-ROUNDTRIP-${stamp}`;
    await importProductsCsv([{ sku, nameEn: "Stock roundtrip", categorySlug: `csv-sensors-${stamp}`, isB2BEnabled: "true", stock: "10" }]);
    const product = await db.product.findUniqueOrThrow({ where: { sku }, include: { inventory: true } });
    await db.inventoryStock.update({ where: { id: product.inventory[0]!.id }, data: { reservedQty: 4 } });
    const source = { ...product, categorySlug: `csv-sensors-${stamp}`, categoryLabel: "Sensors", brandSlug: null, brandLabel: null, price: null, currency: null, csvPrice: null, csvCurrency: null, imageUrl: null, available: 6, onHand: 10, stockRecorded: true };
    const parsed = toImportRows(parseCsv(buildProductCsv([source])));
    expect("rows" in parsed).toBe(true);
    if (!("rows" in parsed)) throw new Error("CSV did not parse");
    await importProductsCsv(parsed.rows);
    expect(await db.inventoryStock.findUniqueOrThrow({ where: { id: product.inventory[0]!.id } })).toMatchObject({ qty: 10, reservedQty: 4 });
  });

  it("reports invalid descriptions instead of silently applying the other cells", async () => {
    const sku = `CSV-DESC-${stamp}`;
    await importProductsCsv([{ sku, nameEn: "Description fixture", categorySlug: `csv-sensors-${stamp}`, isB2BEnabled: "true" }]);
    const result = await importProductsCsv([{ sku, nameEn: "Valid changed name", descriptionEn: "x".repeat(5001), descriptionAr: "x".repeat(5001) }]);
    expect(result.updated).toBe(1);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.join(" ")).toMatch(/description not changed/i);
    expect(await db.product.findUniqueOrThrow({ where: { sku } })).toMatchObject({ nameEn: "Valid changed name", descriptionEn: null, descriptionAr: null });
  });

  it("applies the product form SKU validation to direct CSV calls", async () => {
    const sku = `=INVALID-${stamp}`;
    const result = await importProductsCsv([{ sku, nameEn: "Invalid SKU fixture", categorySlug: `csv-sensors-${stamp}`, isB2BEnabled: "true" }]);
    expect(result).toMatchObject({ created: 0, skipped: 1 });
    expect(await db.product.findUnique({ where: { sku } })).toBeNull();
  });

  it("does not flatten different channel prices when an exported row is imported unchanged", async () => {
    const sku = `CSV-PRICES-${stamp}`;
    await importProductsCsv([{ sku, nameEn: "Different channel prices", categorySlug: `csv-sensors-${stamp}`, isB2BEnabled: "true", isB2CEnabled: "true", price: "10", currency: "SAR" }]);
    const product = await db.product.findUniqueOrThrow({ where: { sku } });
    await db.productPrice.updateMany({ where: { productId: product.id, type: "B2C" }, data: { price: 20 } });
    const tree = await ProductsPage({});
    const rows = elements(tree).find((node) => Array.isArray(node.props.rows))!.props.rows;
    const parsed = toImportRows(parseCsv(buildProductCsv(rows.filter((row: { id: string }) => row.id === product.id))));
    if (!("rows" in parsed)) throw new Error("CSV did not parse");
    await importProductsCsv(parsed.rows);
    const prices = await db.productPrice.findMany({ where: { productId: product.id, isActive: true }, orderBy: { type: "asc" } });
    expect(prices.map((price) => Number(price.price))).toEqual([10, 20]);
  });

  it("excludes archived listings from the issue queue and its counts", async () => {
    const product = await db.product.create({ data: { sellerId, categoryId: created.category, sku: `ARCH-ISSUE-${stamp}`, slug: `arch-issue-${stamp}`, nameEn: "Archived issue", nameAr: "Archived", deletedAt: new Date(), issues: { create: { issueType: "NO_PRICE", severity: "ERROR", message: "Archived price issue" } } } });
    const tree = elements(await IssuesPage());
    expect(tree.filter((node) => typeof node.props.href === "string" && node.props.href.includes(product.id))).toHaveLength(0);
    const open = await db.productIssue.count({ where: { product: { sellerId, deletedAt: null }, resolvedAt: null } });
    expect(tree.find((node) => node.props.label === "Open issues")!.props.value).toBe(open);
  });

  it("offers pricing and compliance fixes only to capabilities that can use the product editor", async () => {
    const staff = await db.user.create({ data: { email: `csv-issue-staff-${stamp}@test.invalid`, firstName: "Issue", lastName: "Staff", role: "SELLER_STAFF", status: "ACTIVE" } });
    created.users.push(staff.id);
    await db.sellerMembership.create({ data: { userId: staff.id, sellerId, isActive: true, permissions: ["catalog.view"] } });
    const product = await db.product.create({ data: { sellerId, categoryId: created.category, sku: `LINK-ISSUE-${stamp}`, slug: `link-issue-${stamp}`, nameEn: "Issue link", nameAr: "Issue", issues: { create: [
      { issueType: "NO_PRICE", severity: "ERROR", message: "Price issue" },
      { issueType: "MISSING_COMPLIANCE", severity: "ERROR", message: "Compliance issue" },
    ] } } });
    authMock.mockResolvedValue({ user: { id: staff.id } });
    try {
      const readOnly = elements(await IssuesPage());
      expect(readOnly.filter((node) => typeof node.props.href === "string" && node.props.href.includes(product.id))).toHaveLength(0);
      await db.sellerMembership.updateMany({ where: { userId: staff.id }, data: { permissions: ["catalog.manage"] } });
      const catalogOnly = elements(await IssuesPage());
      const fixLinks = catalogOnly.filter((node) => node.props.href === `/products/${product.id}/edit`);
      expect(fixLinks.some((node) => Array.isArray(node.props.children) && node.props.children[0] === "Set pricing")).toBe(false);
      expect(fixLinks.some((node) => Array.isArray(node.props.children) && node.props.children[0] === "Upload documents")).toBe(true);
    } finally { authMock.mockResolvedValue({ user: { id: created.users[0] } }); }
  });

  it("rejects a stale product form instead of overwriting another editor's saved copy", async () => {
    const product = await db.product.create({ data: { sellerId, categoryId: created.category, sku: `STALE-${stamp}`, slug: `stale-${stamp}`, nameEn: "Original name", nameAr: "Original", isB2BEnabled: true } });
    const input = { sku: product.sku, nameEn: "Stale replacement", nameAr: product.nameAr, descriptionEn: "", descriptionAr: "", categoryId: created.category, brandId: null, origin: null, isB2CEnabled: false, isB2BEnabled: true, moq: 1, tags: [], images: [], updatedAtAsLoaded: product.updatedAt.toISOString() };
    await db.product.update({ where: { id: product.id }, data: { nameEn: "Other editor's save", updatedAt: new Date(product.updatedAt.getTime() + 1000) } });
    const result = await updateProduct(product.id, input, "SAVE");
    expect(result.ok).not.toBe(true);
    expect(result.error).toMatch(/changed|reload/i);
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).nameEn).toBe("Other editor's save");
  });

  it.each(["SUPPRESSED", "SUSPENDED"] as const)("voids the approval of a %s listing on a material form or CSV edit, without lifting the takedown", async (status) => {
    const make = (path: string) => db.product.create({ data: {
      sellerId, categoryId: created.category, sku: `${status}-${path}-${stamp}`, slug: `${status}-${path}-${stamp}`.toLowerCase(),
      nameEn: "Approved name", nameAr: "Approved", isB2BEnabled: true, status, publishedAt: new Date("2026-01-01"),
    } });
    const viaForm = await make("FORM");
    const viaCsv = await make("CSV");

    const result = await updateProduct(viaForm.id, {
      sku: viaForm.sku, nameEn: "Changed while taken down", nameAr: viaForm.nameAr, descriptionEn: "", descriptionAr: "",
      categoryId: created.category, brandId: null, origin: null, isB2CEnabled: false, isB2BEnabled: true, moq: 1, tags: [], images: [],
      updatedAtAsLoaded: viaForm.updatedAt.toISOString(),
    }, "SAVE");
    // Not "sent for review": the listing stays where the platform put it.
    expect(result).toMatchObject({ ok: true, reviewRequired: false });
    expect(await importProductsCsv([{ sku: viaCsv.sku, nameEn: "Changed by spreadsheet" }]))
      .toMatchObject({ updated: 1, errors: [] });

    for (const id of [viaForm.id, viaCsv.id]) {
      expect(await db.product.findUniqueOrThrow({ where: { id } }))
        .toMatchObject({ status, publishedAt: null, isPubliclyDiscoverable: false });
    }
  });

  it("reports unsupported image and currency-only edits rather than silently ignoring them", async () => {
    const sku = `CSV-IGNORED-${stamp}`;
    await importProductsCsv([{ sku, nameEn: "Unapplied fields", categorySlug: `csv-sensors-${stamp}`, isB2BEnabled: "true" }]);
    const result = await importProductsCsv([{ sku, imageUrl: "https://example.test/new.webp", currency: "SAR" }]);
    expect(result.errors.some((error) => /image.*not changed/i.test(error))).toBe(true);
    expect(result.errors.some((error) => /currency.*not changed/i.test(error))).toBe(true);
  });

  it("routes a missing first stock record to the editor that can create it", async () => {
    const product = await db.product.create({ data: { sellerId, categoryId: created.category, sku: `FIRST-STOCK-${stamp}`, slug: `first-stock-${stamp}`, nameEn: "No stock record", nameAr: "No stock", issues: { create: { issueType: "NO_STOCK", severity: "WARNING", message: "No available inventory" } } } });
    const action = elements(await IssuesPage()).find((node) => Array.isArray(node.props.children) && node.props.children[0] === "Update inventory" && node.props.href?.includes(product.id));
    expect(action?.props.href).toBe(`/products/${product.id}/edit`);
  });

});
