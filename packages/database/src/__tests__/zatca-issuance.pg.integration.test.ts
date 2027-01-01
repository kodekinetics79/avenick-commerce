/**
 * Drafts, issuing, the hash chain and credit notes against a real database,
 * through the real payment and refund services. Issued documents can never be
 * deleted, so nothing here is cleaned up: run it against a throwaway database.
 * All names and numbers are invented; keys and certificates are made per run.
 */
import { execFileSync } from "node:child_process";
import { randomInt, createCipheriv, createPrivateKey, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { encrypt } from "@avenick/utils/crypto";
import { sealCredential } from "../zatca/keys";
import { db } from "../index";
import { applyCheckoutPaymentEvent, confirmBankTransferPayment, finalizeInternalOrderPayment } from "../services/payments";
import { setReturnStatus } from "../services/workflow";
import {
  autoIssueForOrder,
  correctInvoice,
  getBuyerInvoiceXml,
  getInvoiceDetail,
  getInvoiceView,
  issueCreditNote,
  issueInvoice,
  listBuyerDocuments,
  reconcileCreditNotes,
  reconcileSellerCreditNotes,
  updateInvoiceDraft,
  type ZatcaParty,
} from "../services/zatca-issuance";
import { ensureSellerInvoiceDrafts, redraftOrder } from "../services/zatca-invoices";
import { ordersOwedNotes, submitDocument, submitDueDocuments } from "../services/zatca-submission";
import { PLATFORM_SUPPLIER_KEY, saveTaxProfile, verifyTaxProfile, type TaxProfileInput } from "../services/zatca-profile";
import {
  countUnsentSimplified,
  listOrdersAwaitingInvoice,
  listPlatformInvoices,
  listSellerTaxProfiles,
  listZatcaDocuments,
} from "../services/zatca-admin";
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

async function unit(supplierKey: string, options: { broken?: boolean; environment?: "SANDBOX" | "PRODUCTION" } = {}) {
  const environment = options.environment ?? "SANDBOX";
  const fields = {
    status: "ACTIVE" as const,
    serial: `1-Example|2-Test|3-${next()}`,
    commonName: "Example unit",
    vatNumber: VAT_NUMBER,
    sealedKey: options.broken ? "not a sealed key" : seal(supplierKey, environment),
    csr: "test",
    certificate,
    activatedAt: new Date(),
  };
  return db.zatcaUnit.upsert({
    where: { supplierKey_environment: { supplierKey, environment } },
    // The counter is never reset: a re-run continues the platform's chain.
    update: fields,
    create: {
      ...fields,
      supplierKey,
      sellerId: supplierKey === PLATFORM_SUPPLIER_KEY ? null : supplierKey,
      environment,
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
    await saveTaxProfile(
      row.id,
      { ...completeProfile, autoIssueSimplified: false, thirdPartyAccepted: true, ...options.profile },
      ownerId,
    );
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
    expect(document!.signedXml).toContain('name="0210000"');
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
    expect(document!.signedXml).toContain('name="0110000"');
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
  async function issued(options: { quantity?: number; net?: number; auto?: boolean } = {}) {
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
    const { order: placed, seller: who } = await issued();
    await db.order.update({ where: { id: placed.id }, data: { status: "CANCELLED" } });
    const first = await reconcileCreditNotes(placed.id);
    expect(await reconcileCreditNotes(placed.id)).toEqual(first);
    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => document.typeCode)).toEqual(["388", "381"]);
    expect(documents[1]!.totalAmount.toFixed(2)).toBe("115.00");
    await expect(
      correctInvoice({
        taxInvoiceId: documents[0]!.taxInvoiceId,
        supplierKey: documents[0]!.supplierKey,
        actorId: who.ownerId,
        reason: "r",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("cancelled") });
  });

  it("corrects an invoice with a full credit note and a new editable draft", async () => {
    const { seller: who, order: placed, invoice } = await issued();
    await saveTaxProfile(who.id, { ...completeProfile, autoIssueSimplified: true }, who.ownerId);
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId };
    await correctInvoice({ ...request, reason: "Wrong buyer details" });

    const reopened = await db.taxInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(reopened).toMatchObject({ invoiceNo: null, issuedAt: null, signedXml: null, submissionStatus: "DRAFT" });
    // A replayed payment leaves the corrected draft for the seller.
    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    await updateInvoiceDraft({ ...request, patch: { notes: "Corrected" } });
    // The new invoice waits until the authority has taken the credit note.
    await expect(issueInvoice(request)).rejects.toThrow(/credit note/);
    await db.zatcaDocument.updateMany({
      where: { documentKey: { startsWith: "CREDIT:correction-" }, taxInvoiceId: invoice.id },
      data: { status: "REPORTED" },
    });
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

/** A registered seller's paid simplified order, ready for a person to issue with test units allowed. */
async function issuable(options: OrderOptions & { net?: number } = {}) {
  allowTestUnits();
  const made = await draft(options);
  const request = { taxInvoiceId: made.invoice.id, supplierKey: made.seller.id, actorId: made.seller.ownerId };
  return { ...made, request };
}

const profileOf = (supplierKey: string) => db.zatcaTaxProfile.findUniqueOrThrow({ where: { supplierKey } });
const setProfile = (supplierKey: string, data: Record<string, unknown>) =>
  db.zatcaTaxProfile.update({ where: { supplierKey }, data });
const issuedDocument = (orderId: string) => documentsOf(orderId).then((documents) => documents.at(-1)!);
type IssueRequest = Parameters<typeof issueInvoice>[0];
const stored = (made: { documentId: string }) => db.zatcaDocument.findUniqueOrThrow({ where: { id: made.documentId } });
const issueStored = async (request: IssueRequest) => stored(await issueInvoice(request));
const quietly = async <T>(work: () => Promise<T>): Promise<T> => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    return await work();
  } finally {
    quiet.mockRestore();
  }
};

run("redrafting", () => {
  it("moves a held draft to the platform once the seller is verified unregistered", async () => {
    const who = await seller({ profile: null });
    const placed = await order([{ seller: who, net: 100 }], { shipping: 20 });
    await pay(placed.id);
    expect((await invoicesOf(placed.id)).map((row) => row.supplierKey).sort()).toEqual([PLATFORM_SUPPLIER_KEY, who.id].sort());
    await updateInvoiceDraft({
      taxInvoiceId: (await invoiceOf(placed.id, who.id)).id,
      supplierKey: who.id,
      actorId: who.ownerId,
      patch: { purchaseOrderRef: "PO-9", notes: "Leave at the gate", paymentTerms: "Paid online" },
    });

    const answers = { ...completeProfile, vatStatus: "NOT_REGISTERED" as const, vatNumber: null };
    await saveTaxProfile(who.id, answers, who.ownerId);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toContain("awaiting admin verification");
    await verifyTaxProfile(who.id, adminId);

    const [moved, ...others] = await invoicesOf(placed.id);
    expect(others).toEqual([]);
    expect(moved).toMatchObject({
      supplierKey: PLATFORM_SUPPLIER_KEY,
      sellerId: null,
      holdReason: null,
      purchaseOrderRef: "PO-9",
      notes: "Leave at the gate",
      paymentTerms: "Paid online",
    });
    expect(moved!.totalAmount.toFixed(2)).toBe("138.00");

    allowTestUnits();
    await unit(PLATFORM_SUPPLIER_KEY);
    await issueInvoice({ taxInvoiceId: moved!.id, supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId });
    expect((await issuedDocument(placed.id)).totalAmount.toFixed(2)).toBe("138.00");
  });

  it("keeps what two sellers wrote when both their drafts move to the platform", async () => {
    const sellers = [await seller({ profile: null }), await seller({ profile: null })];
    const placed = await order(sellers.map((who) => ({ seller: who, net: 100 })), { shipping: 20 });
    await pay(placed.id);
    for (const [index, who] of sellers.entries()) {
      await updateInvoiceDraft({
        taxInvoiceId: (await invoiceOf(placed.id, who.id)).id,
        supplierKey: who.id,
        actorId: who.ownerId,
        patch: { notes: `Note ${index}`, paymentTerms: "Paid online" },
      });
    }
    // Both answer before either is verified, so one redraft moves both.
    for (const who of sellers) {
      await saveTaxProfile(who.id, { ...completeProfile, vatStatus: "NOT_REGISTERED", vatNumber: null }, who.ownerId);
      await setProfile(who.id, { verifiedAt: new Date(), verifiedById: adminId });
    }
    await redraftOrder(placed.id);

    const [moved, ...others] = await invoicesOf(placed.id);
    expect(others).toEqual([]);
    expect(moved!.notes!.split("\n").sort()).toEqual(["Note 0", "Note 1"]);
    expect(moved!.paymentTerms).toBe("Paid online");
  });

  it("refreshes a held draft when a profile save changes what holds it", async () => {
    const who = await seller({ profile: null });
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toContain("no tax profile");
    await saveTaxProfile(who.id, completeProfile, who.ownerId);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toBeNull();
  });

  it("leaves lines on the platform draft when the seller registers after the sale", async () => {
    const who = await unregistered();
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);
    await saveTaxProfile(who.id, completeProfile, who.ownerId);
    await redraftOrder(placed.id);
    expect((await invoicesOf(placed.id)).map((row) => row.supplierKey)).toEqual([PLATFORM_SUPPLIER_KEY]);
  });

  /** A draft as the previous release wrote it: a seller, no supplier key, no delivery row. */
  async function legacyDraft(options: { auto?: boolean } = {}) {
    const who = await seller({ profile: { autoIssueSimplified: options.auto ?? false } });
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }], { shipping: 20 });
    await pay(placed.id);
    await db.taxInvoice.deleteMany({ where: { orderId: placed.id } });
    const row = await db.taxInvoice.create({
      data: {
        orderId: placed.id,
        sellerId: who.id,
        totalAmount: 115,
        vatAmount: 15,
        netAmount: 100,
        currency: "SAR",
        invoiceType: "SIMPLIFIED",
        buyerSnapshot: {},
        sellerSnapshot: { lines: [{ sku: "sku-0", nameAr: "كابل", quantity: 1, total: "115.00" }] },
      },
    });
    return { seller: who, order: placed, row };
  }

  it("never issues a draft without a supplier key, and drafts its order again", async () => {
    const { seller: who, order: placed, row } = await legacyDraft();
    allowTestUnits();
    const request = { taxInvoiceId: row.id, supplierKey: who.id, actorId: who.ownerId };
    // It is the seller's, not the platform's.
    await expect(issueInvoice({ ...request, supplierKey: PLATFORM_SUPPLIER_KEY })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(issueInvoice(request)).rejects.toMatchObject({
      code: "NOT_READY",
      message: expect.stringContaining("drafted again"),
    });
    expect(await documentsOf(placed.id)).toEqual([]);
    expect(await invoiceOf(placed.id, who.id)).toMatchObject({ id: row.id, holdReason: null });
    expect((await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY)).totalAmount.toFixed(2)).toBe("23.00");

    await issueInvoice(request);
    expect((await issuedDocument(placed.id)).totalAmount.toFixed(2)).toBe("115.00");
  });

  it("drafts a legacy order again before auto-issuing, so the delivery fee has its own invoice", async () => {
    const { seller: who, order: placed } = await legacyDraft({ auto: true });
    allowTestUnits();
    await unit(PLATFORM_SUPPLIER_KEY);
    // The units predate the payment, so these drafts may issue on their own.
    await db.payment.updateMany({ where: { orderId: placed.id }, data: { paidAt: new Date() } });
    await autoIssueForOrder(placed.id);

    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => [document.supplierKey, document.totalAmount.toFixed(2)]).sort()).toEqual(
      [
        [PLATFORM_SUPPLIER_KEY, "23.00"],
        [who.id, "115.00"],
      ].sort(),
    );
  });
});

run("holds by supplier", () => {
  it("holds only the supplier whose product has no Arabic name", async () => {
    allowTestUnits();
    const bad = await seller();
    const good = await seller();
    await unit(good.id);
    await unit(bad.id);
    const placed = await order([{ seller: bad, net: 100 }, { seller: good, net: 100 }], { shipping: 20 });
    await db.orderItem.updateMany({ where: { orderId: placed.id, sellerId: bad.id }, data: { nameAr: "Cable" } });
    await db.product.update({ where: { id: bad.productId }, data: { nameAr: "Cable" } });
    await pay(placed.id);

    expect((await invoiceOf(placed.id, bad.id)).holdReason).toContain("Arabic name");
    expect((await invoiceOf(placed.id, good.id)).holdReason).toBeNull();
    // The delivery draft is the platform's and has no goods on it.
    expect((await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY)).holdReason ?? "").not.toContain("Arabic");
    const request = async (who: Seller) => ({
      taxInvoiceId: (await invoiceOf(placed.id, who.id)).id,
      supplierKey: who.id,
      actorId: who.ownerId,
    });
    await expect(issueInvoice(await request(bad))).rejects.toMatchObject({
      code: "NOT_READY",
      message: expect.stringContaining("Arabic name"),
    });
    await expect(issueInvoice(await request(good))).resolves.toBeDefined();
  });
});

