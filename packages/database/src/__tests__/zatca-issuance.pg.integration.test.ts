/**
 * Drafts, issuing, the hash chain and credit notes against a real database,
 * through the real payment and refund services. Issued documents can never be
 * deleted, so nothing here is cleaned up: run it against a throwaway database.
 * All names and numbers are invented; keys and certificates are made per run.
 */
import { execFileSync } from "node:child_process";
import { createCipheriv, createPrivateKey, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { encrypt } from "@avenick/utils/crypto";
import { db } from "../index";
import { applyCheckoutPaymentEvent, confirmBankTransferPayment, finalizeInternalOrderPayment } from "../services/payments";
import { setReturnStatus } from "../services/workflow";
import {
  autoIssueForOrder,
  correctInvoice,
  issueCreditNote,
  issueInvoice,
  reconcileCreditNotes,
  updateInvoiceDraft,
} from "../services/zatca-issuance";
import { PLATFORM_SUPPLIER_KEY, saveTaxProfile, verifyTaxProfile, type TaxProfileInput } from "../services/zatca-profile";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { FIRST_PREVIOUS_HASH } from "../zatca/model";
import { parseCertificate } from "../zatca/cert";
import { verifySignedXml } from "../zatca/sign";

const run = integrationSuite();
const base = `issue-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const VAT_NUMBER = "399999999900003";
let seq = 0;
const next = () => `${base}-${seq++}`;

let directory = "";
let certificate = "";
let pkcs8: Buffer;
let buyerId = "";
let companyBuyerCompanyId = "";
let adminId = "";
let categoryId = "";

/** The sealed form zatca/keys.ts opens, around a key this test also has a certificate for. */
function seal(supplierKey: string, environment: string): string {
  const dataKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dataKey, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(`zatca|${supplierKey}|${environment}`, "utf8"));
  const data = Buffer.concat([cipher.update(pkcs8), cipher.final()]);
  return JSON.stringify({
    key: encrypt(dataKey.toString("base64")),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  });
}

async function unit(supplierKey: string, options: { broken?: boolean } = {}) {
  const fields = {
    status: "ACTIVE" as const,
    serial: `1-Example|2-Test|3-${next()}`,
    commonName: "Example unit",
    vatNumber: VAT_NUMBER,
    sealedKey: options.broken ? "not a sealed key" : seal(supplierKey, "SANDBOX"),
    csr: "test",
    certificate,
    activatedAt: new Date(),
  };
  return db.zatcaUnit.upsert({
    where: { supplierKey_environment: { supplierKey, environment: "SANDBOX" } },
    // The counter is never reset: a re-run continues the platform's chain.
    update: fields,
    create: {
      ...fields,
      supplierKey,
      sellerId: supplierKey === PLATFORM_SUPPLIER_KEY ? null : supplierKey,
      environment: "SANDBOX",
    },
  });
}

const completeProfile: TaxProfileInput = {
  vatStatus: "REGISTERED",
  residency: "KSA",
  vatNumber: VAT_NUMBER,
  idScheme: "CRN",
  idNumber: "1010000000",
  legalNameEn: "Example Supplier Trading",
  legalNameAr: "شركة المورد التجريبية",
  streetEn: "Example Street",
  streetAr: "شارع المثال",
  buildingNumber: "1234",
  plotIdentification: "5678",
  districtEn: "Example District",
  districtAr: "حي المثال",
  cityEn: "Riyadh",
  cityAr: "الرياض",
  postalZone: "12213",
  countryCode: "SA",
  businessCategory: "Electrical supplies",
  branchName: "Main",
};

async function user(role: "CONSUMER" | "SELLER_OWNER" | "ADMIN") {
  const row = await db.user.create({
    data: { email: `${next()}@example.test`, firstName: "Example", lastName: role, role, status: "ACTIVE" },
  });
  return row.id;
}

/** A seller with one product. `profile: null` leaves it without a tax profile. */
async function seller(options: { profile?: Partial<TaxProfileInput> | null; verified?: boolean } = {}) {
  const tag = next();
  const ownerId = await user("SELLER_OWNER");
  const row = await db.sellerProfile.create({
    data: { userId: ownerId, businessNameEn: tag, crNumber: tag, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" },
  });
  const product = await db.product.create({
    data: { sellerId: row.id, categoryId, sku: tag, slug: tag, nameEn: "Cable", nameAr: "كابل", status: "ACTIVE" },
  });
  if (options.profile !== null) {
    await saveTaxProfile(row.id, { ...completeProfile, autoIssueSimplified: false, ...options.profile }, ownerId);
    if (options.verified) await verifyTaxProfile(row.id, adminId);
  }
  return { id: row.id, ownerId, productId: product.id };
}
type Seller = Awaited<ReturnType<typeof seller>>;

const unregistered = () => seller({ profile: { vatStatus: "NOT_REGISTERED", vatNumber: null }, verified: true });

type Line = { seller: Seller; net: number; quantity?: number };
type OrderOptions = {
  shipping?: number;
  company?: boolean;
  legacy?: boolean;
  total?: number;
  lineTotals?: number[];
  method?: "MADA" | "BANK_TRANSFER" | "MOCK";
};

/** A saved order with the VAT split checkout saves, priced at 15%. Amounts in whole riyals. */
async function order(lines: Line[], options: OrderOptions = {}) {
  const shipping = options.shipping ?? 0;
  const goodsNet = lines.reduce((sum, line) => sum + line.net, 0);
  const goodsVat = (goodsNet * 15) / 100;
  const shippingVat = (shipping * 15) / 100;
  return db.order.create({
    data: {
      orderNumber: next(),
      userId: buyerId,
      companyId: options.company ? companyBuyerCompanyId : null,
      type: options.company ? "B2B" : "B2C",
      status: "PENDING_PAYMENT",
      currency: "SAR",
      subtotal: goodsNet,
      vatAmount: goodsVat + shippingVat,
      goodsVatAmount: options.legacy ? null : goodsVat,
      shippingVatAmount: options.legacy ? null : shippingVat,
      shippingAmount: shipping,
      total: options.total ?? goodsNet + goodsVat + shipping + shippingVat,
      paymentMethod: options.method ?? "MOCK",
      shippingAddress: { line1: "Example Street", city: "Riyadh", country: "SA" },
      items: {
        create: lines.map((line, index) => {
          const quantity = line.quantity ?? 1;
          const vat = (line.net * 15) / 100;
          return {
            productId: line.seller.productId,
            sellerId: line.seller.id,
            sku: `sku-${index}`,
            nameEn: "Cable",
            nameAr: "كابل",
            quantity,
            unitPrice: line.net / quantity,
            vatRate: 15,
            vatAmount: vat,
            total: options.lineTotals?.[index] ?? line.net + vat,
          };
        }),
      },
    },
    include: { items: true },
  });
}

const pay = (orderId: string) => finalizeInternalOrderPayment({ orderId, method: "MOCK", pilotMockAllowed: true, actorId: buyerId });
const invoicesOf = (orderId: string) => db.taxInvoice.findMany({ where: { orderId }, orderBy: { supplierKey: "asc" } });
const invoiceOf = (orderId: string, supplierKey: string) =>
  db.taxInvoice.findUniqueOrThrow({ where: { orderId_supplierKey: { orderId, supplierKey } } });
const documentsOf = (orderId: string) =>
  db.zatcaDocument.findMany({ where: { taxInvoice: { orderId } }, orderBy: { icv: "asc" } });

/** A paid order for one registered seller, with its draft, and a unit to issue it. */
async function draft(options: OrderOptions & { quantity?: number; net?: number } = {}) {
  const who = await seller();
  await unit(who.id);
  const placed = await order([{ seller: who, net: options.net ?? 100, quantity: options.quantity }], options);
  await pay(placed.id);
  const invoice = await invoiceOf(placed.id, who.id);
  return { seller: who, order: placed, invoice };
}

async function refund(orderId: string, who: Seller, itemId: string) {
  const request = await db.returnRequest.create({
    data: {
      returnNumber: next(),
      orderId,
      sellerId: who.id,
      reason: "Damaged",
      status: "RECEIVED",
      refundAmount: 115,
      items: { create: [{ orderItemId: itemId, quantity: 1, netAmount: 100, vatAmount: 15, grossAmount: 115 }] },
    },
  });
  await setReturnStatus({ returnId: request.id, status: "REFUNDED", actorId: adminId, refundReference: next() });
  return db.refund.findUniqueOrThrow({ where: { returnRequestId: request.id } });
}

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  process.env.PII_ENCRYPTION_KEYS = JSON.stringify({ test: randomBytes(32).toString("base64") });
  process.env.PII_ENCRYPTION_ACTIVE_KEY_ID = "test";

  directory = mkdtempSync(join(tmpdir(), "zatca-issue-"));
  const keyPath = join(directory, "unit.key");
  const certificatePath = join(directory, "unit.cer");
  execFileSync("openssl", ["ecparam", "-name", "secp256k1", "-genkey", "-noout", "-out", keyPath], { stdio: "pipe" });
  execFileSync(
    "openssl",
    [
      ...["req", "-new", "-x509", "-sha256", "-key", keyPath, "-days", "2", "-set_serial", "0x7A3F9C0011223344"],
      ...["-subj", "/DC=local/DC=example/CN=Test Issuing CA", "-outform", "DER", "-out", certificatePath],
    ],
    { stdio: "pipe" },
  );
  pkcs8 = createPrivateKey(readFileSync(keyPath, "utf8")).export({ type: "pkcs8", format: "der" });
  certificate = readFileSync(certificatePath).toString("base64");
  // openssl dates the certificate from this second.
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, parseCertificate(certificate).notBefore.getTime() - Date.now())));

  adminId = await user("ADMIN");
  buyerId = await user("CONSUMER");
  const company = await db.company.create({
    data: { nameEn: "Example Buyer", nameAr: "شركة المشتري", industry: "OTHER", size: "SMALL", country: "SA", city: "Jeddah" },
  });
  companyBuyerCompanyId = company.id;
  categoryId = (await db.category.create({ data: { nameEn: base, nameAr: base, slug: base } })).id;
  await saveTaxProfile(PLATFORM_SUPPLIER_KEY, completeProfile, adminId);
});

beforeEach(() => {
  delete process.env.ZATCA_ALLOW_TEST_ISSUING;
});

afterAll(async () => {
  delete process.env.ZATCA_ALLOW_TEST_ISSUING;
  if (directory) rmSync(directory, { recursive: true, force: true });
  await db.$disconnect();
});

const allowTestUnits = () => {
  process.env.ZATCA_ALLOW_TEST_ISSUING = "1";
};

run("tax profiles", () => {
  it("clears an admin verification when the VAT status, residency or VAT number changes", async () => {
    const who = await unregistered();
    const read = () => db.zatcaTaxProfile.findUniqueOrThrow({ where: { supplierKey: who.id } });
    expect(await read()).toMatchObject({ verifiedById: adminId, sellerId: who.id });
    expect((await read()).verifiedAt).not.toBeNull();

    const kept = { ...completeProfile, vatStatus: "NOT_REGISTERED" as const, vatNumber: null, footerNote: "Thank you" };
    await saveTaxProfile(who.id, kept, who.ownerId);
    expect((await read()).verifiedAt).not.toBeNull();

    await saveTaxProfile(who.id, { ...kept, residency: "NON_RESIDENT" }, who.ownerId);
    expect(await read()).toMatchObject({ verifiedAt: null, verifiedById: null });
  });

  it("lets only an admin verify, and only a complete profile", async () => {
    const who = await seller({ profile: { vatStatus: "NOT_REGISTERED", vatNumber: null } });
    await expect(verifyTaxProfile(who.id, who.ownerId)).rejects.toThrow();
    await saveTaxProfile(who.id, { ...completeProfile, legalNameAr: "" }, who.ownerId);
    await expect(verifyTaxProfile(who.id, adminId)).rejects.toMatchObject({ code: "INVALID" });
    await expect(verifyTaxProfile("no-such-supplier", adminId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

run("drafts inside the payment transaction", () => {
  it.each([1, 2])("gives %i verified unregistered seller(s) and the delivery fee one platform draft", async (count) => {
    const sellers = [];
    for (let index = 0; index < count; index++) sellers.push(await unregistered());
    const placed = await order(sellers.map((who) => ({ seller: who, net: 100 })), { shipping: 20 });
    await pay(placed.id);

    expect((await db.order.findUniqueOrThrow({ where: { id: placed.id } })).paymentStatus).toBe("PAID");
    const invoices = await invoicesOf(placed.id);
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ supplierKey: PLATFORM_SUPPLIER_KEY, sellerId: null, issuedAt: null });
    // Nothing holds the draft itself; test issuing is off, so there is no unit to sign it.
    expect(invoices[0]!.holdReason).toContain("signing unit");
    expect(invoices[0]!.totalAmount.toFixed(2)).toBe((count * 115 + 23).toFixed(2));
  });

  it("keeps the payment when drafting fails", async () => {
    const who = await seller();
    // Two lines near the column's limit: their sum does not fit the invoice.
    const placed = await order([{ seller: who, net: 100 }, { seller: who, net: 100 }], {
      total: 100,
      lineTotals: [9_000_000_000, 9_000_000_000],
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await pay(placed.id);
    quiet.mockRestore();

    expect((await db.order.findUniqueOrThrow({ where: { id: placed.id } })).paymentStatus).toBe("PAID");
    expect(await db.payment.count({ where: { orderId: placed.id, status: "PAID" } })).toBe(1);
    expect(await db.commission.count({ where: { orderId: placed.id } })).toBeGreaterThan(0);
    expect(await invoicesOf(placed.id)).toEqual([]);
  });
});

run("issuing", () => {
  it("auto-issues a simplified invoice after payment and mirrors it", async () => {
    allowTestUnits();
    const who = await seller({ profile: { autoIssueSimplified: true } });
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);

    const invoice = await invoiceOf(placed.id, who.id);
    const [document, ...others] = await documentsOf(placed.id);
    expect(others).toEqual([]);
    expect(document).toMatchObject({
      typeCode: "388",
      profile: "SIMPLIFIED",
      number: "SBX-INV-000001",
      documentKey: "INVOICE:1",
      icv: 1,
      previousHash: FIRST_PREVIOUS_HASH,
      supplierKey: who.id,
      status: "PENDING",
      isTest: true,
      issuedById: null,
      uuid: invoice.invoiceUuid,
    });
    expect(document!.totalAmount.toFixed(2)).toBe("115.00");
    expect(verifySignedXml(document!.signedXml)).toEqual({ ok: true, hash: document!.hash });
    expect(invoice).toMatchObject({
      invoiceNo: "SBX-INV-000001",
      submissionStatus: "READY",
      icv: 1,
      invoiceHash: document!.hash,
      previousInvoiceHash: FIRST_PREVIOUS_HASH,
      signedXml: document!.signedXml,
      qrCode: document!.qrCode,
      holdReason: null,
    });
    expect(invoice.issuedAt).not.toBeNull();
    // A replayed payment must not issue again.
    await pay(placed.id);
    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    expect(await documentsOf(placed.id)).toHaveLength(1);
  });

  it.each([
    [
      "the payment webhook",
      "MADA" as const,
      "48",
      async (orderId: string) => {
        const attempt = await db.payment.create({
          data: { orderId, method: "MADA", status: "UNPAID", amount: 115, currency: "SAR" },
        });
        await applyCheckoutPaymentEvent({
          eventId: next(),
          type: "payment_approved",
          paymentId: next(),
          orderId,
          paymentAttemptId: attempt.id,
          amount: 11500,
          currency: "SAR",
        });
      },
    ],
    [
      "a confirmed bank transfer",
      "BANK_TRANSFER" as const,
      "30",
      async (orderId: string) => {
        const { payment } = await finalizeInternalOrderPayment({ orderId, method: "BANK_TRANSFER" });
        await confirmBankTransferPayment({
          paymentId: payment.id,
          actorId: adminId,
          bankReference: `REF${Date.now()}`,
          amount: "115.00",
          valueDate: new Date(),
        });
      },
    ],
  ])("auto-issues after %s", async (_label, method, meansCode, settle) => {
    allowTestUnits();
    const who = await seller({ profile: { autoIssueSimplified: true } });
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }], { method });
    await settle(placed.id);

    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => document.typeCode)).toEqual(["388"]);
    expect(documents[0]!.signedXml).toContain(`<cbc:PaymentMeansCode>${meansCode}</cbc:PaymentMeansCode>`);
  });

  it("does not use a test unit unless test issuing is allowed", async () => {
    const { seller: who, invoice } = await draft();
    await expect(issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId })).rejects.toMatchObject({
      code: "NOT_READY",
    });
  });

  it("leaves payment paid and records why when signing fails", async () => {
    allowTestUnits();
    const who = await seller({ profile: { autoIssueSimplified: true } });
    await unit(who.id, { broken: true });
    const placed = await order([{ seller: who, net: 100 }]);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await pay(placed.id);
    quiet.mockRestore();

    expect((await db.order.findUniqueOrThrow({ where: { id: placed.id } })).paymentStatus).toBe("PAID");
    const invoice = await invoiceOf(placed.id, who.id);
    expect(invoice.holdReason).toContain("could not be signed");
    expect(invoice.issuedAt).toBeNull();
    expect(await documentsOf(placed.id)).toEqual([]);
    expect(await db.zatcaUnit.findFirstOrThrow({ where: { supplierKey: who.id } })).toMatchObject({ lastIcv: 0, lastHash: null });
  });

  it("gives one document for two concurrent requests", async () => {
    allowTestUnits();
    const { seller: who, order: placed, invoice } = await draft();
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId };
    const results = await Promise.allSettled([issueInvoice(request), issueInvoice(request)]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "CONFLICT" });
    expect(await documentsOf(placed.id)).toHaveLength(1);
  });

  it("chains five invoices issued at once", async () => {
    allowTestUnits();
    const who = await seller();
    await unit(who.id);
    const invoices = [];
    for (let index = 0; index < 5; index++) {
      const placed = await order([{ seller: who, net: 100 }]);
      await pay(placed.id);
      invoices.push(await invoiceOf(placed.id, who.id));
    }
    await Promise.all(invoices.map((invoice) => issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId })));

    const documents = await db.zatcaDocument.findMany({ where: { supplierKey: who.id }, orderBy: { icv: "asc" } });
    expect(documents.map((document) => document.icv)).toEqual([1, 2, 3, 4, 5]);
    expect(documents.map((document) => document.number)).toEqual([1, 2, 3, 4, 5].map((icv) => `SBX-INV-00000${icv}`));
    expect(documents.map((document) => document.previousHash)).toEqual([FIRST_PREVIOUS_HASH, ...documents.slice(0, 4).map((d) => d.hash)]);
    expect(await db.zatcaUnit.findFirstOrThrow({ where: { supplierKey: who.id } })).toMatchObject({ lastIcv: 5, lastHash: documents[4]!.hash });
  });

  it("does not let another supplier issue or edit an invoice", async () => {
    allowTestUnits();
    const { order: placed, invoice } = await draft();
    const other = await seller();
    await unit(other.id);
    const request = { taxInvoiceId: invoice.id, supplierKey: other.id, actorId: other.ownerId };
    await expect(issueInvoice(request)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateInvoiceDraft({ ...request, patch: { notes: "x" } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(issueCreditNote({ ...request, sourceId: "s", reason: "r" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await documentsOf(placed.id)).toEqual([]);
  });

  it("edits a draft, issues a company invoice as standard, then refuses edits", async () => {
    allowTestUnits();
    const { seller: who, order: placed, invoice } = await draft({ company: true });
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId };
    expect(invoice.invoiceType).toBe("STANDARD");
    // A company order is not issued on its own, and not without the buyer's address.
    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    await expect(issueInvoice(request)).rejects.toMatchObject({
      code: "NOT_READY",
      issues: expect.arrayContaining([expect.objectContaining({ field: "buyer.address" })]),
    });

    await updateInvoiceDraft({
      ...request,
      patch: {
        supplyDate: new Date("2026-12-01"),
        purchaseOrderRef: "PO-77",
        notes: "Delivered to the loading bay",
        buyerDetails: {
          name: "شركة المشتري",
          vatNumber: "399999999800003",
          address: {
            street: "شارع الأمير",
            buildingNumber: "3456",
            plotIdentification: "7890",
            district: "الروضة",
            city: "جدة",
            postalZone: "23435",
            region: "مكة",
            countryCode: "SA",
          },
        },
      },
    });
    await issueInvoice(request);

    const [document] = await documentsOf(placed.id);
    expect(document).toMatchObject({ profile: "STANDARD", issuedById: who.ownerId });
    expect(document!.signedXml).toContain('name="0100000"');
    expect(document!.signedXml).toContain("PO-77");
    await expect(updateInvoiceDraft({ ...request, patch: { notes: "changed" } })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(issueInvoice(request)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("holds an order placed before the VAT split was saved", async () => {
    allowTestUnits();
    const { seller: who, invoice } = await draft({ legacy: true });
    expect(invoice.holdReason).toContain("VAT split");
    await expect(issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId })).rejects.toMatchObject({
      code: "NOT_READY",
    });
  });

  it("issues the platform's own draft with the delivery line", async () => {
    allowTestUnits();
    await unit(PLATFORM_SUPPLIER_KEY);
    const who = await unregistered();
    const placed = await order([{ seller: who, net: 100 }], { shipping: 20 });
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY);
    // Payment may already have issued it: the platform profile auto-issues.
    if (!invoice.issuedAt) await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId });

    const [document] = await documentsOf(placed.id);
    expect(document).toMatchObject({ supplierKey: PLATFORM_SUPPLIER_KEY, typeCode: "388" });
    expect(document!.totalAmount.toFixed(2)).toBe("138.00");
    expect(document!.signedXml).toContain("Delivery / التوصيل");
  });
});

run("credit notes", () => {
  async function issued(options: { quantity?: number; net?: number } = {}) {
    allowTestUnits();
    const made = await draft(options);
    await issueInvoice({ taxInvoiceId: made.invoice.id, supplierKey: made.seller.id, actorId: made.seller.ownerId });
    return made;
  }

  it("credits a refunded return once, for the amount refunded", async () => {
    const { seller: who, order: placed } = await issued({ quantity: 2, net: 200 });
    const refunded = await refund(placed.id, who, placed.items[0]!.id);

    const [original, note, ...others] = await documentsOf(placed.id);
    expect(others).toEqual([]);
    expect(note).toMatchObject({
      typeCode: "381",
      number: "SBX-CRN-000002",
      documentKey: `CREDIT:${refunded.id}:1`,
      originalDocumentId: original!.id,
      previousHash: original!.hash,
      icv: 2,
    });
    expect([note!.netAmount.toFixed(2), note!.vatAmount.toFixed(2), note!.totalAmount.toFixed(2)]).toEqual(["100.00", "15.00", "115.00"]);
    expect(note!.signedXml).toContain(original!.number);
    // The invoice keeps its own signed record.
    expect(await db.taxInvoice.findUniqueOrThrow({ where: { id: original!.taxInvoiceId } })).toMatchObject({
      invoiceNo: original!.number,
      invoiceHash: original!.hash,
    });

    expect(await reconcileCreditNotes(placed.id)).toEqual([note!.id]);
    expect(await reconcileCreditNotes(placed.id)).toEqual([note!.id]);
    expect(await documentsOf(placed.id)).toHaveLength(2);
  });

  it("credits a refund made before the invoice was issued, once it is issued", async () => {
    allowTestUnits();
    const { seller: who, order: placed, invoice } = await draft({ quantity: 2, net: 200 });
    await refund(placed.id, who, placed.items[0]!.id);
    expect(await documentsOf(placed.id)).toEqual([]);

    await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
    expect((await documentsOf(placed.id)).map((document) => document.typeCode)).toEqual(["388", "381"]);
  });

  it("credits an unregistered seller's return on the platform invoice, not the delivery fee", async () => {
    allowTestUnits();
    await unit(PLATFORM_SUPPLIER_KEY);
    const who = await unregistered();
    const placed = await order([{ seller: who, net: 100 }], { shipping: 20 });
    await pay(placed.id);
    await refund(placed.id, who, placed.items[0]!.id);

    const [original, note, ...others] = await documentsOf(placed.id);
    expect(others).toEqual([]);
    expect(note).toMatchObject({ typeCode: "381", supplierKey: PLATFORM_SUPPLIER_KEY, originalDocumentId: original!.id });
    expect(original!.totalAmount.toFixed(2)).toBe("138.00");
    expect(note!.totalAmount.toFixed(2)).toBe("115.00");
  });

  it("is idempotent per source and never credits more than the invoice", async () => {
    const { seller: who, order: placed, invoice } = await issued();
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, reason: "Price correction", actorId: who.ownerId };
    const first = await issueCreditNote({ ...request, sourceId: "claim-1", amount: "57.50" });
    expect(await issueCreditNote({ ...request, sourceId: "claim-1", amount: "57.50" })).toEqual(first);
    await expect(issueCreditNote({ ...request, sourceId: "claim-2", amount: "57.51" })).rejects.toMatchObject({ code: "INVALID" });
    await issueCreditNote({ ...request, sourceId: "claim-3" });
    await expect(issueCreditNote({ ...request, sourceId: "claim-4" })).rejects.toMatchObject({ code: "CONFLICT" });

    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => document.totalAmount.toFixed(2))).toEqual(["115.00", "57.50", "57.50"]);
  });

  it("credits a cancelled order in full, once", async () => {
    const { order: placed } = await issued();
    await db.order.update({ where: { id: placed.id }, data: { status: "CANCELLED" } });
    const first = await reconcileCreditNotes(placed.id);
    expect(await reconcileCreditNotes(placed.id)).toEqual(first);
    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => document.typeCode)).toEqual(["388", "381"]);
    expect(documents[1]!.totalAmount.toFixed(2)).toBe("115.00");
  });

  it("corrects an invoice with a full credit note and a new editable draft", async () => {
    const { seller: who, order: placed, invoice } = await issued();
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId };
    await correctInvoice({ ...request, reason: "Wrong buyer details" });

    const reopened = await db.taxInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(reopened).toMatchObject({ invoiceNo: null, issuedAt: null, signedXml: null, submissionStatus: "DRAFT" });
    // A replayed payment leaves the corrected draft for the seller.
    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    await updateInvoiceDraft({ ...request, patch: { notes: "Corrected" } });
    await issueInvoice(request);

    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => [document.typeCode, document.documentKey.split(":")[0]])).toEqual([
      ["388", "INVOICE"],
      ["381", "CREDIT"],
      ["388", "INVOICE"],
    ]);
    expect(documents[2]).toMatchObject({ documentKey: "INVOICE:2", icv: 3, previousHash: documents[1]!.hash });
    expect(documents[2]!.uuid).not.toBe(documents[0]!.uuid);
  });
});
