import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { ensureSellerInvoiceDrafts, saveSellerZatcaConfiguration } from "../services/zatca-invoices";
import { backfillTaxDocuments, issueCreditNotesForRefund, renderCreditNoteXml } from "../services/credit-notes";
import { secureCreateOrder } from "../services/secure-checkout";

const run = integrationSuite("parallel");
const stamp = `taxdoc-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const SA_VAT = "300000000000003";
let n = 0;
let buyerId = "", adminId = "", categoryId = "", productId = "";
const userIds: string[] = [];
const sellerIds: string[] = [];
const locationIds: string[] = [];

async function user(role: "CONSUMER" | "SELLER_OWNER" | "ADMIN") {
  const row = await db.user.create({
    data: { email: `${stamp}-${n++}@example.test`, firstName: "Tax", lastName: "Doc", role, status: "ACTIVE" },
  });
  userIds.push(row.id);
  return row.id;
}

async function seller(data: { vatNumber?: string | null; country?: "SA" | "AE" } = {}) {
  const ownerId = await user("SELLER_OWNER");
  const row = await db.sellerProfile.create({
    data: {
      userId: ownerId, businessNameEn: `${stamp}-${n}`, crNumber: `${stamp}-${n++}`, type: "DISTRIBUTOR",
      country: data.country ?? "SA", city: "Riyadh", status: "ACTIVE",
      vatNumber: data.vatNumber === undefined ? SA_VAT : data.vatNumber,
    },
  });
  sellerIds.push(row.id);
  return { id: row.id, ownerId };
}

/** A paid SA order. Each line is [sellerId, net, vat]. Totals follow checkout's composition. */
async function order(
  lines: Array<[string, number, number]>,
  extra: {
    discount?: number; shipping?: number; shippingVat?: number; recordSplit?: boolean;
    total?: number; paymentStatus?: "PAID" | "UNPAID";
  } = {},
) {
  const net = lines.reduce((sum, line) => sum + line[1], 0);
  const vat = lines.reduce((sum, line) => sum + line[2], 0);
  const discount = extra.discount ?? 0;
  const shipping = extra.shipping ?? 0;
  const shippingVat = extra.shippingVat ?? 0;
  const split = extra.recordSplit ?? true;
  return db.order.create({
    data: {
      userId: buyerId, orderNumber: `${stamp}-${n++}`, type: "B2C", status: "CONFIRMED",
      paymentStatus: extra.paymentStatus ?? "PAID", currency: "SAR",
      shippingAddress: { line1: "King Road", city: "Riyadh", country: "SA" },
      subtotal: net, discountAmount: discount, shippingAmount: shipping, vatAmount: vat + shippingVat,
      goodsVatAmount: split ? vat : null, shippingVatAmount: split ? shippingVat : null,
      total: extra.total ?? net - discount + vat + shipping + shippingVat,
      items: {
        create: lines.map(([sellerId, lineNet, lineVat]) => ({
          sellerId, productId, sku: stamp, nameEn: "Cable <1m>", nameAr: "كابل", quantity: 1,
          unitPrice: lineNet, vatRate: lineNet ? (lineVat * 100) / lineNet : 0, vatAmount: lineVat,
          total: lineNet + lineVat, status: "PROCESSING" as const,
        })),
      },
    },
  });
}

const ensure = (orderId: string) => db.$transaction((tx) => ensureSellerInvoiceDrafts(tx, orderId));
const invoices = (orderId: string) =>
  db.taxInvoice.findMany({ where: { orderId }, include: { creditNotes: true }, orderBy: { createdAt: "asc" } });
const credit = (refundId: string) => db.$transaction((tx) => issueCreditNotesForRefund(tx, refundId));
const num = (value: unknown) => Number(value);

async function returnRefund(orderId: string, sellerId: string, net: number, vat: number) {
  const ret = await db.returnRequest.create({
    data: { returnNumber: `${stamp}-${n++}`, orderId, sellerId, reason: "Damaged", status: "REFUNDED" },
  });
  return db.refund.create({
    data: { orderId, returnRequestId: ret.id, amount: net + vat, netAmount: net, vatAmount: vat, status: "COMPLETED" },
  });
}

run("tax documents", () => {
  beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_COMPANY_VAT_NUMBER", SA_VAT);
    vi.stubEnv("NEXT_PUBLIC_COMPANY_CR_NUMBER", "1010101010");
    vi.stubEnv("NEXT_PUBLIC_COMPANY_HQ_ADDRESS", "1 Olaya St|Riyadh|Riyadh|11564|SA");
    buyerId = await user("CONSUMER");
    adminId = await user("ADMIN");
    categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
    const owner = await seller();
    productId = (
      await db.product.create({
        data: { sellerId: owner.id, categoryId, sku: stamp, slug: stamp, nameEn: stamp, nameAr: stamp, status: "ACTIVE" },
      })
    ).id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { sellerId: { in: sellerIds } }] } });
    await db.returnRequest.deleteMany({ where: { order: { userId: buyerId } } });
    const items = await db.orderItem.findMany({ where: { order: { userId: buyerId } }, select: { id: true } });
    await db.orderLinePriceTrace.deleteMany({ where: { orderItemId: { in: items.map((item) => item.id) } } });
    await db.order.deleteMany({ where: { userId: buyerId } });
    await db.inventoryStock.deleteMany({ where: { locationId: { in: locationIds } } });
    await db.inventoryLocation.deleteMany({ where: { id: { in: locationIds } } });
    await db.warehouse.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await db.product.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.documentSequence.deleteMany({
      where: { key: { in: sellerIds.flatMap((id) => [`invoice:seller:${id}`, `credit-note:seller:${id}`]) } },
    });
    await db.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("numbers each seller's invoices without gaps or duplicates under concurrency", async () => {
    const a = await seller();
    const rolledBack = await order([[a.id, 100, 15]]);
    await expect(
      db.$transaction(async (tx) => {
        await ensureSellerInvoiceDrafts(tx, rolledBack.id);
        throw new Error("settlement failed");
      }),
    ).rejects.toThrow("settlement failed");

    const orders = await Promise.all(Array.from({ length: 6 }, () => order([[a.id, 100, 15]])));
    await Promise.all([...orders, rolledBack, orders[0]!].map((row) => ensure(row.id)));

    const issued = await db.taxInvoice.findMany({ where: { sellerId: a.id } });
    expect(issued.map((row) => row.invoiceNo).sort()).toEqual(
      Array.from({ length: 7 }, (_, i) => `INV-00000${i + 1}`),
    );
    expect(issued.every((row) => row.issuedAt && row.submissionStatus === "DRAFT")).toBe(true);
  });

  it("apportions an order discount so the invoices add up to what the buyer paid", async () => {
    const [a, b] = [await seller(), await seller()];
    const row = await order([[a.id, 200, 30], [b.id, 100, 15]], { discount: 30 });
    await ensure(row.id);

    const docs = await invoices(row.id);
    const of = (id: string) => docs.find((doc) => doc.sellerId === id)!;
    expect([num(of(a.id).netAmount), num(of(a.id).vatAmount), num(of(a.id).totalAmount)]).toEqual([180, 30, 210]);
    expect([num(of(b.id).netAmount), num(of(b.id).vatAmount), num(of(b.id).totalAmount)]).toEqual([90, 15, 105]);
    expect(docs.reduce((sum, doc) => sum + num(doc.totalAmount), 0)).toBe(num(row.total));
  });

  it("writes unsigned XML and a QR code and never claims a ZATCA status", async () => {
    const a = await seller();
    const row = await order([[a.id, 100, 15]]);
    await ensure(row.id);

    const [doc] = await invoices(row.id);
    expect(doc!.submissionStatus).toBe("DRAFT");
    expect(doc!.signedXml).toBeNull();
    expect(doc!.unsignedXml).toContain(doc!.invoiceNo!);
    expect(doc!.unsignedXml).toContain("Not submitted to ZATCA");
    expect(doc!.unsignedXml).toContain("Cable &lt;1m&gt;");
    const tags: Record<number, string> = {};
    const bytes = Buffer.from(doc!.qrCode!, "base64");
    for (let i = 0; i < bytes.length; i += 2 + bytes[i + 1]!) {
      tags[bytes[i]!] = bytes.subarray(i + 2, i + 2 + bytes[i + 1]!).toString("utf8");
    }
    expect(tags[2]).toBe(SA_VAT);
    expect(tags[4]).toBe("115.00");
    expect(tags[5]).toBe("15.00");
  });

  it("keeps a draft with a reason until the seller has the required identity", async () => {
    const a = await seller({ vatNumber: null });
    const row = await order([[a.id, 100, 15]]);
    await ensure(row.id);

    let [doc] = await invoices(row.id);
    expect([doc!.invoiceNo, doc!.issuedAt]).toEqual([null, null]);
    expect(JSON.stringify((doc!.sellerSnapshot as { draftReasons: string[] }).draftReasons)).toMatch(/VAT/);

    await db.sellerProfile.update({ where: { id: a.id }, data: { vatNumber: SA_VAT } });
    await ensure(row.id);
    [doc] = await invoices(row.id);
    expect(doc!.invoiceNo).toBe("INV-000001");
    expect((doc!.sellerSnapshot as { draftReasons: string[] }).draftReasons).toEqual([]);
  });

  it("invoices delivery and its VAT from the platform", async () => {
    const a = await seller();
    const row = await order([[a.id, 100, 15]], { shipping: 20, shippingVat: 3 });
    await ensure(row.id);
    await ensure(row.id);

    const docs = await invoices(row.id);
    expect(docs).toHaveLength(2);
    const platform = docs.find((doc) => doc.sellerId === null)!;
    expect([num(platform.netAmount), num(platform.vatAmount), num(platform.totalAmount)]).toEqual([20, 3, 23]);
    expect(platform.invoiceNo).toMatch(/^PLT-\d{6}$/);
    expect(docs.reduce((sum, doc) => sum + num(doc.totalAmount), 0)).toBe(num(row.total));
  });

  it("derives old delivery VAT only when the order's totals prove it", async () => {
    const a = await seller();
    const proven = await order([[a.id, 100, 15]], { shipping: 20, shippingVat: 3, recordSplit: false });
    const unproven = await order([[a.id, 100, 15]], { shipping: 20, shippingVat: 3, recordSplit: false, total: 999 });
    const untaxed = await order([[a.id, 100, 15]], { shipping: 20, shippingVat: 0, recordSplit: false });
    await Promise.all([ensure(proven.id), ensure(unproven.id), ensure(untaxed.id)]);

    const platform = async (id: string) => (await invoices(id)).find((doc) => doc.sellerId === null)!;
    expect(num((await platform(proven.id)).vatAmount)).toBe(3);
    expect((await platform(proven.id)).invoiceNo).not.toBeNull();
    expect((await platform(unproven.id)).invoiceNo).toBeNull();
    expect((await platform(untaxed.id)).invoiceNo).toBeNull();
  });

  it("credits a return against that seller only, once, and never more than invoiced", async () => {
    const [a, b] = [await seller(), await seller()];
    const row = await order([[a.id, 100, 15], [b.id, 100, 15]]);
    await ensure(row.id);

    const first = await returnRefund(row.id, a.id, 60, 9);
    await credit(first.id);
    await credit(first.id);
    const second = await returnRefund(row.id, a.id, 60, 9);
    await credit(second.id);

    const docs = await invoices(row.id);
    const mine = docs.find((doc) => doc.sellerId === a.id)!;
    expect(docs.find((doc) => doc.sellerId === b.id)!.creditNotes).toHaveLength(0);
    expect(mine.creditNotes.map((note) => [num(note.netAmount), num(note.vatAmount), num(note.totalAmount)]).sort())
      .toEqual([[40, 6, 46], [60, 9, 69]].sort());
    expect(mine.creditNotes.map((note) => note.creditNoteNo).sort()).toEqual(["CN-000001", "CN-000002"]);

    const note = await db.creditNote.findFirstOrThrow({
      where: { refundId: first.id },
      include: { taxInvoice: true },
    });
    const xml = renderCreditNoteXml(note);
    expect(xml).toContain(">381<");
    expect(xml).toContain(mine.invoiceNo!);
  });

  it("credits everything left on a cancelled order and drops drafts that cannot be issued", async () => {
    const [a, b] = [await seller(), await seller({ vatNumber: null })];
    const row = await order([[a.id, 100, 15], [b.id, 50, 7.5]], { shipping: 20, shippingVat: 3 });
    await ensure(row.id);
    await credit((await returnRefund(row.id, a.id, 40, 6)).id);

    const refund = await db.refund.create({
      data: { orderId: row.id, amount: num(row.total), netAmount: 0, vatAmount: 0, status: "COMPLETED" },
    });
    await credit(refund.id);
    await credit(refund.id);

    const docs = await invoices(row.id);
    expect(docs.map((doc) => doc.sellerId).sort()).toEqual([a.id, null].sort());
    for (const doc of docs) {
      expect(doc.creditNotes.reduce((sum, note) => sum + num(note.totalAmount), 0)).toBe(num(doc.totalAmount));
    }
    expect(await db.creditNote.count({ where: { refundId: refund.id } })).toBe(2);
  });

  it("lets an administrator backfill an old draft and refuses anyone else", async () => {
    const a = await seller();
    const row = await order([[a.id, 200, 30]], { discount: 20 });
    await db.taxInvoice.create({
      data: {
        orderId: row.id, sellerId: a.id, totalAmount: 230, vatAmount: 30, netAmount: 200, currency: "SAR",
        invoiceType: "SIMPLIFIED", buyerSnapshot: {}, sellerSnapshot: {},
      },
    });
    await expect(backfillTaxDocuments(buyerId, { orderIds: [row.id] })).rejects.toThrow(/admin/i);
    const result = await backfillTaxDocuments(adminId, { orderIds: [row.id] });

    expect(result).toMatchObject({ orders: 1, issued: 1, failed: 0 });
    const [doc] = await invoices(row.id);
    expect([num(doc!.totalAmount), num(doc!.netAmount)]).toEqual([210, 180]);
    expect(doc!.invoiceNo).toBe("INV-000001");
  });

  it("saves a seller's device settings without letting them pick a secret", async () => {
    const a = await seller();
    const other = await seller();
    const save = (actorId: string, deviceSerial: string) =>
      saveSellerZatcaConfiguration({ actorId, sellerId: a.id, deviceSerial, environment: "SANDBOX", enabled: true });

    await expect(save(other.ownerId, "EGS-1")).rejects.toThrow(/authority|permission/i);
    const saved = await save(a.ownerId, "EGS-1");
    expect(saved.credentialReference).toBe(`seller-${a.id}-sandbox`);

    await db.sellerZatcaConfiguration.update({ where: { sellerId: a.id }, data: { lastIcv: 4, previousInvoiceHash: "h" } });
    expect((await save(a.ownerId, "EGS-1")).lastIcv).toBe(4);
    expect(await save(a.ownerId, "EGS-2")).toMatchObject({ lastIcv: 0, previousInvoiceHash: null });
  });

  it("records the goods and delivery VAT split at checkout", async () => {
    const a = await seller({ country: "AE", vatNumber: "100000000000003" });
    const warehouse = await db.warehouse.create({
      data: { sellerId: a.id, nameEn: stamp, type: "SELLER", country: "AE", city: "Dubai" },
    });
    const location = await db.inventoryLocation.create({ data: { warehouseId: warehouse.id, code: `${stamp}-L` } });
    locationIds.push(location.id);
    const sku = `${stamp}-checkout`;
    const product = await db.product.create({
      data: {
        sellerId: a.id, categoryId, sku, slug: sku, nameEn: sku, nameAr: sku, status: "ACTIVE", isB2CEnabled: true,
        prices: { create: { type: "B2C", currency: "AED", price: 100, vatRate: 5 } },
      },
    });
    await db.inventoryStock.create({ data: { productId: product.id, locationId: location.id, qty: 5 } });

    const placed = await secureCreateOrder({
      userId: buyerId, type: "B2C", currency: "AED", items: [{ productId: product.id, quantity: 1 }],
      shippingAddress: { label: "Office", line1: "1 Test Street", city: "Dubai", country: "AE" },
    });
    const stored = await db.order.findUniqueOrThrow({ where: { id: placed.id } });
    expect(stored.goodsVatAmount).not.toBeNull();
    expect(stored.shippingVatAmount).not.toBeNull();
    expect(num(stored.goodsVatAmount) + num(stored.shippingVatAmount)).toBe(num(stored.vatAmount));
    expect(num(stored.goodsVatAmount)).toBeGreaterThan(0);
  });
});