run("issuing without a person", () => {
  it("holds a seller's invoice until platform invoicing is accepted, but lets the seller issue it", async () => {
    allowTestUnits();
    const who = await seller({ profile: { autoIssueSimplified: true, thirdPartyAccepted: false } });
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    expect(await documentsOf(placed.id)).toEqual([]);
    expect(invoice.holdReason).toContain("Accept platform invoicing");

    await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
    expect((await issuedDocument(placed.id)).signedXml).toContain('name="0200000"');

    // Nor is a credit note signed in the seller's name without a person.
    await refund(placed.id, who, placed.items[0]!.id);
    expect(await documentsOf(placed.id)).toHaveLength(1);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toMatch(/credit note.*Accept platform invoicing/);

    await saveTaxProfile(who.id, { ...completeProfile, thirdPartyAccepted: true }, who.ownerId);
    expect((await documentsOf(placed.id)).map((document) => document.typeCode)).toEqual(["388", "381"]);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toBeNull();
  });

  it("leaves an order paid before the unit was activated for a person", async () => {
    allowTestUnits();
    const who = await seller({ profile: { autoIssueSimplified: true } });
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await unit(who.id);

    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    await pay(placed.id);
    expect(await documentsOf(placed.id)).toEqual([]);
    const invoice = await invoiceOf(placed.id, who.id);
    expect(invoice.holdReason).toContain("before the signing unit was activated");
    await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
    expect(await documentsOf(placed.id)).toHaveLength(1);
  });

  it("does not auto-issue a standard invoice even when it is complete", async () => {
    allowTestUnits();
    const who = await seller({ profile: { autoIssueSimplified: true } });
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }], { company: true });
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    await updateInvoiceDraft({
      taxInvoiceId: invoice.id,
      supplierKey: who.id,
      actorId: who.ownerId,
      patch: {
        supplyDate: new Date("2026-12-01"),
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
            region: "مكة المكرمة",
            countryCode: "SA",
          },
        },
      },
    });
    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    expect(await documentsOf(placed.id)).toEqual([]);
    // It was complete: only a person's action was missing.
    await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
    expect((await documentsOf(placed.id))[0]!.profile).toBe("STANDARD");
  });

  it("saves a fixed sentence, not a system error, as the reason", async () => {
    allowTestUnits();
    const who = await seller();
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    // A damaged snapshot makes issuing throw a plain Error.
    const snapshot = invoice.sellerSnapshot as { lines: Record<string, unknown>[] };
    await db.taxInvoice.update({
      where: { id: invoice.id },
      data: { sellerSnapshot: { ...snapshot, lines: [{ ...snapshot.lines[0]!, total: "not money" }] } },
    });
    await setProfile(who.id, { autoIssueSimplified: true });

    expect(await quietly(() => autoIssueForOrder(placed.id))).toEqual([]);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toBe(
      "The invoice could not be issued automatically; issue it by hand to see why",
    );
  });

  it("saves a fixed sentence when a credit note fails on a system error", async () => {
    const { order: placed, request, seller: who } = await issuable();
    const original = await issueStored(request);
    // Take the unit's next counter, so the insert fails on a unique index.
    const { id: _id, updatedAt: _updatedAt, ...copy } = original;
    await db.zatcaDocument.create({
      data: {
        ...copy,
        model: copy.model as object,
        response: undefined,
        documentKey: "INVOICE:99",
        uuid: `${copy.uuid}-x`,
        number: `${copy.number}-x`,
        icv: original.icv + 1,
      },
    });
    await quietly(() => refund(placed.id, who, placed.items[0]!.id));
    expect((await invoiceOf(placed.id, who.id)).holdReason).toBe(
      "A credit note could not be issued: an unexpected error occurred; create it by hand",
    );
  });
});

run("guards at issue", () => {
  it.each([
    ["the seller stops being resident", { residency: "NON_RESIDENT" }, "non-resident"],
    ["the seller's profile is made incomplete", { businessCategory: "" }, "tax profile is incomplete"],
  ])("refuses when %s after the draft", async (_name, change, reason) => {
    const { seller: who, request } = await issuable();
    await setProfile(who.id, change);
    await expect(issueInvoice(request)).rejects.toMatchObject({ code: "NOT_READY", message: expect.stringContaining(reason) });
  });

  it("refuses a unit registered to another VAT number, for the invoice and the credit note", async () => {
    const { seller: who, order: placed, request } = await issuable();
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { vatNumber: "399999999700003" } });
    await expect(issueInvoice(request)).rejects.toMatchObject({ message: expect.stringContaining("another VAT number") });
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { vatNumber: VAT_NUMBER } });
    await issueInvoice(request);

    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { vatNumber: "399999999700003" } });
    await quietly(() => refund(placed.id, who, placed.items[0]!.id));
    expect(await documentsOf(placed.id)).toHaveLength(1);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toContain("another VAT number");
  });

  it("refuses a unit that belongs to another supplier without letting that supplier's actor through", async () => {
    const { order: placed, seller: who, request } = await issuable();
    const original = await issueStored(request);
    const other = await seller();
    await db.taxInvoice.update({
      where: { id: original.taxInvoiceId },
      data: { sellerId: other.id, supplierKey: other.id },
    });
    await expect(
      issueCreditNote({
        taxInvoiceId: original.taxInvoiceId,
        supplierKey: other.id,
        actorId: who.ownerId,
        sourceId: "claim-1",
        reason: "r",
      }),
    ).rejects.toThrow(/current seller permission|another supplier/i);
    expect(await documentsOf(placed.id)).toHaveLength(1);
  });

  it("refuses a cancelled order", async () => {
    const { order: placed, request } = await issuable();
    await db.order.update({ where: { id: placed.id }, data: { status: "CANCELLED" } });
    await expect(issueInvoice(request)).rejects.toMatchObject({ message: expect.stringContaining("cancelled") });
    expect(await documentsOf(placed.id)).toEqual([]);
  });

  it("does not sign with a suspended unit, for the invoice or the credit note", async () => {
    const { seller: who, order: placed, request } = await issuable();
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { status: "SUSPENDED" } });
    await expect(issueInvoice(request)).rejects.toMatchObject({ message: expect.stringContaining("no active signing unit") });
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { status: "ACTIVE" } });
    await issueInvoice(request);
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { status: "SUSPENDED" } });
    await quietly(() => refund(placed.id, who, placed.items[0]!.id));
    expect(await documentsOf(placed.id)).toHaveLength(1);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toContain("no active signing unit");
  });

  it("prefers a production unit over a sandbox one", async () => {
    const { seller: who, request } = await issuable();
    await unit(who.id, { environment: "PRODUCTION" });
    const document = await issueStored(request);
    expect(document).toMatchObject({ isTest: false, number: "INV-000001" });
  });

  it("drops a seller's verification when the VAT number changes", async () => {
    const who = await seller({ verified: true });
    expect((await profileOf(who.id)).verifiedAt).not.toBeNull();
    await saveTaxProfile(who.id, { ...completeProfile, vatNumber: "399999999700003" }, who.ownerId);
    expect((await profileOf(who.id)).verifiedAt).toBeNull();
  });

  it("sets the time of the platform invoicing acceptance itself", async () => {
    const who = await seller({ profile: { thirdPartyAccepted: false } });
    const at = new Date("2000-01-01T00:00:00Z");
    const before = Date.now();
    await saveTaxProfile(
      who.id,
      { ...completeProfile, thirdPartyAccepted: true, thirdPartyAcceptedAt: at } as never,
      who.ownerId,
    );
    const accepted = await profileOf(who.id);
    expect(accepted.thirdPartyAcceptedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(accepted.thirdPartyAcceptedById).toBe(who.ownerId);
    await expect(saveTaxProfile(who.id, { ...completeProfile, thirdPartyAccepted: true }, adminId))
      .rejects.toThrow(/current seller (owner )?authority|current seller permission/i);
    expect(await profileOf(who.id)).toMatchObject({
      thirdPartyAcceptedAt: accepted.thirdPartyAcceptedAt,
      thirdPartyAcceptedById: who.ownerId,
    });
    await saveTaxProfile(who.id, completeProfile, who.ownerId);
    expect((await profileOf(who.id)).thirdPartyAcceptedAt).toEqual(accepted.thirdPartyAcceptedAt);
    await saveTaxProfile(who.id, { ...completeProfile, thirdPartyAccepted: false }, who.ownerId);
    expect(await profileOf(who.id)).toMatchObject({ thirdPartyAcceptedAt: null, thirdPartyAcceptedById: null });
  });
});

run("credit note guards", () => {
  async function invoiced(options: Parameters<typeof issuable>[0] = {}) {
    const made = await issuable(options);
    const document = await issueStored(made.request);
    const note = async (sourceId: string, amount?: string) =>
      stored(await issueCreditNote({ ...made.request, sourceId, amount, reason: "Agreed discount" }));
    return { ...made, document, note };
  }

  it("refuses source ids shaped like the automatic ones", async () => {
    const { note, document, order: placed } = await invoiced();
    await expect(note(`correction-${document.id}`, "1.00")).rejects.toMatchObject({ code: "INVALID" });
    await expect(note(`order-${placed.id}`, "1.00")).rejects.toMatchObject({ code: "INVALID" });
    expect((await note("claim-1", "1.00")).documentKey).toBe("CREDIT:manual-claim-1:1");
  });

  it("does not count a rejected credit note, and issues it again", async () => {
    const { note } = await invoiced();
    const first = await note("claim-1");
    await db.zatcaDocument.update({ where: { id: first.id }, data: { status: "REJECTED" } });
    const second = await note("claim-1");
    expect(second.documentKey).toBe("CREDIT:manual-claim-1:2");
    expect(second.totalAmount.toFixed(2)).toBe("115.00");
  });

  it("unlocks an invoice the authority rejected", async () => {
    const { request, document, order: placed } = await invoiced();
    await db.zatcaDocument.update({ where: { id: document.id }, data: { status: "REJECTED" } });
    await updateInvoiceDraft({ ...request, patch: { notes: "Fixed" } });
    expect((await issueStored(request)).documentKey).toBe("INVOICE:2");
    expect(await documentsOf(placed.id)).toHaveLength(2);
  });

  it("credits the seller's invoice for a return request that lists no items", async () => {
    const { order: placed, seller: who } = await invoiced();
    const request = await db.returnRequest.create({
      data: { returnNumber: `R-${next()}`, orderId: placed.id, sellerId: who.id, reason: "Damaged", status: "REFUNDED" },
    });
    await db.refund.create({
      data: {
        orderId: placed.id,
        returnRequestId: request.id,
        amount: 11.5,
        netAmount: 10,
        vatAmount: 1.5,
        status: "COMPLETED",
      },
    });
    await reconcileCreditNotes(placed.id);
    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => document.totalAmount.toFixed(2))).toEqual(["115.00", "11.50"]);
  });

  it("caps a refund at what is left to credit", async () => {
    const { order: placed, seller: who, note } = await invoiced();
    await note("claim-1", "100.00");
    await refund(placed.id, who, placed.items[0]!.id);
    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => document.totalAmount.toFixed(2))).toEqual(["115.00", "100.00", "15.00"]);
  });

  it("holds every invoice for a refund it cannot match", async () => {
    allowTestUnits();
    const first = await seller();
    const second = await seller();
    await unit(first.id);
    const placed = await order([{ seller: first, net: 100 }, { seller: second, net: 100 }]);
    await pay(placed.id);
    const issuedRow = await invoiceOf(placed.id, first.id);
    await issueInvoice({ taxInvoiceId: issuedRow.id, supplierKey: first.id, actorId: first.ownerId });
    const made = await db.refund.create({
      data: { orderId: placed.id, amount: 11.5, netAmount: 10, vatAmount: 1.5, status: "COMPLETED" },
    });
    await quietly(() => reconcileCreditNotes(placed.id));
    await quietly(() => reconcileCreditNotes(placed.id));
    expect(await documentsOf(placed.id)).toHaveLength(1);
    for (const row of await invoicesOf(placed.id)) {
      expect(row.holdReason).toContain(`refund ${made.id} could not be matched`);
      expect(row.holdReason!.split(made.id)).toHaveLength(2);
    }
  });

  it("passes the charged total to the document", async () => {
    allowTestUnits();
    const who = await seller();
    await unit(who.id);
    const line = { seller: who, net: 0.1 };
    const placed = await order([line, line], { total: 0.24, lineTotals: [0.12, 0.12] });
    await pay(placed.id);
    const row = await invoiceOf(placed.id, who.id);
    const document = await issueStored({ taxInvoiceId: row.id, supplierKey: who.id, actorId: who.ownerId });
    expect(document.totalAmount.toFixed(2)).toBe("0.24");
  });
});

