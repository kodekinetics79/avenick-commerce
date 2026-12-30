import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "@avenick/database";
import { integrationDbEnabled, integrationSuite } from "@avenick/database/testing";
import { readPublicBrands } from "../public-brands";
import { readPublicCategoryTree } from "../public-category-tree";
const run = integrationSuite();
const stamp = `storefront-brand-${Date.now()}`;
const ids = { users: [] as string[], sellers: [] as string[], brands: [] as string[], products: [] as string[], category: "" };
beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  const category = await db.category.create({ data: { slug: stamp, nameEn: stamp, nameAr: stamp } });
  ids.category = category.id;
  for (const suffix of ["mixed", "withdrawn"]) {
    const brand = await db.brand.create({ data: { slug: `${stamp}-${suffix}`, nameEn: suffix } });
    ids.brands.push(brand.id);
  }
  for (const state of ["active", "suspended", "deleted", "owner-suspended", "owner-deleted"]) {
    const user = await db.user.create({ data: { email: `${stamp}-${state}@test.invalid`, firstName: "Brand", lastName: state, role: "SELLER_OWNER", status: state === "owner-suspended" ? "SUSPENDED" : "ACTIVE", deletedAt: state === "owner-deleted" ? new Date() : null } });
    ids.users.push(user.id);
    const seller = await db.sellerProfile.create({ data: { userId: user.id, businessNameEn: state, crNumber: `${stamp}-${state}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: state === "suspended" ? "SUSPENDED" : "ACTIVE", deletedAt: state === "deleted" ? new Date() : null } });
    ids.sellers.push(seller.id);
    for (const brandId of state === "active" ? [ids.brands[0]!] : ids.brands) {
      const sku = `${stamp}-${state}-${brandId}`;
      const product = await db.product.create({ data: { sku, slug: sku, nameEn: sku, nameAr: sku, sellerId: seller.id, categoryId: category.id, brandId, status: "ACTIVE", isPubliclyDiscoverable: true } });
      ids.products.push(product.id);
    }
  }
});
afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.product.deleteMany({ where: { id: { in: ids.products } } });
  await db.brand.deleteMany({ where: { id: { in: ids.brands } } });
  if (ids.category) await db.category.delete({ where: { id: ids.category } });
  await db.sellerProfile.deleteMany({ where: { id: { in: ids.sellers } } });
  await db.user.deleteMany({ where: { id: { in: ids.users } } });
});
run("public brand discovery agrees with the reachable catalog", () => {
  it("omits a brand whose only sellers, or their owner accounts, are suspended or deleted", async () => {
    expect((await readPublicBrands()).some(b => b.id === ids.brands[1])).toBe(false);
  });
  it("counts only listings a visitor can open", async () => {
    expect((await readPublicBrands()).find(b => b.id === ids.brands[0])?._count.products).toBe(1);
  });
  it("leaves a category off the menu when its only stock belongs to a suspended owner", async () => {
    const listed = async () => (await readPublicCategoryTree()).some((node) => node.id === ids.category);
    expect(await listed()).toBe(true);
    await db.user.update({ where: { id: ids.users[0]! }, data: { status: "SUSPENDED" } });
    try {
      expect(await listed()).toBe(false);
    } finally {
      await db.user.update({ where: { id: ids.users[0]! }, data: { status: "ACTIVE" } });
    }
  });
});
