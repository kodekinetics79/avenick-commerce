import React, { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
import { setRateLimitStore } from "@avenick/auth/rate-limit";

const authMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-instance", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key, getLocale: async () => "en" }));

import { createProduct, importProductsCsv } from "../actions";
import ProductsPage from "../page";
import { buildProductCsv, parseCsv, toImportRows } from "@/components/products/csv";

const run = integrationSuite();
const stamp = `csv-roundtrip-${Date.now()}`;
let userId = "", sellerId = "", categoryId = "";

function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

/** The real export -> unchanged re-import path. */
async function roundTrip(productId: string) {
  const tree = await ProductsPage({});
  const rows = elements(tree).find((node) => Array.isArray(node.props.rows))!.props.rows;
  const mine = rows.filter((row: { id: string }) => row.id === productId);
  expect(mine).toHaveLength(1);
  const parsed = toImportRows(parseCsv(buildProductCsv(mine)));
  if (!("rows" in parsed)) throw new Error(parsed.error.code);
  return { result: await importProductsCsv(parsed.rows), rows: parsed.rows };
}

async function create(sku: string, patch: Record<string, unknown>) {
  const created = await createProduct({
    sku, nameEn: `Gauge ${sku}`, nameAr: "مقياس", descriptionEn: "Plain description", descriptionAr: "وصف",
    categoryId, brandId: null, origin: null, isB2CEnabled: false, isB2BEnabled: true, moq: 1, tags: [],
    images: [{ url: `https://storage.example.test/public/sellers/${sellerId}/products/pressure-0123456789ab.webp`, altEn: "Gauge" }],
    prices: [{ type: "B2B", currency: "AED", price: "80.00", minQty: 1, maxQty: null }],
    stockQty: 5,
    ...patch,
  } as never, "SAVE_DRAFT");
  const product = await db.product.findFirst({ where: { sellerId, sku } });
  if (!product) throw new Error(`setup: createProduct refused: ${JSON.stringify(created)}`);
  await db.product.update({ where: { id: product.id }, data: { status: "ACTIVE", isPubliclyDiscoverable: true, publishedAt: new Date() } });
  return product.id;
}

run("unchanged CSV export/import round trip", () => {
  beforeAll(async () => {
    vi.stubGlobal("React", React);
    process.env.S3_PUBLIC_BASE_URL = "https://storage.example.test";
    process.env.S3_ENDPOINT = "https://storage.example.test";
    process.env.S3_BUCKET = "test";
    process.env.S3_REGION = "us-east-1";
    process.env.S3_ACCESS_KEY = "test";
    process.env.S3_SECRET_KEY = "test";
    const buckets = new Map<string, { count: number; resetAt: number }>();
    setRateLimitStore({ async incr(key: string, windowMs: number) {
      const current = buckets.get(key) ?? { count: 0, resetAt: Date.now() + windowMs };
      current.count += 1; buckets.set(key, current); return current;
    } });
    const user = await db.user.create({ data: { email: `${stamp}@example.test`, firstName: "Csv", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } });
    userId = user.id;
    const seller = await db.sellerProfile.create({ data: { userId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" } });
    sellerId = seller.id;
    categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp, isActive: true } })).id;
    authMock.mockResolvedValue({ user: { id: userId } });
  });
  afterAll(() => vi.unstubAllGlobals());

  it("control: a plain fully priced product survives the round trip untouched", async () => {
    const id = await create(`${stamp}-ctl`, {});
    const { result } = await roundTrip(id);
    const after = await db.product.findUniqueOrThrow({ where: { id }, include: { prices: true } });
    expect({ result, status: after.status, description: after.descriptionEn, prices: after.prices.map((p) => p.type) })
      .toMatchObject({ status: "ACTIVE", description: "Plain description", prices: ["B2B"] });
  });

  it("does not invent a B2C price from a blank price cell", async () => {
    const id = await create(`${stamp}-c1`, { isB2CEnabled: true, isB2BEnabled: true });
    const before = await db.productPrice.findMany({ where: { productId: id } });
    expect(before.map((p) => p.type)).toEqual(["B2B"]);
    const { rows } = await roundTrip(id);
    const after = await db.productPrice.findMany({ where: { productId: id }, orderBy: { type: "asc" } });
    expect({ exportedPriceCell: (rows[0] as { price?: unknown }).price ?? "", prices: after.map((p) => `${p.type} ${Number(p.price)}`) })
      .toMatchObject({ prices: ["B2B 80"] });
  });

  it("keeps a '- ' description and keeps the listing ACTIVE", async () => {
    const description = "- stainless body\n- IP65 rated";
    const id = await create(`${stamp}-c2`, { descriptionEn: description });
    await roundTrip(id);
    const after = await db.product.findUniqueOrThrow({ where: { id } });
    expect({ descriptionEn: after.descriptionEn, status: after.status }).toEqual({ descriptionEn: description, status: "ACTIVE" });
  });

  it("leaves an unchanged price row alone, including its stored VAT rate", async () => {
    const id = await create(`${stamp}-vat`, {});
    await db.productPrice.updateMany({ where: { productId: id }, data: { vatRate: 0 } });
    const before = await db.productPrice.findMany({ where: { productId: id } });
    const { result } = await roundTrip(id);
    const after = await db.productPrice.findMany({ where: { productId: id } });
    expect(result).toMatchObject({ errors: [] });
    expect(after).toEqual(before);
  });
});