run("goods that join after the platform has invoiced", () => {
  const unregisteredAnswers = { ...completeProfile, vatStatus: "NOT_REGISTERED" as const, vatNumber: null };
  const verifyUnregistered = async (who: Seller) => {
    await saveTaxProfile(who.id, unregisteredAnswers, who.ownerId);
    await verifyTaxProfile(who.id, adminId);
  };
  const lateKey = (who: Seller) => `${PLATFORM_SUPPLIER_KEY}:${who.id}`;

  /** A paid order whose platform invoice is signed while `late` sellers are still unknown. */
  async function platformInvoiced(others: Line[], late: Line[]) {
    allowTestUnits();
    const platformUnit = await unit(PLATFORM_SUPPLIER_KEY);
    const placed = await order([...others, ...late], { shipping: 20 });
    await pay(placed.id);
    const platform = await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY);
    if (!platform.issuedAt) {
      await issueInvoice({ taxInvoiceId: platform.id, supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId });
    }
    return { placed, platformUnit, platform: await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY) };
  }

  const rowsOf = async (orderId: string) =>
    (await invoicesOf(orderId)).map((row) => [row.supplierKey, row.totalAmount.toFixed(2), row.id]).sort();

  it("invoices them on a platform row of their own, signed and credited by the platform", async () => {
    const first = await unregistered();
    const late = await seller({ profile: null });
    const { placed, platformUnit, platform } = await platformInvoiced(
      [{ seller: first, net: 100 }],
      [{ seller: late, net: 200, quantity: 2 }],
    );
    expect(platform.totalAmount.toFixed(2)).toBe("138.00");
    await updateInvoiceDraft({
      taxInvoiceId: (await invoiceOf(placed.id, late.id)).id,
      supplierKey: late.id,
      actorId: late.ownerId,
      patch: { notes: "Leave at the gate", paymentTerms: "Paid online", purchaseOrderRef: "PO-7" },
    });

    await verifyUnregistered(late);

    const rows = await rowsOf(placed.id);
    expect(rows.map(([key, total]) => [key, total])).toEqual(
      [
        [PLATFORM_SUPPLIER_KEY, "138.00"],
        [lateKey(late), "230.00"],
      ].sort(),
    );
    const row = await invoiceOf(placed.id, lateKey(late));
    expect(row).toMatchObject({
      sellerId: null,
      holdReason: null,
      issuedAt: null,
      notes: "Leave at the gate",
      paymentTerms: "Paid online",
      purchaseOrderRef: "PO-7",
    });
    // Replays and redrafts change nothing. Left to a person, so that a replay does not issue it.
    const { autoIssueSimplified } = await profileOf(PLATFORM_SUPPLIER_KEY);
    await setProfile(PLATFORM_SUPPLIER_KEY, { autoIssueSimplified: false });
    await redraftOrder(placed.id);
    await pay(placed.id);
    await db.$transaction((tx) => ensureSellerInvoiceDrafts(tx, placed.id));
    await redraftOrder(placed.id);
    await setProfile(PLATFORM_SUPPLIER_KEY, { autoIssueSimplified });
    expect(await rowsOf(placed.id)).toEqual(rows);

    // The seller is not its supplier.
    await expect(
      issueInvoice({ taxInvoiceId: row.id, supplierKey: late.id, actorId: late.ownerId }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const document = await issueStored({ taxInvoiceId: row.id, supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId });
    expect(document).toMatchObject({ supplierKey: PLATFORM_SUPPLIER_KEY, unitId: platformUnit.id });
    expect(document.totalAmount.toFixed(2)).toBe("230.00");
    expect(document.signedXml).toContain('name="0200000"');
    expect(document.previousHash).not.toBe(FIRST_PREVIOUS_HASH);

    const item = placed.items.find((line) => line.sellerId === late.id)!;
    await refund(placed.id, late, item.id);
    const note = await issuedDocument(placed.id);
    expect(note).toMatchObject({ typeCode: "381", supplierKey: PLATFORM_SUPPLIER_KEY, originalDocumentId: document.id });
    expect(note.totalAmount.toFixed(2)).toBe("115.00");

    // A return that lists no items is still the late seller's.
    const request = await db.returnRequest.create({
      data: { returnNumber: next(), orderId: placed.id, sellerId: late.id, reason: "Damaged", status: "REFUNDED" },
    });
    await db.refund.create({
      data: { orderId: placed.id, returnRequestId: request.id, amount: 11.5, netAmount: 10, vatAmount: 1.5, status: "COMPLETED" },
    });
    await reconcileCreditNotes(placed.id);
    const last = await issuedDocument(placed.id);
    expect([last.originalDocumentId, last.totalAmount.toFixed(2)]).toEqual([document.id, "11.50"]);
  });

  it("invoices a late seller when the signed platform invoice holds only the delivery fee", async () => {
    const late = await seller({ profile: null });
    const { placed, platform } = await platformInvoiced([], [{ seller: late, net: 100 }]);
    expect(platform.totalAmount.toFixed(2)).toBe("23.00");

    await verifyUnregistered(late);

    const rows = await rowsOf(placed.id);
    expect(rows.map(([key, total]) => [key, total])).toEqual(
      [
        [PLATFORM_SUPPLIER_KEY, "23.00"],
        [lateKey(late), "115.00"],
      ].sort(),
    );
    // The platform drafted these, so they stay with it when the seller registers later.
    await saveTaxProfile(late.id, completeProfile, late.ownerId);
    await redraftOrder(placed.id);
    expect(await rowsOf(placed.id)).toEqual(rows);
    const row = await invoiceOf(placed.id, lateKey(late));
    // The row's own key works too: it stands for the platform.
    const document = await issueStored({ taxInvoiceId: row.id, supplierKey: lateKey(late), actorId: adminId });
    expect(document.supplierKey).toBe(PLATFORM_SUPPLIER_KEY);
    expect(document.totalAmount.toFixed(2)).toBe("115.00");
    await redraftOrder(placed.id);
    await pay(placed.id);
    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    expect(await rowsOf(placed.id)).toEqual(rows);
  });

  it("gives each late seller one row and never bills a line twice", async () => {
    const second = await seller({ profile: null });
    const third = await seller({ profile: null });
    const { placed } = await platformInvoiced([], [{ seller: second, net: 100 }, { seller: third, net: 200 }]);
    await verifyUnregistered(second);
    const early = await invoiceOf(placed.id, lateKey(second));
    await issueInvoice({ taxInvoiceId: early.id, supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId });

    await verifyUnregistered(third);
    await redraftOrder(placed.id);

    expect((await rowsOf(placed.id)).map(([key, total]) => [key, total])).toEqual(
      [
        [PLATFORM_SUPPLIER_KEY, "23.00"],
        [lateKey(second), "115.00"],
        [lateKey(third), "230.00"],
      ].sort(),
    );
  });

  it("auto-issues a late row by the platform's settings when the payment is replayed", async () => {
    const late = await seller({ profile: null });
    const { placed } = await platformInvoiced([], [{ seller: late, net: 100 }]);
    await verifyUnregistered(late);
    await setProfile(PLATFORM_SUPPLIER_KEY, { autoIssueSimplified: false });
    await unit(PLATFORM_SUPPLIER_KEY);
    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    await setProfile(PLATFORM_SUPPLIER_KEY, { autoIssueSimplified: true });
    // The unit was activated just now, after the sale was paid for.
    expect(await autoIssueForOrder(placed.id)).toEqual([]);
    expect((await invoiceOf(placed.id, lateKey(late))).holdReason).toContain("before the signing unit was activated");
    await db.payment.updateMany({ where: { orderId: placed.id }, data: { paidAt: new Date() } });

    expect(await autoIssueForOrder(placed.id)).toHaveLength(1);
    expect((await invoiceOf(placed.id, lateKey(late))).issuedAt).not.toBeNull();
  });
});

run("credit notes and the seller's consent", () => {
  /** A seller who has not accepted platform invoicing, with an invoice they issued themselves. */
  async function ownInvoice(options: { net?: number; quantity?: number } = {}) {
    allowTestUnits();
    const who = await seller({ profile: { thirdPartyAccepted: false } });
    await unit(who.id);
    const placed = await order([{ seller: who, net: options.net ?? 200, quantity: options.quantity ?? 2 }]);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId };
    await issueInvoice(request);
    const person = { supplierKey: who.id, actorId: who.ownerId };
    const accept = () => saveTaxProfile(who.id, { ...completeProfile, thirdPartyAccepted: true }, who.ownerId);
    const credited = async () =>
      (await documentsOf(placed.id)).filter((document) => document.typeCode === "381").map((document) => document.totalAmount.toFixed(2));
    return { who, order: placed, request, person, accept, credited };
  }

  it("says which notes were made for a seller, so that they can be sent", async () => {
    const { who, order: placed, credited } = await ownInvoice();
    await db.order.update({ where: { id: placed.id }, data: { status: "CANCELLED" } });
    // Accepted without the profile form, which makes the notes itself.
    await setProfile(who.id, { thirdPartyAcceptedAt: new Date() });

    const made = await reconcileSellerCreditNotes(who.id);

    expect(await credited()).toEqual(["230.00"]);
    expect(made).toEqual([(await issuedDocument(placed.id)).id]);
  });

  it("returns the notes made when the profile form records the consent", async () => {
    const { order: placed, accept } = await ownInvoice();
    await db.order.update({ where: { id: placed.id }, data: { status: "CANCELLED" } });

    const { noteIds } = await accept();

    expect(noteIds).toEqual([(await issuedDocument(placed.id)).id]);
  });

  it("lets the seller sign a refund's credit note from their own session, once", async () => {
    const { who, order: placed, person, credited } = await ownInvoice();
    await refund(placed.id, who, placed.items[0]!.id);
    // The refund was recorded by an administrator, who may not sign for the seller.
    expect(await credited()).toEqual([]);

    const made = await reconcileCreditNotes(placed.id, person);
    expect(made).toHaveLength(1);
    expect(await reconcileCreditNotes(placed.id, person)).toEqual(made);
    expect(await reconcileCreditNotes(placed.id)).toEqual(made);
    expect(await credited()).toEqual(["115.00"]);
    expect(await issuedDocument(placed.id)).toMatchObject({ issuedById: who.ownerId });
    expect((await invoiceOf(placed.id, who.id)).holdReason).toBeNull();
  });

  it.each(["CANCELLED", "REFUNDED"] as const)(
    "says a %s order still owes its credit note, so that the seller can sign it",
    async (status) => {
      const { who, order: placed, request, person, credited } = await ownInvoice();
      const owed = async () => (await getInvoiceDetail(request.taxInvoiceId, { supplierKey: who.id })).cancellationOwed;
      expect(await owed()).toBe(false);
      await db.order.update({ where: { id: placed.id }, data: { status } });
      // Whoever cancelled it may not sign for this seller.
      await quietly(() => reconcileCreditNotes(placed.id));
      expect(await credited()).toEqual([]);
      expect(await owed()).toBe(true);

      await reconcileCreditNotes(placed.id, person);

      expect(await credited()).toEqual(["230.00"]);
      expect(await issuedDocument(placed.id)).toMatchObject({ issuedById: who.ownerId });
      expect(await owed()).toBe(false);
    },
  );

  it("waits for a pending credit note before asking for the rest of a cancelled invoice", async () => {
    const { who, order: placed, request, person, credited } = await ownInvoice();
    const owed = async () => (await getInvoiceDetail(request.taxInvoiceId, { supplierKey: who.id })).cancellationOwed;
    const byHand = await issueCreditNote({ ...request, sourceId: "part-1", amount: "23.00", reason: "Agreed" });
    await db.order.update({ where: { id: placed.id }, data: { status: "CANCELLED" } });
    expect(await owed()).toBe(false);

    await db.zatcaDocument.update({ where: { id: byHand.documentId }, data: { status: "REPORTED" } });
    expect(await owed()).toBe(true);
    await reconcileCreditNotes(placed.id, person);

    expect(await credited()).toEqual(["23.00", "207.00"]);
    expect(await owed()).toBe(false);
  });

  it("signs only the seller's own invoices as that seller", async () => {
    allowTestUnits();
    const sellers = [
      await seller({ profile: { thirdPartyAccepted: false } }),
      await seller({ profile: { thirdPartyAccepted: false } }),
    ];
    for (const who of sellers) await unit(who.id);
    const placed = await order(sellers.map((who) => ({ seller: who, net: 100 })));
    await pay(placed.id);
    for (const who of sellers) {
      const invoice = await invoiceOf(placed.id, who.id);
      await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
      await refund(placed.id, who, placed.items.find((line) => line.sellerId === who.id)!.id);
    }

    await reconcileCreditNotes(placed.id, { supplierKey: sellers[0]!.id, actorId: sellers[0]!.ownerId });

    const notes = (await documentsOf(placed.id)).filter((document) => document.typeCode === "381");
    expect(notes.map((document) => document.supplierKey)).toEqual([sellers[0]!.id]);
    expect((await invoiceOf(placed.id, sellers[1]!.id)).holdReason).toContain("Accept platform invoicing");
  });

  it("credits a refund made before the invoice as the seller who issues it", async () => {
    allowTestUnits();
    const who = await seller({ profile: { thirdPartyAccepted: false } });
    await unit(who.id);
    const placed = await order([{ seller: who, net: 200, quantity: 2 }]);
    await pay(placed.id);
    await refund(placed.id, who, placed.items[0]!.id);
    const invoice = await invoiceOf(placed.id, who.id);

    await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });

    const documents = await documentsOf(placed.id);
    expect(documents.map((document) => [document.typeCode, document.issuedById])).toEqual([
      ["388", who.ownerId],
      ["381", who.ownerId],
    ]);
  });

  it("refuses a hand credit while a refund still has no credit note, then credits once on acceptance", async () => {
    const { who, order: placed, request, accept, credited } = await ownInvoice();
    const byHand = (sourceId: string, amount?: string) => issueCreditNote({ ...request, sourceId, amount, reason: "Agreed" });
    const before = await byHand("before", "23.00");
    await refund(placed.id, who, placed.items[0]!.id);

    await expect(byHand("claim-1", "115.00")).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("refund"),
    });
    // A note already made by hand is still returned.
    expect(await byHand("before", "23.00")).toEqual(before);

    await accept();
    expect(await credited()).toEqual(["23.00", "115.00"]);
    await reconcileCreditNotes(placed.id);
    expect(await credited()).toEqual(["23.00", "115.00"]);
    await byHand("claim-1");
    expect(await credited()).toEqual(["23.00", "115.00", "92.00"]);
  });

  it("saves the profile when the held credit note still cannot be signed", async () => {
    const { who, order: placed, accept, credited } = await ownInvoice();
    await refund(placed.id, who, placed.items[0]!.id);
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { status: "SUSPENDED" } });

    await quietly(accept);

    expect((await profileOf(who.id)).thirdPartyAcceptedAt).not.toBeNull();
    expect(await credited()).toEqual([]);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toContain("no active signing unit");
  });

  it("makes a cancelled order's held credit note on acceptance", async () => {
    const { order: placed, accept, credited } = await ownInvoice();
    await db.order.update({ where: { id: placed.id }, data: { status: "CANCELLED" } });
    await quietly(() => reconcileCreditNotes(placed.id));
    expect(await credited()).toEqual([]);

    await accept();
    expect(await credited()).toEqual(["230.00"]);
  });

  it("lets a refund nothing can attribute be credited by hand", async () => {
    allowTestUnits();
    const first = await seller();
    const second = await seller();
    await unit(first.id);
    const placed = await order([{ seller: first, net: 100 }, { seller: second, net: 100 }]);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, first.id);
    const request = { taxInvoiceId: invoice.id, supplierKey: first.id, actorId: first.ownerId };
    await issueInvoice(request);
    await db.refund.create({
      data: { orderId: placed.id, amount: 11.5, netAmount: 10, vatAmount: 1.5, status: "COMPLETED" },
    });

    await expect(issueCreditNote({ ...request, sourceId: "claim-1", amount: "11.50", reason: "Refunded" })).resolves.toBeDefined();
  });
});

