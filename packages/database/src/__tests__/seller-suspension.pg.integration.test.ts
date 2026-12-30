import { beforeAll, describe, expect, it } from "vitest";
import {
  db, setUserStatus, listProducts, getProductBySlug, secureCreateOrder, publicProductWhere, createRFQ, submitSupplierQuote, acceptPersonalSupplierQuote,
  listPersonalRfqSellers,
} from "../index";
import { integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const stamp = `seller-suspension-${Date.now()}`;

async function user(tag: string, role: "CONSUMER" | "SELLER_OWNER" | "ADMIN") {
  return db.user.create({ data: { email: `${stamp}-${tag}@example.test`, firstName: "Seller", lastName: tag, role, status: "ACTIVE" } });
}
async function sellerFor(tag: string) {
  const owner = await user(tag, "SELLER_OWNER");
  const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: `${stamp}-${tag}`, crNumber: `${stamp}-${tag}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
  return { owner, seller };
}

run("seller owner account standing", () => {
  let adminId = "";
  beforeAll(async () => { adminId = (await user("admin", "ADMIN")).id; });

  it("a suspended seller account's products are neither listed nor orderable", async () => {
    const { owner, seller } = await sellerFor("owner");
    const buyer = await user("buyer", "CONSUMER");
    const category = await db.category.create({ data: { nameEn: `${stamp}-pump`, nameAr: "قطع", slug: `${stamp}-pump`, isActive: true } });
    const product = await db.product.create({ data: {
      sellerId: seller.id, categoryId: category.id, sku: `${stamp}-pump`, slug: `${stamp}-pump`, nameEn: "Suspended pump", nameAr: "مضخة",
      status: "ACTIVE", isPubliclyDiscoverable: true, isB2CEnabled: true, prices: { create: { type: "B2C", currency: "AED", price: 100, vatRate: 5 } },
    } });
    const warehouse = await db.warehouse.create({ data: { sellerId: seller.id, nameEn: "W", type: "SELLER", country: "AE", city: "Dubai" } });
    const location = await db.inventoryLocation.create({ data: { warehouseId: warehouse.id, code: "A1" } });
    await db.inventoryStock.create({ data: { productId: product.id, locationId: location.id, qty: 10 } });
    const listed = async () => JSON.stringify(await listProducts({ sellerId: seller.id })).includes(product.id);
    expect(await listed()).toBe(true); // control: visible before suspension

    await setUserStatus({ userId: owner.id, status: "SUSPENDED", actorId: adminId, actorRole: "ADMIN", reason: "fraud report" });
    expect((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).status).toBe("SUSPENDED");

    const order = await secureCreateOrder({
      userId: buyer.id, type: "B2C", currency: "AED", items: [{ productId: product.id, quantity: 1 }],
      shippingAddress: { label: "Home", line1: "1 St", city: "Dubai", country: "AE" },
    } as never).then(() => "ORDER CREATED", (e: Error) => `refused: ${e.message}`);
    expect({ listed: await listed(), detail: Boolean(await getProductBySlug(product.slug)), order })
      .toEqual({ listed: false, detail: false, order: expect.stringMatching(/^refused/) });
  });

  async function listing(tag: string) {
    const { owner, seller } = await sellerFor(tag);
    const category = await db.category.create({ data: { nameEn: `${stamp}-${tag}`, nameAr: "قطع", slug: `${stamp}-${tag}`, isActive: true } });
    const product = await db.product.create({ data: {
      sellerId: seller.id, categoryId: category.id, sku: `${stamp}-${tag}`, slug: `${stamp}-${tag}`, nameEn: `${tag} valve`, nameAr: "صمام",
      status: "ACTIVE", isPubliclyDiscoverable: true, isB2BEnabled: true,
    } });
    const visible = async () => ({
      listed: (await listProducts({ sellerId: seller.id })).total,
      detail: Boolean(await getProductBySlug(product.slug)),
      storefront: await db.product.count({ where: { ...publicProductWhere(undefined), id: product.id } }),
      rfqSeller: (await listPersonalRfqSellers()).some((row) => row.id === seller.id),
    });
    return { owner, seller, product, visible };
  }
  const suspend = (userId: string, status: "SUSPENDED" | "ACTIVE") =>
    setUserStatus({ userId, status, actorId: adminId, actorRole: "ADMIN", reason: "fraud report" });
  const shown = { listed: 1, detail: true, storefront: 1, rfqSeller: true };
  const hidden = { listed: 0, detail: false, storefront: 0, rfqSeller: false };

  it("reactivating the account puts the products back on sale", async () => {
    const { owner, visible } = await listing("reactivated");
    await suspend(owner.id, "SUSPENDED");
    expect(await visible()).toEqual(hidden);
    await suspend(owner.id, "ACTIVE");
    expect(await visible()).toEqual(shown);
  });

  it("a deleted owner account takes the products off sale", async () => {
    const { owner, visible } = await listing("deleted");
    expect(await visible()).toEqual(shown);
    await db.user.update({ where: { id: owner.id }, data: { deletedAt: new Date() } });
    expect(await visible()).toEqual(hidden);
  });

  it("refuses new quote requests to, and acceptance of quotes from, a suspended seller", async () => {
    const { owner, seller, product } = await listing("quoted");
    const buyer = await user("quoted-buyer", "CONSUMER");
    const request = () => ({
      buyerId: buyer.id, inviteSellerIds: [seller.id], items: [{ nameEn: "Valve", quantity: 2 }],
      responseDueAt: new Date(Date.now() + 3_600_000), awardByAt: new Date(Date.now() + 7_200_000),
    });
    const rfq = await createRFQ(request());
    const items = await db.rFQItem.findMany({ where: { rfqId: rfq.id } });
    const quote = await submitSupplierQuote({
      rfqId: rfq.id, sellerId: seller.id, actorId: owner.id, submissionKey: `${stamp}-quote`,
      items: items.map((item) => ({ rfqItemId: item.id, productId: product.id, unitPrice: 10, vatRate: 5 })),
      freightAmount: 0, freightVatRate: 0, validUntil: new Date(Date.now() + 86_400_000), leadTimeDays: 7, paymentTermsDays: 30,
    });

    await suspend(owner.id, "SUSPENDED");

    await expect(createRFQ(request())).rejects.toThrow(/active in the public marketplace/);
    await expect(acceptPersonalSupplierQuote({
      rfqId: rfq.id, quoteId: quote.id, buyerId: buyer.id, expectedFingerprint: quote.commercialFingerprint!,
    })).rejects.toThrow(/no longer active/);
    expect((await db.rFQQuote.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("SUBMITTED");
  });
});
