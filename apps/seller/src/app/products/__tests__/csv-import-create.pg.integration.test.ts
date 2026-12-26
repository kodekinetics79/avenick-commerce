import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { RATE_LIMITS, checkRateLimit, setRateLimitStore } from "@avenick/auth/rate-limit";
import { integrationDbEnabled, integrationSuite } from "@avenick/database/testing";

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { importProductsCsv } from "../actions";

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
});