run("a product's Arabic name", () => {
  async function placedWith(lineName: string, productName: string) {
    allowTestUnits();
    const who = await seller();
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }]);
    await db.orderItem.updateMany({ where: { orderId: placed.id }, data: { nameAr: lineName } });
    await db.product.update({ where: { id: who.productId }, data: { nameAr: productName } });
    await pay(placed.id);
    const request = async () => ({
      taxInvoiceId: (await invoiceOf(placed.id, who.id)).id,
      supplierKey: who.id,
      actorId: who.ownerId,
    });
    return { who, order: placed, request };
  }

  it("is used when the order line has none, both to draft and to issue", async () => {
    const { request } = await placedWith("Cable", "سلك كهربائي");
    const document = await issueStored(await request());
    expect(document.signedXml).toContain("سلك كهربائي");
  });

  it("frees a held draft once the product is fixed and the order is checked again", async () => {
    const { who, order: placed, request } = await placedWith("Cable", "Cable");
    expect((await invoiceOf(placed.id, who.id)).holdReason).toContain("Arabic name");
    await db.product.update({ where: { id: who.productId }, data: { nameAr: "سلك كهربائي" } });
    await redraftOrder(placed.id);
    expect((await invoiceOf(placed.id, who.id)).holdReason).toBeNull();
    expect((await issueStored(await request())).signedXml).toContain("سلك كهربائي");
  });

  it("does not replace an order line's own Arabic name", async () => {
    const { order: placed, request } = await placedWith("كابل", "سلك كهربائي");
    await redraftOrder(placed.id);
    const xml = (await issueStored(await request())).signedXml;
    expect(xml).toContain("كابل");
    expect(xml).not.toContain("سلك كهربائي");
  });
});

run("the printed view of an invoice", () => {
  const PRINTED = { bankDetails: "Example Bank, account 000000", footerNote: "Thank you", paymentTerms: "Net 30" };

  /** A seller with its own unit and a paid order, printed extras set. */
  async function printable(options: OrderOptions = {}, profile: Partial<TaxProfileInput> = PRINTED) {
    const who = await seller({ profile });
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100, quantity: 2 }], options);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId };
    return { who, placed, invoice, request, scope: { supplierKey: who.id } };
  }

  it("keeps a company buyer's English name when only its other details are corrected", async () => {
    allowTestUnits();
    const { invoice, request, scope } = await printable({ company: true });
    const corrected = {
      name: "شركة المشتري",
      address: {
        street: "شارع الأمير",
        buildingNumber: "3456",
        plotIdentification: "7890",
        district: "الروضة",
        city: "جدة",
        postalZone: "23435",
        region: "مكة المكرمة",
        countryCode: "SA",
      },
      vatNumber: "399999999800003",
    };
    await updateInvoiceDraft({ ...request, patch: { supplyDate: new Date(), buyerDetails: corrected } });
    expect((await getInvoiceView(invoice.id, scope)).buyer).toMatchObject({ nameEn: "Example Buyer", nameAr: "شركة المشتري" });

    await issueInvoice(request);
    expect((await getInvoiceView(invoice.id, scope)).buyer).toMatchObject({ nameEn: "Example Buyer", nameAr: "شركة المشتري" });
  });

  it("does not put the account's English name on a buyer name the supplier typed", async () => {
    const { invoice, request, scope } = await printable({ company: true });
    await updateInvoiceDraft({ ...request, patch: { buyerDetails: { name: "مؤسسة أخرى" } } });
    expect((await getInvoiceView(invoice.id, scope)).buyer).toMatchObject({ nameEn: null, nameAr: "مؤسسة أخرى" });
  });

  it("says which documents have XML to download: a cleared one only with the cleared copy", async () => {
    allowTestUnits();
    // A document's outcome is written once, so each outcome needs its own.
    const hasXml = async (data?: { status: "REPORTED" | "CLEARED"; clearedXml?: string }) => {
      const { invoice, request, scope } = await printable();
      const { documentId } = await issueInvoice(request);
      if (data) await db.zatcaDocument.update({ where: { id: documentId }, data });
      return (await getInvoiceDetail(invoice.id, scope)).documents[0]!.hasXml;
    };

    expect(await hasXml()).toBe(false);
    expect(await hasXml({ status: "REPORTED" })).toBe(true);
    // The sandbox's compliance check clears a standard document and returns no copy.
    expect(await hasXml({ status: "CLEARED" })).toBe(false);
    expect(await hasXml({ status: "CLEARED", clearedXml: "<Invoice/>" })).toBe(true);
  });

  it("shows a draft from the profile and the order, without a number or a QR", async () => {
    const { placed, invoice, scope } = await printable({ shipping: 20 });

    const view = await getInvoiceView(invoice.id, scope);

    expect(view).toMatchObject({
      id: invoice.id,
      documentId: null,
      kind: "INVOICE",
      profile: "SIMPLIFIED",
      status: "DRAFT",
      locked: false,
      isTest: false,
      environment: null,
      number: null,
      uuid: null,
      qr: null,
      issueDate: null,
      orderNumber: placed.orderNumber,
      currency: "SAR",
      reference: null,
      ...PRINTED,
      seller: {
        nameEn: "Example Supplier Trading",
        nameAr: "شركة المورد التجريبية",
        vatNumber: VAT_NUMBER,
        id: { scheme: "CRN", value: "1010000000" },
        address: { street: "شارع المثال", city: "الرياض", buildingNumber: "1234" },
        addressEn: { street: "Example Street", city: "Riyadh", buildingNumber: "1234" },
      },
      buyer: { nameEn: "Example CONSUMER", nameAr: null, vatNumber: null },
      totals: { beforeDiscount: "100.00", discount: "0.00", taxable: "100.00", vat: "15.00", total: "115.00", rounding: "0.00" },
    });
    expect(view.lines).toEqual([
      { nameEn: "Cable", nameAr: "كابل", sku: "sku-0", quantity: 2, unitPrice: "50.00", discount: "0.00", taxable: "100.00", vatRate: "15", vatAmount: "15.00", total: "115.00" },
    ]);
    // Delivery is the platform's own supply, on its own invoice.
    const delivery = await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY);
    expect((await getInvoiceView(delivery.id, { supplierKey: PLATFORM_SUPPLIER_KEY })).lines).toEqual([
      { nameEn: "Delivery", nameAr: "التوصيل", sku: null, quantity: 1, unitPrice: "20.00", discount: "0.00", taxable: "20.00", vatRate: "15", vatAmount: "3.00", total: "23.00" },
    ]);
  });

  it("reads another supplier's invoice or document as not found", async () => {
    allowTestUnits();
    const mine = await printable();
    const other = await printable();
    const theirs = await issueInvoice(other.request);
    const notFound = { code: "NOT_FOUND" };

    await expect(getInvoiceView(mine.invoice.id, other.scope)).rejects.toMatchObject(notFound);
    await expect(getInvoiceDetail(mine.invoice.id, other.scope)).rejects.toMatchObject(notFound);
    await expect(getInvoiceView("missing", mine.scope)).rejects.toMatchObject(notFound);
    await expect(getInvoiceView(mine.invoice.id, mine.scope, theirs.documentId)).rejects.toMatchObject(notFound);
  });

  it("shows what was signed, marked as a test document outside production", async () => {
    allowTestUnits();
    const { invoice, request, scope } = await printable();
    const made = await issueStored(request);

    const view = await getInvoiceView(invoice.id, scope);

    expect(view).toMatchObject({
      documentId: made.id,
      status: "PENDING",
      locked: true,
      isTest: true,
      environment: "SANDBOX",
      number: made.number,
      uuid: made.uuid,
      qr: made.qrCode,
      totals: { taxable: "100.00", vat: "15.00", total: "115.00" },
    });
    expect(view.issueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(view.issueTime).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it("prints the names, bank details and terms as they were when it was signed", async () => {
    allowTestUnits();
    const { who, invoice, request, scope } = await printable();
    await issueInvoice(request);
    await setProfile(who.id, {
      bankDetails: "Another bank",
      footerNote: "Another note",
      paymentTerms: "Other terms",
      legalNameEn: "Renamed Trading",
      legalNameAr: "شركة أخرى",
      streetEn: "Another Street",
    });

    expect(await getInvoiceView(invoice.id, scope)).toMatchObject({
      ...PRINTED,
      seller: {
        nameEn: "Example Supplier Trading",
        nameAr: "شركة المورد التجريبية",
        addressEn: { street: "Example Street" },
      },
    });
  });

  it("shows a credit note with the invoice it corrects and the same bank details", async () => {
    allowTestUnits();
    const { who, invoice, request, scope } = await printable();
    const original = await issueStored(request);
    await setProfile(who.id, { bankDetails: "Another bank" });
    const note = await issueCreditNote({ ...request, sourceId: "view-1", reason: "Price agreed", amount: "23.00" });

    const view = await getInvoiceView(invoice.id, scope, note.documentId);

    expect(view).toMatchObject({
      kind: "CREDIT_NOTE",
      documentId: note.documentId,
      number: expect.stringMatching(/^SBX-CRN-/),
      reference: { number: original.number, reason: "Price agreed" },
      bankDetails: PRINTED.bankDetails,
      totals: { taxable: "20.00", vat: "3.00", total: "23.00" },
    });
    expect(view.lines).toEqual([expect.objectContaining({ nameEn: "Refund", nameAr: "استرداد مبلغ", total: "23.00" })]);
    // Without a document id the invoice itself is shown.
    expect(await getInvoiceView(invoice.id, scope)).toMatchObject({ kind: "INVOICE", documentId: original.id });
  });

  it("shows the QR of the cleared XML once a standard invoice is cleared", async () => {
    allowTestUnits();
    const { invoice, request, scope } = await printable({ company: true });
    await updateInvoiceDraft({
      ...request,
      patch: {
        supplyDate: new Date("2026-12-01T12:00:00+03:00"),
        buyerDetails: {
          name: "شركة المشتري",
          vatNumber: "399999999800003",
          address: { street: "شارع الأمير", buildingNumber: "3456", plotIdentification: "7890", district: "الروضة", city: "جدة", postalZone: "23435", region: "مكة المكرمة", countryCode: "SA" },
        },
      },
    });
    const made = await issueStored(request);
    expect(made.profile).toBe("STANDARD");
    const clearedXml = made.signedXml.replace(made.qrCode, "Q0xFQVJFRA==");
    await db.zatcaDocument.update({ where: { id: made.id }, data: { status: "CLEARED", clearedXml } });

    expect(await getInvoiceView(invoice.id, scope)).toMatchObject({
      status: "CLEARED",
      profile: "STANDARD",
      qr: "Q0xFQVJFRA==",
      buyer: { nameAr: "شركة المشتري", vatNumber: "399999999800003", address: { city: "جدة" } },
    });
  });
});

run("what the buyer may see and download", () => {
  const NOT_FOUND = { code: "NOT_FOUND" };
  type Buyer = Parameters<typeof listBuyerDocuments>[0];

  /** A paid order from a seller with its own unit; the draft is not issued yet. */
  async function bought(options: OrderOptions = {}, environment: "SANDBOX" | "PRODUCTION" = "SANDBOX") {
    allowTestUnits();
    const who = await seller();
    await unit(who.id, { environment });
    const placed = await order([{ seller: who, net: 100 }], options);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId };
    return { who, placed, invoice, request };
  }

  /** A company order with what a standard invoice needs, issued but not yet cleared. */
  async function companyIssued(environment?: "SANDBOX" | "PRODUCTION") {
    const made = await bought({ company: true }, environment);
    await updateInvoiceDraft({
      ...made.request,
      patch: {
        supplyDate: new Date("2026-12-01T12:00:00+03:00"),
        buyerDetails: {
          name: "شركة المشتري",
          vatNumber: "399999999800003",
          address: { street: "شارع الأمير", buildingNumber: "3456", plotIdentification: "7890", district: "الروضة", city: "جدة", postalZone: "23435", region: "مكة المكرمة", countryCode: "SA" },
        },
      },
    });
    const document = await issueStored(made.request);
    expect(document.profile).toBe("STANDARD");
    return { ...made, document };
  }

  const owner = (): Buyer => ({ userId: buyerId, companyId: null });
  const colleague = (): Buyer => ({ userId: "another-member", companyId: companyBuyerCompanyId });

  const clear = (document: { id: string; signedXml: string; qrCode: string }) => {
    const clearedXml = document.signedXml.replace(document.qrCode, "Q0xFQVJFRA==");
    return db.zatcaDocument.update({ where: { id: document.id }, data: { status: "CLEARED", clearedXml } });
  };

  /** The authority with clearance switched off: 303 from clearance, accepted by reporting. */
  const clearanceOff = (async (url: unknown) =>
    String(url).endsWith("/invoices/clearance/single")
      ? new Response("", { status: 303 })
      : new Response(JSON.stringify({ validationResults: { status: "PASS", errorMessages: [] }, reportingStatus: "REPORTED" }), {
          status: 200,
        })) as typeof fetch;

  /** Nothing of this invoice is viewable, downloadable or listed for this buyer. */
  async function expectHidden(invoiceId: string, buyer: Buyer, documentId?: string) {
    const { orderId } = await db.taxInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
    await expect(getInvoiceView(invoiceId, { buyer }, documentId)).rejects.toMatchObject(NOT_FOUND);
    expect(await getBuyerInvoiceXml(invoiceId, buyer, documentId)).toBeNull();
    const listed = await listBuyerDocuments(buyer, { id: orderId });
    expect(listed.filter((row) => (documentId ? row.id === documentId : row.taxInvoiceId === invoiceId))).toEqual([]);
  }

  it("reads another consumer's invoice as not found", async () => {
    const { invoice, request } = await bought();
    const document = await issueStored(request);
    const stranger = await user("CONSUMER");

    await expectHidden(invoice.id, { userId: stranger, companyId: null });
    await expectHidden(invoice.id, { userId: stranger, companyId: companyBuyerCompanyId });
    await expectHidden(invoice.id, { userId: stranger, companyId: null }, document.id);
    // A personal order stays personal inside a company session too.
    expect((await getInvoiceView(invoice.id, { buyer: { userId: buyerId, companyId: companyBuyerCompanyId } })).documentId).toBe(document.id);
  });

  it("keeps a company's invoice to that company's members", async () => {
    const { invoice, document } = await companyIssued();
    await clear(document);
    const other = await db.company.create({
      data: { nameEn: "Example Other Buyer", nameAr: "شركة أخرى", industry: "OTHER", size: "SMALL", country: "SA", city: "Jeddah" },
    });

    // The person who placed it, without the membership.
    await expectHidden(invoice.id, owner());
    await expectHidden(invoice.id, { userId: buyerId, companyId: other.id });
    expect((await getInvoiceView(invoice.id, { buyer: colleague() })).documentId).toBe(document.id);
    expect((await getBuyerInvoiceXml(invoice.id, colleague()))?.number).toBe(document.number);
  });

  it("shows nothing without a signed-in user", async () => {
    const { invoice, request } = await bought();
    await issueStored(request);

    await expectHidden(invoice.id, { userId: "", companyId: null });
    await expectHidden(invoice.id, { userId: undefined as unknown as string, companyId: undefined });
  });

  it("does not read another invoice's document through this invoice", async () => {
    const mine = await bought();
    await issueStored(mine.request);
    const theirs = await bought();
    const document = await issueStored(theirs.request);

    await expectHidden(mine.invoice.id, owner(), document.id);
  });

  it("hides a draft, held or not", async () => {
    const { invoice } = await bought();
    await expectHidden(invoice.id, owner());
    await db.taxInvoice.update({ where: { id: invoice.id }, data: { holdReason: "Waiting for the seller" } });
    await expectHidden(invoice.id, owner());
  });

  it("gives a standard invoice only once ZATCA has cleared it, and then ZATCA's XML", async () => {
    const { invoice, document } = await companyIssued();

    await expectHidden(invoice.id, colleague());
    await expectHidden(invoice.id, colleague(), document.id);
    await db.zatcaDocument.update({ where: { id: document.id }, data: { status: "SUBMITTING" } });
    await expectHidden(invoice.id, colleague());
    // Cleared, but the cleared XML was not stored: our own XML is not a substitute.
    await db.zatcaDocument.update({ where: { id: document.id }, data: { status: "CLEARED" } });
    await expectHidden(invoice.id, colleague());

    const cleared = await clear(document);

    expect(await getInvoiceView(invoice.id, { buyer: colleague() })).toMatchObject({
      documentId: document.id,
      orderId: invoice.orderId,
      status: "CLEARED",
      profile: "STANDARD",
      isTest: true,
      qr: "Q0xFQVJFRA==",
    });
    expect(await getBuyerInvoiceXml(invoice.id, colleague())).toEqual({
      number: document.number,
      supplierVatNumber: VAT_NUMBER,
      xml: cleared.clearedXml,
    });
    expect(await listBuyerDocuments(colleague(), { id: invoice.orderId })).toEqual([
      {
        id: document.id,
        taxInvoiceId: invoice.id,
        number: document.number,
        kind: "INVOICE",
        total: "115.00",
        currency: "SAR",
        issuedAt: document.issuedAt,
        isTest: true,
        supplierNameEn: "Example Supplier Trading",
        supplierNameAr: "شركة المورد التجريبية",
      },
    ]);
  });

  // For a standard invoice only ZATCA's QR may be printed, never ours.
  it("prints no QR rather than ours when the cleared XML carries none", async () => {
    const { invoice, document } = await companyIssued();
    await db.zatcaDocument.update({ where: { id: document.id }, data: { status: "CLEARED", clearedXml: "<Invoice/>" } });

    expect((await getInvoiceView(invoice.id, { buyer: colleague() })).qr).toBeNull();
  });

  it("gives a simplified invoice once issued, and never a rejected one", async () => {
    const { invoice, request } = await bought();
    const document = await issueStored(request);

    expect((await getInvoiceView(invoice.id, { buyer: owner() })).status).toBe("PENDING");
    expect(await getBuyerInvoiceXml(invoice.id, owner())).toEqual({
      number: document.number,
      supplierVatNumber: VAT_NUMBER,
      xml: document.signedXml,
    });

    await db.zatcaDocument.update({ where: { id: document.id }, data: { status: "REPORTED" } });
    expect((await getInvoiceView(invoice.id, { buyer: owner() })).status).toBe("REPORTED");

    const refused = await bought();
    const rejected = await issueStored(refused.request);
    // A voided note is stored the same way: rejected, with a mark in the response.
    await db.zatcaDocument.update({ where: { id: rejected.id }, data: { status: "REJECTED", response: { voided: true } } });
    await expectHidden(refused.invoice.id, owner());
    await expectHidden(refused.invoice.id, owner(), rejected.id);
  });

  it("lists every invoice and credit note on an order, each on its own", async () => {
    const { placed, invoice, request } = await bought({ shipping: 20 });
    await unit(PLATFORM_SUPPLIER_KEY);
    const original = await issueStored(request);
    const delivery = await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY);
    // Once an earlier test has given the platform a unit, its invoice issues itself on payment.
    const carried =
      (await db.zatcaDocument.findFirst({ where: { taxInvoiceId: delivery.id } })) ??
      (await issueStored({ taxInvoiceId: delivery.id, supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId }));
    const note = await issueCreditNote({ ...request, sourceId: "buyer-1", reason: "Price agreed", amount: "23.00" });

    const listed = await listBuyerDocuments(owner(), { id: placed.id });

    const rows = listed.map((row) => [row.id, row.kind, row.total, row.taxInvoiceId]);
    expect(rows).toHaveLength(3);
    expect(rows).toContainEqual([carried.id, "INVOICE", "23.00", delivery.id]);
    // Oldest first: the invoice before the note that corrects it.
    expect(rows.filter((row) => row[3] === invoice.id)).toEqual([
      [original.id, "INVOICE", "115.00", invoice.id],
      [note.documentId, "CREDIT_NOTE", "23.00", invoice.id],
    ]);
    expect((await getInvoiceView(invoice.id, { buyer: owner() }, note.documentId)).kind).toBe("CREDIT_NOTE");
    expect((await getInvoiceView(invoice.id, { buyer: owner() })).documentId).toBe(original.id);
    expect((await getBuyerInvoiceXml(invoice.id, owner(), note.documentId))?.number).toMatch(/^SBX-CRN-/);
  });

  // A 303 from clearance means the authority has switched it off: the document is reported and counts as accepted.
  it("gives a standard invoice and note reported because clearance is off, with our XML and QR", async () => {
    const { who, invoice, request, document } = await companyIssued("PRODUCTION");
    const { environment } = await db.zatcaUnit.findFirstOrThrow({ where: { supplierKey: who.id } });
    const to = { supplierKey: who.id, environment };
    await db.zatcaUnit.updateMany({
      where: { supplierKey: who.id },
      data: { token: sealCredential("token", to, "token"), secret: sealCredential("secret", to, "secret") },
    });
    await expectHidden(invoice.id, colleague());

    vi.stubGlobal("fetch", clearanceOff);
    try {
      expect(await submitDocument(document.id, { fetcher: clearanceOff })).toBe("REPORTED");
      const accepted = { status: "REPORTED", profile: "STANDARD", isTest: false, documentId: document.id, qr: document.qrCode };
      expect(await getInvoiceView(invoice.id, { buyer: colleague() })).toMatchObject(accepted);
      expect(await getInvoiceView(invoice.id, { supplierKey: who.id })).toMatchObject(accepted);
      expect(await getBuyerInvoiceXml(invoice.id, colleague())).toEqual({
        number: document.number,
        supplierVatNumber: VAT_NUMBER,
        xml: document.signedXml,
      });

      const note = await issueCreditNote({ ...request, sourceId: "clearance-off", reason: "Price agreed", amount: "23.00" });
      await expectHidden(invoice.id, colleague(), note.documentId);
      expect(await submitDocument(note.documentId, { fetcher: clearanceOff })).toBe("REPORTED");
      expect((await getInvoiceView(invoice.id, { buyer: colleague() }, note.documentId)).status).toBe("REPORTED");
      expect((await listBuyerDocuments(colleague(), { id: invoice.orderId })).map((row) => row.id)).toEqual([
        document.id,
        note.documentId,
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps a test standard invoice reported that way from the buyer", async () => {
    const { invoice, document } = await companyIssued();
    await db.zatcaDocument.update({ where: { id: document.id }, data: { status: "REPORTED" } });

    await expectHidden(invoice.id, colleague());
    await expectHidden(invoice.id, colleague(), document.id);
  });

  it("serves ZATCA's XML when the clearance is recorded while the buyer is reading", async () => {
    const { invoice, document } = await companyIssued();
    await db.zatcaDocument.update({ where: { id: document.id }, data: { status: "SUBMITTING" } });
    // Assigned by hand: restoring a spy leaves the client without the method.
    const delegate = db.taxInvoice;
    const read = delegate.findFirst;
    let clearedXml: string | null = null;
    delegate.findFirst = (async (args: Parameters<typeof read>[0]) => {
      delegate.findFirst = read;
      const row = await read(args);
      clearedXml = (await clear(document)).clearedXml;
      return row;
    }) as never;

    const file = await getBuyerInvoiceXml(invoice.id, colleague());
    delegate.findFirst = read;

    expect(clearedXml).not.toBeNull();
    expect(file?.xml).toBe(clearedXml);
  });

  // Every supplier counts its own numbers, so two suppliers on one order share them.
  it("says whose document each one is", async () => {
    allowTestUnits();
    const first = await seller({ profile: { legalNameEn: "Example First Supplier", legalNameAr: "المورد الأول التجريبي" } });
    const second = await seller({ profile: { legalNameEn: "Example Second Supplier", legalNameAr: "المورد الثاني التجريبي" } });
    await unit(first.id);
    await unit(second.id);
    const placed = await order([{ seller: first, net: 100 }, { seller: second, net: 50 }]);
    await pay(placed.id);
    for (const who of [first, second]) {
      const invoice = await invoiceOf(placed.id, who.id);
      await issueStored({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
    }

    const listed = await listBuyerDocuments(owner(), { id: placed.id });

    expect(listed.map((row) => row.number)).toEqual(["SBX-INV-000001", "SBX-INV-000001"]);
    expect(listed.map((row) => [row.supplierNameEn, row.supplierNameAr]).sort()).toEqual([
      ["Example First Supplier", "المورد الأول التجريبي"],
      ["Example Second Supplier", "المورد الثاني التجريبي"],
    ]);
  });

  /** A row accepted before documents existed: its XML was always downloadable. */
  async function legacy(data: { invoiceType: "SIMPLIFIED" | "STANDARD"; submissionStatus: "DRAFT" | "READY" | "REPORTED" | "CLEARED"; company?: boolean }) {
    const who = await seller({ profile: null });
    const placed = await order([{ seller: who, net: 100 }], { company: data.company });
    return db.taxInvoice.create({
      data: {
        orderId: placed.id,
        sellerId: who.id,
        invoiceNo: next(),
        issuedAt: new Date(),
        totalAmount: 115,
        vatAmount: 15,
        netAmount: 100,
        currency: "SAR",
        invoiceType: data.invoiceType,
        submissionStatus: data.submissionStatus,
        buyerSnapshot: {},
        sellerSnapshot: {},
        signedXml: "<Invoice>legacy</Invoice>",
      },
    });
  }

  it("still downloads an accepted invoice from before documents, and prints none", async () => {
    const reported = await legacy({ invoiceType: "SIMPLIFIED", submissionStatus: "REPORTED" });
    const cleared = await legacy({ invoiceType: "STANDARD", submissionStatus: "CLEARED", company: true });
    const uncleared = await legacy({ invoiceType: "STANDARD", submissionStatus: "REPORTED", company: true });
    const unsent = await legacy({ invoiceType: "SIMPLIFIED", submissionStatus: "READY" });

    expect(await getBuyerInvoiceXml(reported.id, owner())).toEqual({ number: reported.invoiceNo, xml: "<Invoice>legacy</Invoice>" });
    expect((await getBuyerInvoiceXml(cleared.id, colleague()))?.number).toBe(cleared.invoiceNo);
    expect(await getBuyerInvoiceXml(uncleared.id, colleague())).toBeNull();
    expect(await getBuyerInvoiceXml(unsent.id, owner())).toBeNull();
    expect(await getBuyerInvoiceXml(reported.id, { userId: "stranger", companyId: null })).toBeNull();
    await expect(getInvoiceView(reported.id, { buyer: owner() })).rejects.toMatchObject(NOT_FOUND);
  });
});

run("what the seller can do with an invoice", () => {
  async function issuedInvoice() {
    allowTestUnits();
    const who = await seller();
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    const request = { taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId };
    const original = await issueStored(request);
    const detail = () => getInvoiceDetail(invoice.id, { supplierKey: who.id });
    return { who, placed, invoice, request, original, detail };
  }

  const openReturn = (orderId: string, sellerId: string) =>
    db.returnRequest.create({ data: { returnNumber: next(), orderId, sellerId, reason: "Damaged", status: "APPROVED" } });

  it("gives the editable fields of a draft and why it has not been issued", async () => {
    const who = await seller();
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    await updateInvoiceDraft({
      taxInvoiceId: invoice.id,
      supplierKey: who.id,
      actorId: who.ownerId,
      patch: { supplyDate: new Date("2026-12-01T12:00:00+03:00"), notes: "Ring the bell", purchaseOrderRef: "PO-7" },
    });
    await db.taxInvoice.update({ where: { id: invoice.id }, data: { holdReason: "A product has no Arabic name" } });

    expect(await getInvoiceDetail(invoice.id, { supplierKey: who.id })).toMatchObject({
      orderId: placed.id,
      orderNumber: placed.orderNumber,
      locked: false,
      legacy: false,
      cancelled: false,
      correctionPending: false,
      holdReason: "A product has no Arabic name",
      draft: { supplyDate: "2026-12-01", notes: "Ring the bell", purchaseOrderRef: "PO-7", paymentTerms: null, buyerDetails: null },
      documents: [],
      canCreditByHand: false,
      remaining: null,
    });
  });

  it("lists the documents with what the authority said, and what is left to credit", async () => {
    const { request, original, detail } = await issuedInvoice();
    await db.zatcaDocument.update({
      where: { id: original.id },
      data: { response: { errors: [{ code: "XSD", message: "Example error" }] } },
    });
    const note = await issueCreditNote({ ...request, sourceId: "d-1", reason: "Price agreed", amount: "23.00" });

    const facts = await detail();

    expect(facts).toMatchObject({ locked: true, refundOwed: false, canCreditByHand: true, remaining: "92.00" });
    expect(facts.documents).toEqual([
      expect.objectContaining({ id: original.id, kind: "INVOICE", status: "PENDING", total: "115.00", voided: false, errors: [{ code: "XSD", message: "Example error" }] }),
      expect.objectContaining({ id: note.documentId, kind: "CREDIT_NOTE", total: "23.00", errors: [] }),
    ]);
  });

  it("offers no hand-made credit note while the system still owes one", async () => {
    const { who, placed, detail } = await issuedInvoice();
    const request = await openReturn(placed.id, who.id);
    expect(await detail()).toMatchObject({ canCreditByHand: false });
    await db.returnRequest.update({ where: { id: request.id }, data: { status: "REJECTED" } });
    expect(await detail()).toMatchObject({ canCreditByHand: true });

    await db.refund.create({
      data: { orderId: placed.id, amount: 11.5, netAmount: 10, vatAmount: 1.5, status: "COMPLETED" },
    });
    expect(await detail()).toMatchObject({ refundOwed: true, canCreditByHand: false });
  });

  it("offers no credit note or correction by hand on a cancelled order", async () => {
    const { placed, detail } = await issuedInvoice();
    await db.order.update({ where: { id: placed.id }, data: { status: "CANCELLED" } });

    expect(await detail()).toMatchObject({ cancelled: true, canCreditByHand: false });
  });

  it("says that the correction is waiting, and returns the note so it can be sent", async () => {
    const { request, detail } = await issuedInvoice();

    const { documentId } = await correctInvoice({ ...request, reason: "Wrong buyer" });

    const facts = await detail();
    expect(facts).toMatchObject({ locked: false, correctionPending: true, canCreditByHand: false });
    expect(facts.documents.map((document) => document.id)).toContain(documentId);
  });
});

run("who may submit a signed document", () => {
  it("refuses a revoked seller before claiming or sending its document", async () => {
    const { who, original } = await (async () => {
      allowTestUnits();
      const sellerRow = await seller();
      await unit(sellerRow.id);
      const placed = await order([{ seller: sellerRow, net: 100 }]);
      await pay(placed.id);
      const invoice = await invoiceOf(placed.id, sellerRow.id);
      const document = await issueStored({ taxInvoiceId: invoice.id, supplierKey: sellerRow.id, actorId: sellerRow.ownerId });
      return { who: sellerRow, original: document };
    })();
    await db.user.update({ where: { id: who.ownerId }, data: { status: "SUSPENDED" } });
    const caller = vi.fn();
    await expect(submitDocument(original.id, {
      actor: { actorId: who.ownerId, supplierKey: who.id },
      fetcher: caller,
    })).rejects.toThrow(/current seller authority/i);
    expect(caller).not.toHaveBeenCalled();
    await expect(db.zatcaDocument.findUniqueOrThrow({ where: { id: original.id } }))
      .resolves.toMatchObject({ status: "PENDING", attempts: 0 });
  });
});

run("the administrator's lists", () => {
  const everything = { page: 1, limit: 100_000 };
  const platformRows = async (orderId: string) =>
    (await listPlatformInvoices(everything)).rows.filter((row) => row.order.id === orderId);

  it("lists the platform's own invoices, late deemed-supplier rows included, and no seller's", async () => {
    const who = await seller();
    const deemed = await unregistered();
    const placed = await order([{ seller: who, net: 100 }, { seller: deemed, net: 50 }], { shipping: 20, company: true });
    await pay(placed.id);
    expect((await platformRows(placed.id)).map((row) => row.supplierKey)).toEqual([PLATFORM_SUPPLIER_KEY]);

    // A row the platform signs for a seller who stopped being able to after the order's platform row was signed.
    await db.taxInvoice.create({
      data: {
        orderId: placed.id, supplierKey: `${PLATFORM_SUPPLIER_KEY}:${who.id}`, sellerId: null, totalAmount: 1, vatAmount: 0,
        netAmount: 1, currency: "SAR", invoiceType: "STANDARD", buyerSnapshot: {}, sellerSnapshot: {},
      },
    });
    const rows = (await platformRows(placed.id)).sort((a, b) => (a.supplierKey! < b.supplierKey! ? -1 : 1));
    expect(rows.map((row) => row.supplierKey)).toEqual([PLATFORM_SUPPLIER_KEY, `${PLATFORM_SUPPLIER_KEY}:${who.id}`]);
    // Whose goods each row bills: from the lines of the platform's own row, from the key of a late one.
    const nameOf = async (id: string) => (await db.sellerProfile.findUniqueOrThrow({ where: { id } })).businessNameEn;
    expect(rows.map((row) => row.onBehalfOf.map((seller) => seller.businessNameEn))).toEqual([
      [await nameOf(deemed.id)],
      [await nameOf(who.id)],
    ]);
    const [first] = (await listPlatformInvoices({ page: 1, limit: 1 })).rows;
    expect(first).toBeDefined();
  });

  it("cannot issue, credit or correct a seller's invoice with the platform's key, before or after it is issued", async () => {
    allowTestUnits();
    const { order: placed, seller: who, invoice } = await draft();
    const asPlatform = { taxInvoiceId: invoice.id, supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId };
    const refused = async () => {
      const notFound = { code: "NOT_FOUND" };
      await expect(issueInvoice(asPlatform)).rejects.toMatchObject(notFound);
      await expect(updateInvoiceDraft({ ...asPlatform, patch: { notes: "x" } })).rejects.toMatchObject(notFound);
      await expect(issueCreditNote({ ...asPlatform, sourceId: "s", reason: "r" })).rejects.toMatchObject(notFound);
      await expect(correctInvoice({ ...asPlatform, reason: "r" })).rejects.toMatchObject(notFound);
      await expect(getInvoiceDetail(invoice.id, { supplierKey: PLATFORM_SUPPLIER_KEY })).rejects.toMatchObject(notFound);
    };
    await refused();
    await issueInvoice({ ...asPlatform, supplierKey: who.id, actorId: who.ownerId });
    await refused();
    expect(await documentsOf(placed.id)).toHaveLength(1);
  });

  it("lists what is waiting with its supplier's name, and leaves accepted documents to the full list", async () => {
    allowTestUnits();
    const { order: placed, seller: who, invoice } = await draft({ company: true });
    await updateInvoiceDraft({
      taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId,
      patch: {
        supplyDate: new Date("2026-12-01T09:00:00Z"),
        buyerDetails: {
          name: "شركة المشتري",
          vatNumber: "399999999800003",
          address: {
            street: "شارع المثال", buildingNumber: "3456", plotIdentification: "7890", district: "حي المثال",
            city: "جدة", postalZone: "23435", region: "مكة", countryCode: "SA",
          },
        },
      },
    });
    await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
    const mine = async (view: "open" | "all") =>
      (await listZatcaDocuments({ view, ...everything })).rows.filter((row) => row.orderNumber === placed.orderNumber);

    const [waiting] = await mine("open");
    expect(waiting).toMatchObject({
      status: "PENDING", voided: false, isTest: true, errors: [], supplierKey: who.id, taxInvoiceId: invoice.id,
      supplier: { nameEn: expect.any(String) },
    });

    await db.zatcaDocument.update({ where: { id: waiting!.id }, data: { status: "REPORTED" } });
    expect(await mine("open")).toEqual([]);
    expect(await mine("all")).toHaveLength(1);

  });

  it("shows why a document was refused, and tells a voided one from a refused one", async () => {
    allowTestUnits();
    const errors = [{ code: "BR-EXAMPLE", message: "Example refusal" }];
    const answered = async (response: object) => {
      const { order: placed, seller: who, invoice } = await draft();
      await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
      await db.zatcaDocument.updateMany({ where: { taxInvoiceId: invoice.id }, data: { status: "REJECTED", response } });
      return (await listZatcaDocuments({ view: "open", ...everything })).rows.filter((row) => row.orderNumber === placed.orderNumber);
    };
    expect(await answered({ errors })).toEqual([expect.objectContaining({ voided: false, errors })]);
    expect(await answered({ voided: true })).toEqual([expect.objectContaining({ voided: true, errors: [] })]);
  });

  it("counts simplified documents still unsent after 2, 12 and 20 hours, and past the deadline", async () => {
    const who = await seller();
    await unit(who.id, { environment: "PRODUCTION" });
    const placed = await order([{ seller: who, net: 100 }]);
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    const issuedAt = new Date();
    const later = (hours: number) => new Date(issuedAt.getTime() + hours * 3_600_000 + 60_000);
    const hours = [1, 2, 12, 20, 24];
    const before = await Promise.all(hours.map((after) => countUnsentSimplified(later(after))));
    await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
    const after = await Promise.all(hours.map((n) => countUnsentSimplified(later(n))));
    const added = after.map((count, index) => ({
      over2: count.over2 - before[index]!.over2,
      over12: count.over12 - before[index]!.over12,
      over20: count.over20 - before[index]!.over20,
      over24: count.over24 - before[index]!.over24,
    }));
    expect(added).toEqual([
      { over2: 0, over12: 0, over20: 0, over24: 0 },
      { over2: 1, over12: 0, over20: 0, over24: 0 },
      { over2: 1, over12: 1, over20: 0, over24: 0 },
      { over2: 1, over12: 1, over20: 1, over24: 0 },
      { over2: 1, over12: 1, over20: 1, over24: 1 },
    ]);
    // Sent, it is no longer waiting.
    await db.zatcaDocument.updateMany({ where: { taxInvoiceId: invoice.id }, data: { status: "REPORTED" } });
    expect((await countUnsentSimplified(later(24))).over2).toBe(before[4]!.over2);
  });

  it("names the sellers a platform document bills for", async () => {
    allowTestUnits();
    await unit(PLATFORM_SUPPLIER_KEY);
    const deemed = await unregistered();
    const placed = await order([{ seller: deemed, net: 50 }], { shipping: 20 });
    await pay(placed.id);
    const platform = await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY);
    if (!platform.issuedAt) {
      await issueInvoice({ taxInvoiceId: platform.id, supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId });
    }
    const [row] = (await listZatcaDocuments({ view: "all", ...everything })).rows.filter(
      (found) => found.orderNumber === placed.orderNumber,
    );
    const name = (await db.sellerProfile.findUniqueOrThrow({ where: { id: deemed.id } })).businessNameEn;
    expect(row!.onBehalfOf.map((seller) => seller.businessNameEn)).toEqual([name]);
  });

  it("puts what is waiting first, simplified ahead of the rest, however much was refused before it", async () => {
    allowTestUnits();
    const { seller: who, invoice } = await draft();
    const { documentId } = await issueInvoice({ taxInvoiceId: invoice.id, supplierKey: who.id, actorId: who.ownerId });
    const { id: _, ...signed } = await db.zatcaDocument.findUniqueOrThrow({ where: { id: documentId } });
    /** A row of the queue: the signed invoice again, under its own number, as old as asked. */
    const made = async (status: "PENDING" | "SUBMITTING" | "REJECTED", profile: "SIMPLIFIED" | "STANDARD", year: number) => {
      const tag = next();
      const copy = await db.zatcaDocument.create({
        data: {
          ...signed,
          model: signed.model as object,
          response: undefined,
          documentKey: `TEST:${tag}`,
          number: tag,
          uuid: tag,
          icv: signed.icv + year,
          status,
          profile,
          issuedAt: new Date(Date.UTC(year, 0, 1)),
        },
      });
      return copy.id;
    };
    const mine = [
      await made("REJECTED", "SIMPLIFIED", 1980),
      await made("REJECTED", "STANDARD", 1981),
      await made("PENDING", "STANDARD", 1982),
      await made("PENDING", "SIMPLIFIED", 1983),
      await made("SUBMITTING", "SIMPLIFIED", 1984),
    ];
    const open = (page: number, limit: number) => listZatcaDocuments({ view: "open", page, limit });

    const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
    try {
      // Other suites add documents to this database as they run, so the whole
      // queue is compared only across reads between which it did not move.
      await vi.waitFor(async () => {
        const { rows, total } = await open(1, 100_000);
        expect(rows.filter((row) => mine.includes(row.id)).map((row) => mine.indexOf(row.id))).toEqual([3, 4, 2, 0, 1]);
        // Page by page, over the point where the waiting ones end, the list is the same.
        const limit = Math.max(1, rows.filter((row) => row.status !== "REJECTED").length - 1);
        const paged = [...(await open(1, limit)).rows, ...(await open(2, limit)).rows];
        expect(ids(paged)).toEqual(ids(rows.slice(0, limit * 2)));
        expect(total).toBe(rows.length);
      }, { timeout: 30_000, interval: 250 });
      // The oldest of all, so these two lead the first page whatever else arrives.
      expect(ids((await open(1, 2)).rows)).toEqual([mine[3], mine[4]]);
    } finally {
      // Nothing is left waiting for another suite, or for the next run, to find.
      await db.zatcaDocument.updateMany({ where: { id: { in: mine.slice(2) } }, data: { status: "REPORTED" } });
    }
  });

  it("does not mark a profile as checked once it has changed since it was read", async () => {
    const who = await seller({ profile: { vatStatus: "NOT_REGISTERED", vatNumber: null } });
    const seen = (await profileOf(who.id)).updatedAt;
    await saveTaxProfile(who.id, completeProfile, who.ownerId);

    await expect(verifyTaxProfile(who.id, adminId, seen)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await profileOf(who.id)).verifiedAt).toBeNull();

    await verifyTaxProfile(who.id, adminId, (await profileOf(who.id)).updatedAt);
    expect((await profileOf(who.id)).verifiedAt).toBeInstanceOf(Date);
  });

  it("lists sellers' tax profiles, the unchecked ones first, and not the platform's", async () => {
    const checked = await unregistered();
    const waiting = await seller({ profile: { vatStatus: "NOT_REGISTERED", vatNumber: null } });
    const { rows, total } = await listSellerTaxProfiles(everything);
    expect(total).toBe(rows.length);
    expect(rows.some((row) => row.profile.supplierKey === PLATFORM_SUPPLIER_KEY)).toBe(false);
    const at = (id: string) => rows.findIndex((row) => row.profile.supplierKey === id);
    expect(at(waiting.id)).toBeLessThan(at(checked.id));
    expect(rows[at(waiting.id)]).toMatchObject({ issues: [], seller: { businessNameEn: expect.any(String) } });
  });
});

run("an administrator's calls and sellers' documents", () => {
  const platform = () => ({ supplierKey: PLATFORM_SUPPLIER_KEY, actorId: adminId });

  /** A paid order with a seller's goods and a delivery fee: one invoice from each supplier. */
  async function twoSuppliers(profile: Partial<TaxProfileInput> = {}, options: { issuePlatform?: boolean } = {}) {
    allowTestUnits();
    await unit(PLATFORM_SUPPLIER_KEY);
    const who = await seller({ profile });
    await unit(who.id);
    const placed = await order([{ seller: who, net: 100 }], { shipping: 20 });
    const { autoIssueSimplified } = await profileOf(PLATFORM_SUPPLIER_KEY);
    await setProfile(PLATFORM_SUPPLIER_KEY, { autoIssueSimplified: false });
    await pay(placed.id);
    await setProfile(PLATFORM_SUPPLIER_KEY, { autoIssueSimplified });
    const theirs = await invoiceOf(placed.id, who.id);
    await issueInvoice({ taxInvoiceId: theirs.id, supplierKey: who.id, actorId: who.ownerId });
    const ours = await invoiceOf(placed.id, PLATFORM_SUPPLIER_KEY);
    if (options.issuePlatform !== false) await issueInvoice({ taxInvoiceId: ours.id, ...platform() });
    /** What a seller has: the documents and the reason shown on its invoice. */
    const sellers = async () => ({
      documents: (await db.zatcaDocument.findMany({ where: { taxInvoiceId: theirs.id }, orderBy: { icv: "asc" } })).map(
        (document) => [document.id, document.status],
      ),
      holdReason: (await invoiceOf(placed.id, who.id)).holdReason,
    });
    return { who, placed, theirs, ours, sellers };
  }

  const refuseNotes = (orderId: string) =>
    db.zatcaDocument.updateMany({ where: { typeCode: "381", taxInvoice: { orderId } }, data: { status: "REJECTED" } });
  const cancel = (orderId: string) => db.order.update({ where: { id: orderId }, data: { status: "CANCELLED" } });

  it("credits only the platform's own invoices, leaving a seller's refused note and its reason", async () => {
    const { placed, ours, sellers } = await twoSuppliers();
    await cancel(placed.id);
    await reconcileCreditNotes(placed.id);
    await refuseNotes(placed.id);
    await db.taxInvoice.updateMany({ where: { orderId: placed.id }, data: { holdReason: "A credit note could not be issued: refused" } });
    const before = await sellers();

    const made = await reconcileCreditNotes(placed.id, platform(), { ownOnly: true, retry: true });

    expect(made).toHaveLength(1);
    expect((await db.zatcaDocument.findUniqueOrThrow({ where: { id: made[0]! } })).taxInvoiceId).toBe(ours.id);
    expect(await sellers()).toEqual(before);
  });

  it("writes no consent reason on the invoice of a seller who has not accepted", async () => {
    const { placed, sellers } = await twoSuppliers({ thirdPartyAccepted: false });
    await cancel(placed.id);
    const before = await sellers();

    expect(await reconcileCreditNotes(placed.id, platform(), { ownOnly: true })).toHaveLength(1);
    expect(await sellers()).toEqual(before);
  });

  it("holds only the platform's invoice for a refund no invoice can be picked for", async () => {
    const { placed, ours, sellers } = await twoSuppliers();
    const made = await db.refund.create({
      data: { orderId: placed.id, amount: 11.5, netAmount: 10, vatAmount: 1.5, status: "COMPLETED" },
    });
    const before = await sellers();

    await quietly(() => reconcileCreditNotes(placed.id, platform(), { ownOnly: true }));

    expect(await sellers()).toEqual(before);
    expect((await db.taxInvoice.findUniqueOrThrow({ where: { id: ours.id } })).holdReason).toContain(made.id);
  });

  it("issues the platform's invoice without touching the order's other credit notes", async () => {
    const { who, placed, ours, sellers } = await twoSuppliers({}, { issuePlatform: false });
    await refund(placed.id, who, placed.items[0]!.id);
    await refuseNotes(placed.id);
    const before = await sellers();
    expect(before.documents).toHaveLength(2);

    await issueInvoice({ taxInvoiceId: ours.id, ...platform() });

    expect(await sellers()).toEqual(before);
  });
});

run("orders whose drafts could not be created", () => {
  const awaiting = async () => (await listOrdersAwaitingInvoice(100_000)).rows.map((row) => row.orderId);
  const sweep = (who: Seller, options: { limit?: number; deadline?: number } = {}) =>
    submitDueDocuments(options.limit ?? 50, { supplierKeys: [who.id], deadline: options.deadline });

  /** A paid order whose drafting failed: two lines too large to add up on an invoice. */
  async function undrafted(who: Seller) {
    const placed = await order([
      { seller: who, net: 100 },
      { seller: who, net: 100 },
    ]);
    await db.orderItem.updateMany({ where: { orderId: placed.id }, data: { total: 9_000_000_000 } });
    await quietly(() => pay(placed.id));
    expect(await invoicesOf(placed.id)).toEqual([]);
    /** Takes the fault away, as a passing one goes by itself. */
    const repair = async () => {
      for (const item of placed.items) await db.orderItem.update({ where: { id: item.id }, data: { total: item.total } });
    };
    return { ...placed, repair };
  }

  it("drafts it on the next scheduled run, and issues it as it would have at payment", async () => {
    allowTestUnits();
    const who = await seller({ profile: { autoIssueSimplified: true } });
    await unit(who.id);
    const placed = await undrafted(who);
    expect(await awaiting()).toContain(placed.id);

    await placed.repair();
    await sweep(who);

    expect(await invoicesOf(placed.id)).toHaveLength(1);
    expect(await documentsOf(placed.id)).toHaveLength(1);
    expect(await awaiting()).not.toContain(placed.id);
  });

  it("lists one that still fails, and it does not keep the others from their turn", async () => {
    const who = await seller();
    const stuck = await undrafted(who);
    const next_ = await undrafted(who);
    await next_.repair();

    for (let day = 0; day < 2; day++) await quietly(() => sweep(who, { limit: 1 }));

    expect(await invoicesOf(next_.id)).toHaveLength(1);
    expect(await invoicesOf(stuck.id)).toEqual([]);
    const listed = await listOrdersAwaitingInvoice(100_000);
    const row = listed.rows.find((entry) => entry.orderId === stuck.id)!;
    expect(row).toMatchObject({ orderNumber: stuck.orderNumber });
    expect(row.lastTriedAt).toBeInstanceOf(Date);
    expect(listed.total).toBe(listed.rows.length);
  });

  it("leaves alone a cancelled order, and a paid one that never had its drafting recorded as failed", async () => {
    const who = await seller();
    const cancelled = await undrafted(who);
    await cancelled.repair();
    await db.order.update({ where: { id: cancelled.id }, data: { status: "CANCELLED" } });
    // As history, or seeded data, would look: paid, and never through a payment here.
    const history = await order([{ seller: who, net: 100 }]);
    await db.order.update({ where: { id: history.id }, data: { paymentStatus: "PAID" } });

    await sweep(who);

    expect(await invoicesOf(cancelled.id)).toEqual([]);
    expect(await invoicesOf(history.id)).toEqual([]);
    const listed = await awaiting();
    expect(listed).not.toContain(cancelled.id);
    expect(listed).not.toContain(history.id);
  });

  it("drafts none once the run's deadline has passed", async () => {
    const who = await seller();
    const placed = await undrafted(who);
    await placed.repair();

    await sweep(who, { deadline: Date.now() - 1 });

    expect(await invoicesOf(placed.id)).toEqual([]);
    expect(await awaiting()).toContain(placed.id);
  });

  it("does not keep a payment whose missing draft could not be recorded either", async () => {
    const who = await seller();
    const placed = await order([
      { seller: who, net: 100 },
      { seller: who, net: 100 },
    ]);
    await db.orderItem.updateMany({ where: { orderId: placed.id }, data: { total: 9_000_000_000 } });
    const name = `test_owed_${randomBytes(6).toString("hex")}`;
    await db.$executeRawUnsafe(
      `CREATE FUNCTION ${name}() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'test: cannot record'; END $$ LANGUAGE plpgsql`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER ${name} BEFORE INSERT ON "ZatcaOwedDraft" FOR EACH ROW WHEN (NEW."orderId" = '${placed.id}') EXECUTE FUNCTION ${name}()`,
    );
    try {
      await expect(quietly(() => pay(placed.id))).rejects.toThrow();
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER ${name} ON "ZatcaOwedDraft"`);
      await db.$executeRawUnsafe(`DROP FUNCTION ${name}()`);
    }
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.id } })).paymentStatus).not.toBe("PAID");
  });
});

/** Two sellers' goods on one order, each seller with its own unit. */
async function sharedOrder(options: { quantity?: number; net?: number } = {}) {
  allowTestUnits();
  const sellers = [await seller(), await seller()] as const;
  for (const who of sellers) await unit(who.id);
  const placed = await order(sellers.map((who) => ({ seller: who, net: options.net ?? 100, quantity: options.quantity })));
  await pay(placed.id);
  const item = (who: Seller) => placed.items.find((row) => row.sellerId === who.id)!.id;
  const person = (who: Seller) => ({ supplierKey: who.id, actorId: who.ownerId });
  const issue = async (who: Seller) =>
    issueInvoice({ taxInvoiceId: (await invoiceOf(placed.id, who.id)).id, ...person(who) });
  return { a: sellers[0], b: sellers[1], placed, item, person, issue };
}

/** A completed refund of part of one line, recorded without the workflow that credits it. */
async function recordRefund(orderId: string, who: Seller, orderItemId: string) {
  const returned = await db.returnRequest.create({
    data: {
      returnNumber: next(),
      orderId,
      sellerId: who.id,
      reason: "Damaged",
      status: "REFUNDED",
      refundAmount: 23,
      items: { create: [{ orderItemId, quantity: 1, netAmount: 20, vatAmount: 3, grossAmount: 23 }] },
    },
  });
  await db.refund.create({
    data: { orderId, returnRequestId: returned.id, amount: 23, netAmount: 20, vatAmount: 3, status: "COMPLETED" },
  });
}

run("a credit note the authority refused", () => {
  it("is signed again only when its own supplier retries, while others' notes are still made", async () => {
    const { a, b, placed, item, person, issue } = await sharedOrder({ quantity: 3, net: 300 });
    await issue(b);
    await refund(placed.id, b, item(b));
    await db.zatcaDocument.updateMany({ where: { supplierKey: b.id, typeCode: "381" }, data: { status: "REJECTED" } });
    const reason = "A credit note could not be issued: the tax authority rejected credit note X: BR-55";
    await db.taxInvoice.updateMany({ where: { orderId: placed.id, supplierKey: b.id }, data: { holdReason: reason } });
    const theirs = async () => ({
      notes: await db.zatcaDocument.count({ where: { supplierKey: b.id, typeCode: "381" } }),
      holdReason: (await invoiceOf(placed.id, b.id)).holdReason,
    });
    const refused = { notes: 1, holdReason: reason };

    // Another seller issues its invoice, then retries, then refunds its own line.
    await issue(a);
    expect(await theirs()).toEqual(refused);
    await reconcileCreditNotes(placed.id, person(a), { retry: true });
    expect(await theirs()).toEqual(refused);
    await refund(placed.id, a, item(a));
    expect(await theirs()).toEqual(refused);
    expect(await db.zatcaDocument.count({ where: { supplierKey: a.id, typeCode: "381" } })).toBe(1);
    // The refused seller's consent, and the scheduled run, are not a retry either.
    await reconcileSellerCreditNotes(b.id);
    await submitDueDocuments(50, { supplierKeys: [a.id, b.id] });
    expect(await theirs()).toEqual(refused);

    // A note now due to the refused seller is still made by another's action; the refusal stays shown.
    await recordRefund(placed.id, b, item(b));
    await reconcileCreditNotes(placed.id, person(a), { retry: true });
    expect(await theirs()).toEqual({ notes: 2, holdReason: reason });

    await reconcileCreditNotes(placed.id, person(b), { retry: true });
    expect(await theirs()).toEqual({ notes: 3, holdReason: null });
  });
});

run("the record of an issued invoice", () => {
  it("holds the VAT and totals that were signed, not those the draft added up", async () => {
    allowTestUnits();
    const who = await seller();
    await unit(who.id);
    const lines = [1, 2, 3].map(() => ({ seller: who, net: 0.1 }));
    const placed = await order(lines, { lineTotals: [0.12, 0.12, 0.12], total: 0.36 });
    await db.order.update({ where: { id: placed.id }, data: { subtotal: 0.3, vatAmount: 0.06, goodsVatAmount: 0.06 } });
    await pay(placed.id);
    const draft = await invoiceOf(placed.id, who.id);
    expect(draft.vatAmount.toFixed(2)).toBe("0.06");

    await issueInvoice({ taxInvoiceId: draft.id, supplierKey: who.id, actorId: who.ownerId });

    const [document] = await documentsOf(placed.id);
    const issued = await invoiceOf(placed.id, who.id);
    expect(document!.vatAmount.toFixed(2)).toBe("0.05");
    expect([issued.netAmount, issued.vatAmount, issued.totalAmount].map((amount) => amount.toFixed(2))).toEqual(
      [document!.netAmount, document!.vatAmount, document!.totalAmount].map((amount) => amount.toFixed(2)),
    );
  });
});

run("the orders the missed-note sweep picks", () => {
  const goodwill = { reason: "Goodwill", amount: "115.00", sourceId: "goodwill" };

  it("picks an order owed a note, and not one whose invoice is already fully credited", async () => {
    allowTestUnits();
    const owed = await draft();
    const full = await draft();
    for (const one of [owed, full]) {
      await issueInvoice({ taxInvoiceId: one.invoice.id, supplierKey: one.seller.id, actorId: one.seller.ownerId });
    }
    await issueCreditNote({ taxInvoiceId: full.invoice.id, supplierKey: full.seller.id, actorId: full.seller.ownerId, ...goodwill });
    for (const one of [owed, full]) {
      await db.refund.create({ data: { orderId: one.order.id, amount: 23, netAmount: 20, vatAmount: 3, status: "COMPLETED" } });
    }

    const scope = [owed.seller.id, full.seller.id];
    expect(await ordersOwedNotes(10, scope)).toEqual([owed.order.id]);
    // Nor once the order is cancelled.
    await db.order.update({ where: { id: full.order.id }, data: { status: "CANCELLED" } });
    expect(await ordersOwedNotes(10, scope)).toEqual([owed.order.id]);
  });

  it("judges a refund by the invoice it falls to, not by another one on the order", async () => {
    const { a, b, placed, item, person, issue } = await sharedOrder();
    await issue(a);
    await issue(b);
    await issueCreditNote({ taxInvoiceId: (await invoiceOf(placed.id, b.id)).id, ...person(b), ...goodwill });
    await recordRefund(placed.id, b, item(b));

    expect(await ordersOwedNotes(10, [a.id, b.id])).toEqual([]);
    await recordRefund(placed.id, a, item(a));
    expect(await ordersOwedNotes(10, [a.id, b.id])).toEqual([placed.id]);
  });

  it("still picks a refund no invoice can be matched to, so that it is held", async () => {
    const { a, b, placed, issue } = await sharedOrder();
    await issue(a);
    await issue(b);
    await db.refund.create({ data: { orderId: placed.id, amount: 23, netAmount: 20, vatAmount: 3, status: "COMPLETED" } });

    expect(await ordersOwedNotes(10, [a.id, b.id])).toEqual([placed.id]);
  });
});

run("a company buyer's English name", () => {
  const crn = (value: string) => ({ id: { scheme: "CRN", value } });

  it.each([
    ["the account's VAT number and CR number", (cr: string, vat: string) => ({ vatNumber: vat, ...crn(cr) }), "Example Holding"],
    ["no number", () => ({}), "Example Holding"],
    ["another VAT number", () => ({ vatNumber: "399999999700003" }), null],
    ["another CR number", () => crn("1010888888"), null],
  ])("is kept only if the saved details differ in nothing the account says: %s", async (_, saved, nameEn) => {
    const who = await seller();
    // One company per CR and VAT number, and earlier runs leave theirs behind.
    const digits = String(randomInt(1e8)).padStart(8, "0");
    const [cr, vat] = [`10${digits}`, `300000${digits}3`];
    const company = await db.company.create({
      data: {
        nameEn: "Example Holding",
        nameAr: "الشركة القابضة",
        vatNumber: vat,
        crNumber: cr,
        industry: "OTHER",
        size: "SMALL",
        country: "SA",
        city: "Jeddah",
      },
    });
    const placed = await order([{ seller: who, net: 100 }], { company: true });
    await db.order.update({ where: { id: placed.id }, data: { companyId: company.id } });
    await pay(placed.id);
    const invoice = await invoiceOf(placed.id, who.id);
    await updateInvoiceDraft({
      taxInvoiceId: invoice.id,
      supplierKey: who.id,
      actorId: who.ownerId,
      patch: { buyerDetails: { name: "الشركة القابضة", ...saved(cr, vat) } as ZatcaParty },
    });

    expect((await getInvoiceView(invoice.id, { supplierKey: who.id })).buyer).toMatchObject({ nameEn });
  });
});
