/**
 * Onboarding a signing unit and sending its documents, against a real database
 * and a fake ZATCA: every answer is made here and nothing reaches a network. The
 * fake issues certificates for whatever CSR it is sent, with a throwaway CA.
 * Issued documents can never be deleted, so nothing is cleaned up: run it
 * against a throwaway database. All names and numbers are invented.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "../index";
import { finalizeInternalOrderPayment } from "../services/payments";
import { setReturnStatus } from "../services/workflow";
import {
  AUTO_FAILED,
  getInvoiceView,
  correctInvoice,
  issueCreditNote,
  issueInvoice,
  reconcileCreditNotes,
  updateInvoiceDraft,
} from "../services/zatca-issuance";
import { disconnectUnit, getOnboardingState, resumeOnboarding, startOnboarding } from "../services/zatca-onboarding";
import { saveTaxProfile, type TaxProfileInput } from "../services/zatca-profile";
import { sendUnsent, submitDocument, submitDueDocuments } from "../services/zatca-submission";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { FIRST_PREVIOUS_HASH } from "../zatca/model";
import { verifySignedXml } from "../zatca/sign";

const run = integrationSuite();
const base = `onboard-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const VAT_NUMBER = "399999999900003";
const OTP = "482913";
let seq = 0;
const next = () => `${base}-${seq++}`;

let directory = "";
let buyerId = "";
let companyId = "";
let adminId = "";
let categoryId = "";

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  process.env.PII_ENCRYPTION_KEYS = JSON.stringify({ test: randomBytes(32).toString("base64") });
  process.env.PII_ENCRYPTION_ACTIVE_KEY_ID = "test";
  process.env.ZATCA_ALLOW_TEST_ISSUING = "1";

  directory = mkdtempSync(join(tmpdir(), "zatca-onboard-"));
  openssl("ecparam", "-name", "secp256k1", "-genkey", "-noout", "-out", "ca.key");
  openssl(
    ...["req", "-new", "-x509", "-sha256", "-key", "ca.key", "-days", "2"],
    ...["-subj", "/DC=local/DC=example/CN=Test Issuing CA", "-out", "ca.cer"],
  );

  adminId = await user("ADMIN");
  buyerId = await user("CONSUMER");
  const company = await db.company.create({
    data: { nameEn: "Example Buyer", nameAr: "شركة المشتري", industry: "OTHER", size: "SMALL", country: "SA", city: "Jeddah" },
  });
  companyId = company.id;
  categoryId = (await db.category.create({ data: { nameEn: base, nameAr: base, slug: base } })).id;
});

/** Payments and refunds send with the global fetch: nothing here may reach a network. */
const offline = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
beforeEach(() => vi.stubGlobal("fetch", offline));

afterAll(async () => {
  vi.unstubAllGlobals();
  delete process.env.ZATCA_ALLOW_TEST_ISSUING;
  if (directory) rmSync(directory, { recursive: true, force: true });
  await db.$disconnect();
});

const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: directory, stdio: "pipe" });

/** A certificate for the CSR's public key, as ZATCA would return it: base64 of the base64 DER. */
function issueToken(csrPem: string, days: number): string {
  const name = `csr-${seq++}`;
  writeFileSync(join(directory, `${name}.csr`), csrPem);
  openssl(
    ...["x509", "-req", "-in", `${name}.csr`, "-CA", "ca.cer", "-CAkey", "ca.key"],
    ...["-set_serial", String(1000 + seq++), "-days", String(days), "-sha256", "-outform", "DER", "-out", `${name}.der`],
  );
  return Buffer.from(readFileSync(join(directory, `${name}.der`)).toString("base64")).toString("base64");
}

type Answer = { status: number; body: unknown; headers?: Record<string, string> };
type Sent = { path: string; headers: Record<string, string>; body: Record<string, string> };
type Handler = (call: Sent, count: number) => Answer | undefined | Promise<Answer | undefined>;

const PASS = { infoMessages: [], warningMessages: [], errorMessages: [], status: "PASS" };
const accepted: Record<string, (call: Sent) => Answer> = {
  "/compliance/invoices": () => ({ status: 200, body: { validationResults: PASS, reportingStatus: "REPORTED" } }),
  "/invoices/reporting/single": () => ({ status: 200, body: { validationResults: PASS, reportingStatus: "REPORTED" } }),
  "/invoices/clearance/single": (call) => ({
    status: 200,
    body: { validationResults: PASS, clearanceStatus: "CLEARED", clearedInvoice: call.body.invoice },
  }),
};
const rejection = (code: string): Answer => ({
  status: 400,
  body: { validationResults: { ...PASS, errorMessages: [{ code, message: "Refused" }], status: "ERROR" } },
});

/** A fake ZATCA. `override` answers first; anything it leaves alone is accepted. */
function fakeZatca(override: Handler = () => undefined, options: { days?: number } = {}) {
  const calls: Sent[] = [];
  const requests = new Map<string, string>();
  const secrets: string[] = [];
  const counts = new Map<string, number>();
  const csid = (csrPem: string) => {
    const token = issueToken(csrPem, options.days ?? 365);
    const secret = `secret-${randomBytes(12).toString("hex")}`;
    requests.set(token, csrPem);
    secrets.push(secret, token);
    return { status: 200, body: { requestID: 1234567890123, dispositionMessage: "ISSUED", binarySecurityToken: token, secret } };
  };
  const fetcher = (async (url: unknown, init: RequestInit) => {
    const path = new URL(String(url)).pathname.replace(/^\/e-invoicing\/[^/]+/, "");
    const call: Sent = { path, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
    calls.push(call);
    const count = (counts.get(path) ?? 0) + 1;
    counts.set(path, count);
    let answer = await override(call, count);
    if (!answer && path === "/compliance") answer = csid(Buffer.from(call.body.csr!, "base64").toString("utf8"));
    if (!answer && path === "/production/csids") {
      const token = Buffer.from(call.headers.Authorization!.slice(6), "base64").toString("utf8").split(":")[0]!;
      answer = csid(requests.get(token)!);
    }
    answer ??= accepted[path]!(call);
    const body = typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body);
    return new Response(body, { status: answer.status, headers: answer.headers });
  }) as typeof fetch;
  return { fetcher, calls, secrets, paths: () => calls.map((call) => call.path) };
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

/** A registered seller with one product, its tax profile complete. */
async function seller(profile: Partial<TaxProfileInput> | null = {}) {
  const tag = next();
  const ownerId = await user("SELLER_OWNER");
  const row = await db.sellerProfile.create({
    data: { userId: ownerId, businessNameEn: tag, crNumber: tag, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" },
  });
  const product = await db.product.create({
    data: { sellerId: row.id, categoryId, sku: tag, slug: tag, nameEn: "Cable", nameAr: "كابل", status: "ACTIVE" },
  });
  if (profile) {
    await saveTaxProfile(row.id, { ...completeProfile, autoIssueSimplified: false, thirdPartyAccepted: true, ...profile }, ownerId);
  }
  return { id: row.id, ownerId, productId: product.id };
}
type Seller = Awaited<ReturnType<typeof seller>>;

type Environment = "SANDBOX" | "SIMULATION";

const connect = (who: Seller, zatca = fakeZatca(), environment: Environment = "SIMULATION", replaceActive = false) =>
  startOnboarding(
    { supplierKey: who.id, environment, otp: OTP, actorId: who.ownerId, replaceActive },
    { fetcher: zatca.fetcher },
  );

/** A seller with an active unit. */
async function connected(environment: Environment = "SIMULATION", profile: Partial<TaxProfileInput> = {}) {
  const who = await seller(profile);
  const zatca = fakeZatca();
  const state = await connect(who, zatca, environment);
  expect(state.status).toBe("ACTIVE");
  return { ...who, credentials: zatca };
}

const unitOf = (supplierKey: string, environment: Environment = "SIMULATION") =>
  db.zatcaUnit.findUniqueOrThrow({ where: { supplierKey_environment: { supplierKey, environment } } });

/** A paid order with one line of 100 SAR before VAT. */
async function paidOrder(who: Seller, options: { company?: boolean; unpaid?: boolean; country?: string } = {}) {
  const placed = await db.order.create({
    data: {
      orderNumber: next(),
      userId: buyerId,
      companyId: options.company ? companyId : null,
      type: options.company ? "B2B" : "B2C",
      status: "PENDING_PAYMENT",
      currency: "SAR",
      subtotal: 100,
      vatAmount: 15,
      goodsVatAmount: 15,
      shippingVatAmount: 0,
      shippingAmount: 0,
      total: 115,
      paymentMethod: "MOCK",
      shippingAddress: { line1: "Example Street", city: "Riyadh", country: options.country ?? "SA" },
      items: {
        create: [
          {
            productId: who.productId,
            sellerId: who.id,
            sku: "sku-0",
            nameEn: "Cable",
            nameAr: "كابل",
            quantity: 1,
            unitPrice: 100,
            vatRate: 15,
            vatAmount: 15,
            total: 115,
          },
        ],
      },
    },
    include: { items: true },
  });
  if (!options.unpaid) await pay(placed.id);
  return placed;
}
const pay = (orderId: string) => finalizeInternalOrderPayment({ orderId, method: "MOCK", pilotMockAllowed: true, actorId: buyerId });

const invoiceOf = (orderId: string) => db.taxInvoice.findFirstOrThrow({ where: { orderId } });
const documentsOf = (orderId: string) =>
  db.zatcaDocument.findMany({ where: { taxInvoice: { orderId } }, orderBy: { icv: "asc" } });
const documentOf = (id: string) => db.zatcaDocument.findUniqueOrThrow({ where: { id } });
const request = (who: Seller, taxInvoiceId: string) => ({ taxInvoiceId, supplierKey: who.id, actorId: who.ownerId });

const BUYER = {
  name: "شركة المشتري",
  vatNumber: VAT_NUMBER,
  address: {
    street: "شارع المشتري",
    buildingNumber: "4321",
    plotIdentification: "8765",
    district: "حي المشتري",
    city: "جدة",
    postalZone: "23456",
    region: "مكة المكرمة",
    countryCode: "SA",
  },
};

/** An issued, unsent invoice: simplified, or standard for a company order. */
async function issued(who: Seller, options: { company?: boolean } = {}) {
  const order = await paidOrder(who, options);
  const invoice = await invoiceOf(order.id);
  if (options.company) {
    await updateInvoiceDraft({ ...request(who, invoice.id), patch: { buyerDetails: BUYER, supplyDate: new Date() } });
  }
  const { documentId } = await issueInvoice(request(who, invoice.id));
  return { order, invoice, documentId };
}

async function refund(orderId: string, who: Seller, itemId: string) {
  const made = await db.returnRequest.create({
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
  await setReturnStatus({ returnId: made.id, status: "REFUNDED", actorId: adminId, refundReference: next() });
}

const send = (documentId: string, zatca = fakeZatca()) => submitDocument(documentId, { fetcher: zatca.fetcher });
const sweep = (who: Seller, zatca = fakeZatca()) =>
  submitDueDocuments(100, { fetcher: zatca.fetcher, supplierKeys: [who.id] });
const xmlOf = (call: Sent) => Buffer.from(call.body.invoice!, "base64").toString("utf8");
const quietly = async <T>(work: () => Promise<T>): Promise<T> => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    return await work();
  } finally {
    quiet.mockRestore();
  }
};

/** Everything stored about a supplier's unit: its row and its audit trail. */
async function stored(supplierKey: string) {
  const units = await db.zatcaUnit.findMany({ where: { supplierKey }, include: { documents: true } });
  const audits = await db.auditLog.findMany({
    where: { OR: [{ sellerId: supplierKey }, { entityId: { in: units.map((unit) => unit.id) } }] },
  });
  return JSON.stringify({ units, audits });
}

run("onboarding", () => {
  it("takes a unit from an OTP to active through the six compliance documents", async () => {
    const who = await seller();
    expect((await getOnboardingState(who.id, "SIMULATION")).status).toBe("PROFILE_COMPLETE");

    const logs: unknown[] = [];
    const spies = (["log", "warn", "error", "info"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => void logs.push(args)),
    );
    const zatca = fakeZatca();
    const state = await connect(who, zatca);
    spies.forEach((spy) => spy.mockRestore());

    expect(zatca.paths()).toEqual(["/compliance", ...Array(6).fill("/compliance/invoices"), "/production/csids"]);
    expect(zatca.calls[0]!.headers.OTP).toBe(OTP);
    expect(zatca.calls.slice(1).every((call) => call.headers.OTP === undefined)).toBe(true);

    const samples = zatca.calls.slice(1, 7).map(xmlOf);
    const kinds = samples.map((xml) => [
      /<cbc:InvoiceTypeCode name="(\d\d)\d+">(\d+)</.exec(xml)!.slice(1).join(" "),
    ]);
    expect(kinds.map(String).sort()).toEqual(["01 381", "01 383", "01 388", "02 381", "02 383", "02 388"]);
    const checked = samples.map((xml) => verifySignedXml(xml));
    expect(checked.every((result) => result.ok)).toBe(true);
    // Their own chain: it starts at the initial value and each one points at the one before.
    const previous = samples.map((xml) => /<cbc:ID>PIH<\/cbc:ID>[\s\S]*?<cbc:EmbeddedDocumentBinaryObject[^>]*>([^<]+)</.exec(xml)![1]);
    expect(previous).toEqual([FIRST_PREVIOUS_HASH, ...zatca.calls.slice(1, 6).map((call) => call.body.invoiceHash)]);

    expect(state).toMatchObject({ status: "ACTIVE", profileIssues: [], checks: [] });
    expect(state.unit).toMatchObject({ environment: "SIMULATION", lastError: null });
    expect(state.unit!.certificateExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(state.unit!.activatedAt).toBeInstanceOf(Date);

    const unit = await unitOf(who.id);
    expect(unit).toMatchObject({ status: "ACTIVE", vatNumber: VAT_NUMBER, lastIcv: 0, lastHash: null });
    expect(unit.certificate).toBe(Buffer.from(zatca.secrets.at(-1)!, "base64").toString("utf8"));
    const everything = (await stored(who.id)) + JSON.stringify(state) + JSON.stringify(logs);
    for (const secret of [OTP, ...zatca.secrets]) expect(everything).not.toContain(secret);
    expect(JSON.stringify(state)).not.toContain(unit.sealedKey);
    const actions = await db.auditLog.findMany({ where: { entityType: "ZatcaUnit", entityId: unit.id } });
    expect(actions.map((row) => row.action)).toContain("ACTIVATE");
    expect(actions.length).toBeGreaterThanOrEqual(3);
  });

  it("blocks a supplier whose profile cannot name it, before anything is sent", async () => {
    const zatca = fakeZatca();
    const missing = await seller(null);
    const unregistered = await seller({ vatStatus: "NOT_REGISTERED", vatNumber: null });
    for (const who of [missing, unregistered]) {
      expect((await getOnboardingState(who.id, "SIMULATION")).status).toBe("NOT_STARTED");
      await expect(connect(who, zatca)).rejects.toMatchObject({ code: "NOT_READY" });
    }
    const group = await seller({ vatNumber: "399999999910003" });
    await expect(connect(group, zatca)).rejects.toMatchObject({
      code: "NOT_READY",
      issues: [expect.objectContaining({ field: "branchName" })],
    });
    expect(zatca.calls).toEqual([]);
  });

  it("accepts a legal name longer than the certificate request allows", async () => {
    const who = await seller({ legalNameEn: "Example Supplier Trading Company ".repeat(4).trim() });
    expect((await connect(who)).status).toBe("ACTIVE");
  });

  it("stops at a failed check and finishes without an OTP once it passes", async () => {
    const who = await seller();
    const failing = fakeZatca((call, count) =>
      call.path === "/compliance/invoices" && count === 3 ? rejection("BR-KSA-37") : undefined,
    );
    const stopped = await connect(who, failing);
    expect(stopped.status).toBe("COMPLIANCE_ISSUED");
    expect(stopped.checks).toEqual([{ code: "BR-KSA-37", message: expect.stringContaining("Refused") }]);
    expect(stopped.unit!.lastError).toContain("BR-KSA-37");
    expect(failing.calls.filter((call) => call.path === "/compliance/invoices")).toHaveLength(3);
    expect(failing.paths()).not.toContain("/production/csids");
    expect((await getOnboardingState(who.id, "SIMULATION")).checks).toEqual(stopped.checks);

    // The same compliance CSID, so no new OTP and no /compliance call.
    const zatca = fakeZatca((call) =>
      call.path === "/production/csids" ? { status: 500, body: "down" } : undefined,
    );
    const halfway = await resumeOnboarding(
      { supplierKey: who.id, environment: "SIMULATION", actorId: who.ownerId },
      { fetcher: zatca.fetcher },
    );
    expect(halfway).toMatchObject({ status: "COMPLIANCE_PASSED", checks: [] });
    expect(halfway.unit!.lastError).toBeTruthy();
    expect(zatca.paths()).not.toContain("/compliance");

    const last = fakeZatca((call) =>
      call.path === "/production/csids"
        ? { status: 200, body: { requestID: 2, dispositionMessage: "ISSUED", binarySecurityToken: failing.secrets[1], secret: "s" } }
        : undefined,
    );
    const done = await resumeOnboarding(
      { supplierKey: who.id, environment: "SIMULATION", actorId: who.ownerId },
      { fetcher: last.fetcher },
    );
    expect(done).toMatchObject({ status: "ACTIVE", checks: [] });
    expect(last.paths()).toEqual(["/production/csids"]);
  });

  it("keeps a working unit when a replacement's OTP is refused, and asks before replacing one", async () => {
    const who = await connected();
    const before = await unitOf(who.id);
    await expect(connect(who)).rejects.toMatchObject({ code: "CONFLICT" });

    const refusing = fakeZatca((call) =>
      call.path === "/compliance" ? { status: 400, body: { code: "Invalid-OTP", message: `${OTP} is wrong` } } : undefined,
    );
    const state = await connect(who, refusing, "SIMULATION", true);
    expect(state.status).toBe("ACTIVE");
    expect(state.unit!.lastError).toContain("Invalid-OTP");
    expect(await unitOf(who.id)).toMatchObject({ sealedKey: before.sealedKey, secret: before.secret, status: "ACTIVE" });
    expect(await stored(who.id)).not.toContain(OTP);

    // A unit that was never connected shows the refusal and still needs an OTP.
    const fresh = await seller();
    expect((await connect(fresh, refusing)).status).toBe("KEY_CREATED");
    await expect(
      resumeOnboarding({ supplierKey: fresh.id, environment: "SIMULATION", actorId: fresh.ownerId }),
    ).rejects.toMatchObject({ code: "NOT_READY" });
  });

  it("keeps the counter, the chain and the activation when a unit is replaced", async () => {
    const who = await connected();
    const sold = await issued(who);
    await send(sold.documentId);
    const before = await unitOf(who.id);
    expect(before.lastIcv).toBe(1);

    expect((await connect(who, fakeZatca(), "SIMULATION", true)).status).toBe("ACTIVE");
    const after = await unitOf(who.id);
    expect(after).toMatchObject({ lastIcv: 1, lastHash: before.lastHash, activatedAt: before.activatedAt });
    expect(after.sealedKey).not.toBe(before.sealedKey);
    const second = await issued(who);
    expect(await documentOf(second.documentId)).toMatchObject({ icv: 2, previousHash: before.lastHash });
  });

  it("does not move to another VAT number while a document is unsent", async () => {
    const who = await connected();
    await issued(who);
    await saveTaxProfile(who.id, { ...completeProfile, vatNumber: "311111111100003" }, who.ownerId);
    const zatca = fakeZatca();
    await expect(connect(who, zatca, "SIMULATION", true)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(zatca.calls).toEqual([]);
  });

  it("disconnects only when nothing is unsent, and a reconnection is a new activation", async () => {
    const who = await connected();
    const sold = await issued(who);
    const input = { supplierKey: who.id, environment: "SIMULATION" as const, actorId: who.ownerId };
    await expect(disconnectUnit(input)).rejects.toMatchObject({ code: "CONFLICT" });
    await send(sold.documentId);
    await disconnectUnit(input);

    const gone = await unitOf(who.id);
    expect(gone).toMatchObject({ status: "REVOKED", token: null, secret: null, complianceSecret: null, activatedAt: null });
    // The signing key and the certificate go too.
    expect(gone).toMatchObject({ sealedKey: "", certificate: null, complianceToken: null, certificateExpiresAt: null });
    expect(gone.lastIcv).toBe(1);
    const waiting = await paidOrder(who);
    await expect(issueInvoice(request(who, (await invoiceOf(waiting.id)).id))).rejects.toMatchObject({ code: "NOT_READY" });

    expect((await connect(who)).status).toBe("ACTIVE");
    expect((await unitOf(who.id)).activatedAt!.getTime()).toBeGreaterThan(waiting.createdAt.getTime());
  });

  it("warns 30 days before the certificate expires", async () => {
    const who = await seller();
    expect((await connect(who, fakeZatca(undefined, { days: 29 }))).status).toBe("RENEWAL_DUE");
    expect((await getOnboardingState(who.id, "SIMULATION")).status).toBe("RENEWAL_DUE");
  });

  it("keeps the compliance CSID in the developer portal and sends live documents to the checks", async () => {
    const who = await seller();
    const zatca = fakeZatca();
    expect((await connect(who, zatca, "SANDBOX")).status).toBe("ACTIVE");
    expect(zatca.paths()).not.toContain("/production/csids");

    const sold = await issued(who, { company: true });
    const live = fakeZatca();
    expect(await send(sold.documentId, live)).toBe("CLEARED");
    expect(live.paths()).toEqual(["/compliance/invoices"]);
    const compliance = Buffer.from(live.calls[0]!.headers.Authorization!.slice(6), "base64").toString("utf8");
    expect(compliance.split(":")[0]).toBe(zatca.secrets[1]);
  });
});

run("submission", () => {
  it("reports a simplified invoice and mirrors the answer", async () => {
    const who = await connected();
    const sold = await issued(who);
    const zatca = fakeZatca();
    expect(await send(sold.documentId, zatca)).toBe("REPORTED");

    const document = await documentOf(sold.documentId);
    expect(zatca.paths()).toEqual(["/invoices/reporting/single"]);
    expect(zatca.calls[0]!.body).toEqual({
      invoiceHash: document.hash,
      uuid: document.uuid,
      invoice: Buffer.from(document.signedXml).toString("base64"),
    });
    expect(document).toMatchObject({ status: "REPORTED", attempts: 1, httpStatus: 200, leaseUntil: null, nextAttemptAt: null });
    const invoice = await invoiceOf(sold.order.id);
    expect(invoice).toMatchObject({ submissionStatus: "REPORTED", zatcaStatusCode: 200 });
    expect(invoice.acceptedAt).toBeInstanceOf(Date);
    const audit = await db.auditLog.findFirst({ where: { entityType: "TaxInvoice", entityId: invoice.id, action: "UPDATE" }, orderBy: { createdAt: "desc" } });
    expect(audit!.after).toMatchObject({ documentId: document.id, status: "REPORTED" });
    for (const secret of who.credentials.secrets) expect(JSON.stringify([document, audit])).not.toContain(secret);
    // Sending it again does nothing.
    expect(await send(sold.documentId, zatca)).toBe("REPORTED");
    expect(zatca.calls).toHaveLength(1);
  });

  it("clears a standard invoice and keeps the cleared XML", async () => {
    const who = await connected();
    const sold = await issued(who, { company: true });
    const zatca = fakeZatca();
    expect(await send(sold.documentId, zatca)).toBe("CLEARED");
    expect(zatca.paths()).toEqual(["/invoices/clearance/single"]);
    const document = await documentOf(sold.documentId);
    expect(document.clearedXml).toBe(document.signedXml);
    expect((await invoiceOf(sold.order.id)).submissionStatus).toBe("CLEARED");
  });

  it("reports a standard invoice when clearance is switched off", async () => {
    const who = await connected();
    const sold = await issued(who, { company: true });
    const zatca = fakeZatca((call) => (call.path === "/invoices/clearance/single" ? { status: 303, body: "" } : undefined));
    expect(await send(sold.documentId, zatca)).toBe("REPORTED");
    expect(zatca.paths()).toEqual(["/invoices/clearance/single", "/invoices/reporting/single"]);
    expect(zatca.calls[1]!.body).toEqual(zatca.calls[0]!.body);
  });

  it("sends the same bytes again after a lost response, and takes 409 as reported", async () => {
    const who = await connected();
    const sold = await issued(who);
    const lost = fakeZatca(() => {
      throw new TypeError("fetch failed");
    });
    const startedAt = Date.now();
    expect(await send(sold.documentId, lost)).toBe("PENDING");
    const waiting = await documentOf(sold.documentId);
    expect(waiting).toMatchObject({ status: "PENDING", attempts: 1, httpStatus: null, leaseUntil: null });
    expect(waiting.nextAttemptAt!.getTime() - startedAt).toBeGreaterThanOrEqual(60_000);
    expect(waiting.nextAttemptAt!.getTime() - startedAt).toBeLessThan(75_000);
    expect((await invoiceOf(sold.order.id)).submissionStatus).toBe("READY");
    // Not due yet, so the worker leaves it.
    const zatca = fakeZatca(() => ({ status: 409, body: {} }));
    expect(await sweep(who, zatca)).toEqual({ submitted: 0, failed: 0 });
    expect(zatca.calls).toEqual([]);

    expect(await send(sold.documentId, zatca)).toBe("REPORTED");
    expect(zatca.calls[0]!.body).toEqual(lost.calls[0]!.body);
    expect((await documentOf(sold.documentId)).attempts).toBe(2);
  });

  it("waits 1, 5, 15 and 60 minutes, then hourly, and as long as Retry-After asks", async () => {
    const who = await connected();
    const sold = await issued(who);
    const busy = fakeZatca((_call, count) => ({
      status: 429,
      body: "",
      headers: count === 6 ? { "retry-after": "7200" } : undefined,
    }));
    for (const minutes of [1, 5, 15, 60, 60, 120]) {
      const before = Date.now();
      expect(await send(sold.documentId, busy)).toBe("PENDING");
      const { nextAttemptAt } = await documentOf(sold.documentId);
      const waited = (nextAttemptAt!.getTime() - before) / 60_000;
      expect(waited).toBeGreaterThanOrEqual(minutes);
      expect(waited).toBeLessThan(minutes * 1.1 + 0.2);
    }
  });

  it("keeps sending a simplified invoice past 24 hours and flags it late", async () => {
    const who = await connected();
    const sold = await issued(who);
    const down = fakeZatca(() => ({ status: 503, body: "" }));
    await send(sold.documentId, down);
    expect((await documentOf(sold.documentId)).response).not.toHaveProperty("late");

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 25 * 3_600_000 });
    try {
      expect(await send(sold.documentId, down)).toBe("PENDING");
      expect((await documentOf(sold.documentId)).response).toMatchObject({ late: true });
      expect(await send(sold.documentId)).toBe("REPORTED");
      expect((await documentOf(sold.documentId)).response).toMatchObject({ late: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends a document once when two runners ask together", async () => {
    const who = await connected();
    const sold = await issued(who);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const zatca = fakeZatca(async () => {
      await held;
      return undefined;
    });
    const both = [send(sold.documentId, zatca), send(sold.documentId, zatca)];
    // One of them returns at once without sending.
    expect(await Promise.race(both)).toBe("SUBMITTING");
    release();
    expect((await Promise.all(both)).sort()).toEqual(["REPORTED", "SUBMITTING"]);
    expect(zatca.calls).toHaveLength(1);
  });

  it("sends a document whose runner died, once its lease has expired", async () => {
    const who = await connected();
    const sold = await issued(who);
    const claim = (leaseUntil: Date) =>
      db.zatcaDocument.update({ where: { id: sold.documentId }, data: { status: "SUBMITTING", leaseUntil, attempts: 1 } });
    const zatca = fakeZatca(() => ({ status: 500, body: "" }));

    await claim(new Date(Date.now() + 60_000));
    expect(await send(sold.documentId, zatca)).toBe("SUBMITTING");
    expect(await sweep(who, zatca)).toEqual({ submitted: 0, failed: 0 });
    expect(zatca.calls).toEqual([]);

    await claim(new Date(Date.now() - 1_000));
    expect(await sweep(who, zatca)).toEqual({ submitted: 0, failed: 1 });
    expect(zatca.calls).toHaveLength(1);
    expect(await documentOf(sold.documentId)).toMatchObject({ status: "PENDING", attempts: 2, leaseUntil: null });
  });

  it("suspends the unit on 401 and keeps the document queued until the unit is resumed", async () => {
    const who = await connected();
    const sold = await issued(who);
    const refusing = fakeZatca(() => ({ status: 401, body: "Unauthorized" }));
    expect(await quietly(() => send(sold.documentId, refusing))).toBe("PENDING");
    expect(await unitOf(who.id)).toMatchObject({ status: "SUSPENDED" });
    expect((await getOnboardingState(who.id, "SIMULATION")).unit!.lastError).toBeTruthy();

    const zatca = fakeZatca();
    expect(await send(sold.documentId, zatca)).toBe("PENDING");
    expect(await sweep(who, zatca)).toEqual({ submitted: 0, failed: 0 });
    expect(zatca.calls).toEqual([]);

    const resumed = await resumeOnboarding(
      { supplierKey: who.id, environment: "SIMULATION", actorId: who.ownerId },
      { fetcher: zatca.fetcher },
    );
    expect(resumed.unit!.lastError).toBeNull();
    expect((await unitOf(who.id)).status).toBe("ACTIVE");
    expect(await send(sold.documentId, zatca)).toBe("REPORTED");
  });

  it("sends due documents oldest first and counts what happened", async () => {
    const who = await connected();
    const first = await issued(who);
    const second = await issued(who);
    const zatca = fakeZatca((call, count) => (count === 2 ? rejection("BR-01") : undefined));
    expect(await sweep(who, zatca)).toEqual({ submitted: 1, failed: 1 });
    const sent = await Promise.all([first, second].map((one) => documentOf(one.documentId)));
    expect(zatca.calls.map((call) => call.body.uuid)).toEqual(sent.map((document) => document.uuid));
    expect(sent.map((document) => document.status)).toEqual(["REPORTED", "REJECTED"]);
  });
});

run("rejection", () => {
  it("reopens the draft of a rejected invoice, to be issued once more by a person", async () => {
    const who = await connected();
    const sold = await issued(who);
    expect(await send(sold.documentId, fakeZatca(() => rejection("BR-KSA-37")))).toBe("REJECTED");

    const reopened = await invoiceOf(sold.order.id);
    expect(reopened).toMatchObject({
      invoiceNo: null,
      issuedAt: null,
      signedXml: null,
      qrCode: null,
      submissionStatus: "DRAFT",
      zatcaStatusCode: 400,
    });
    expect(reopened.holdReason).toContain("BR-KSA-37");
    const rejected = await documentOf(sold.documentId);
    expect(rejected).toMatchObject({ status: "REJECTED", nextAttemptAt: null });

    await saveTaxProfile(who.id, { ...completeProfile, autoIssueSimplified: true }, who.ownerId);
    expect(await sweep(who)).toEqual({ submitted: 0, failed: 0 });
    expect(await documentsOf(sold.order.id)).toHaveLength(1);

    const { documentId } = await issueInvoice(request(who, sold.invoice.id));
    const again = await documentOf(documentId);
    expect(again).toMatchObject({ documentKey: "INVOICE:2", icv: 2, previousHash: rejected.hash });
    expect(again.uuid).not.toBe(rejected.uuid);
    expect(again.number).not.toBe(rejected.number);
    await expect(issueInvoice(request(who, sold.invoice.id))).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("leaves the invoice issued when a credit note is rejected, and remakes it only when asked", async () => {
    const who = await connected();
    const sold = await issued(who);
    await send(sold.documentId);
    await refund(sold.order.id, who, sold.order.items[0]!.id);
    const note = (await documentsOf(sold.order.id))[1]!;
    expect(await send(note.id, fakeZatca(() => rejection("BR-55")))).toBe("REJECTED");

    const invoice = await invoiceOf(sold.order.id);
    expect(invoice).toMatchObject({ submissionStatus: "REPORTED" });
    expect(invoice.issuedAt).toBeInstanceOf(Date);
    expect(invoice.invoiceNo).toBeTruthy();
    expect(invoice.holdReason).toContain("BR-55");

    // Neither the daily run nor anything else that only reconciles signs a refused note again.
    await sweep(who);
    expect(await reconcileCreditNotes(sold.order.id)).toEqual([]);
    expect(await documentsOf(sold.order.id)).toHaveLength(2);
    const asked = { supplierKey: who.id, actorId: who.ownerId };
    expect(await reconcileCreditNotes(sold.order.id, asked, { retry: true })).toHaveLength(1);
    expect((await documentsOf(sold.order.id)).map((document) => document.documentKey.split(":").at(-1))).toEqual(["1", "1", "2"]);
    expect((await invoiceOf(sold.order.id)).holdReason).toBeNull();
  });

  it("keeps a refusal shown when the daily run finds another refund already credited", async () => {
    const who = await connected();
    const sold = await issued(who);
    await send(sold.documentId);
    const partRefund = () =>
      db.refund.create({ data: { orderId: sold.order.id, amount: 23, netAmount: 20, vatAmount: 3, status: "COMPLETED" } });
    await partRefund();
    const [first] = await reconcileCreditNotes(sold.order.id);
    expect(await send(first!)).toBe("REPORTED");
    await partRefund();
    const second = (await reconcileCreditNotes(sold.order.id))[1]!;
    expect(await send(second, fakeZatca(() => rejection("BR-55")))).toBe("REJECTED");

    await sweep(who);
    expect((await invoiceOf(sold.order.id)).holdReason).toContain("BR-55");
  });

  it("sends a note only after its invoice is accepted, and puts the old invoice back if a correction is refused", async () => {
    const who = await connected();
    const sold = await issued(who);
    await correctInvoice({ ...request(who, sold.invoice.id), reason: "Wrong buyer details" });
    const correction = (await documentsOf(sold.order.id))[1]!;
    // The new invoice waits for the correction to be accepted.
    await expect(issueInvoice(request(who, sold.invoice.id))).rejects.toMatchObject({
      code: "NOT_READY",
      message: expect.stringContaining("credit note"),
    });

    const zatca = fakeZatca();
    expect(await send(correction.id, zatca)).toBe("PENDING");
    expect(zatca.calls).toEqual([]);
    await send(sold.documentId, zatca);
    expect(await send(correction.id, fakeZatca(() => rejection("BR-55")))).toBe("REJECTED");

    const original = await documentOf(sold.documentId);
    const restored = await invoiceOf(sold.order.id);
    expect(restored).toMatchObject({
      invoiceNo: original.number,
      invoiceUuid: original.uuid,
      signedXml: original.signedXml,
      invoiceHash: original.hash,
      icv: original.icv,
      issuedAt: original.issuedAt,
      submissionStatus: "REPORTED",
    });
    expect(restored.holdReason).toContain("BR-55");
    await expect(issueInvoice(request(who, sold.invoice.id))).rejects.toMatchObject({ code: "CONFLICT" });
    // It can be corrected again, and the new invoice follows the accepted note.
    await correctInvoice({ ...request(who, sold.invoice.id), reason: "Wrong buyer details" });
    const second = (await documentsOf(sold.order.id)).at(-1)!;
    await send(second.id);
    const { documentId } = await issueInvoice(request(who, sold.invoice.id));
    expect((await documentOf(documentId)).documentKey).toBe("INVOICE:2");
    expect((await documentsOf(sold.order.id)).filter((document) => document.typeCode === "381" && document.status !== "REJECTED")).toHaveLength(1);
  });

  it("never sends the notes of a rejected invoice, and credits nothing twice", async () => {
    const who = await connected();
    const sold = await issued(who);
    await correctInvoice({ ...request(who, sold.invoice.id), reason: "Wrong buyer details" });
    const correction = (await documentsOf(sold.order.id))[1]!;
    const zatca = fakeZatca(() => rejection("BR-01"));
    expect(await send(sold.documentId, zatca)).toBe("REJECTED");
    expect(await documentOf(correction.id)).toMatchObject({ status: "REJECTED", attempts: 0 });
    expect(await voidAudits(sold.invoice.id, correction.id)).toHaveLength(1);
    expect(await send(correction.id, zatca)).toBe("REJECTED");
    expect(zatca.calls).toHaveLength(1);

    await issueInvoice(request(who, sold.invoice.id));
    const live = (await documentsOf(sold.order.id)).filter((document) => document.status !== "REJECTED");
    expect(live.map((document) => document.documentKey)).toEqual(["INVOICE:2"]);
  });
});

run("retry sweep", () => {
  it("issues a simplified draft that was missed, but never one paid before the unit was activated", async () => {
    const who = await seller({ autoIssueSimplified: true });
    const old = await paidOrder(who);
    await connect(who);
    const missed = await paidOrder(who, { unpaid: true });
    // Paid while issuing was not possible, as when a payment's follow-up fails.
    await db.zatcaUnit.update({ where: { supplierKey_environment: { supplierKey: who.id, environment: "SIMULATION" } }, data: { status: "SUSPENDED" } });
    await pay(missed.id);
    expect(await documentsOf(missed.id)).toEqual([]);
    await db.zatcaUnit.update({ where: { supplierKey_environment: { supplierKey: who.id, environment: "SIMULATION" } }, data: { status: "ACTIVE" } });

    expect(await sweep(who)).toEqual({ submitted: 1, failed: 0 });
    expect((await documentsOf(missed.id)).map((document) => document.status)).toEqual(["REPORTED"]);
    expect(await documentsOf(old.id)).toEqual([]);
    expect((await invoiceOf(old.id)).holdReason).toContain("activated");
    expect(await sweep(who)).toEqual({ submitted: 0, failed: 0 });
  });

  it("makes the credit notes that are still missing, including those that waited for the seller's consent", async () => {
    const who = await connected();
    const sold = await issued(who);
    await send(sold.documentId);
    await db.zatcaTaxProfile.update({ where: { supplierKey: who.id }, data: { thirdPartyAcceptedAt: null } });
    await quietly(() => refund(sold.order.id, who, sold.order.items[0]!.id));
    expect(await documentsOf(sold.order.id)).toHaveLength(1);
    expect((await invoiceOf(sold.order.id)).holdReason).toContain("credit note");

    await db.zatcaTaxProfile.update({ where: { supplierKey: who.id }, data: { thirdPartyAcceptedAt: new Date() } });
    expect(await sweep(who)).toEqual({ submitted: 1, failed: 0 });
    expect((await documentsOf(sold.order.id)).map((document) => [document.typeCode, document.status])).toEqual([
      ["388", "REPORTED"],
      ["381", "REPORTED"],
    ]);

    // A cancelled order whose note was never made.
    const cancelled = await issued(who);
    await db.order.update({ where: { id: cancelled.order.id }, data: { status: "CANCELLED" } });
    expect(await sweep(who)).toEqual({ submitted: 2, failed: 0 });
    expect((await documentsOf(cancelled.order.id)).map((document) => document.typeCode)).toEqual(["388", "381"]);
  });
});

/** The audit rows saying a note was voided. */
async function voidAudits(taxInvoiceId: string, documentId: string) {
  const rows = await db.auditLog.findMany({ where: { entityType: "TaxInvoice", entityId: taxInvoiceId, action: "UPDATE" } });
  return rows
    .map((row) => row.after as { documentId?: string; status?: string; voided?: boolean })
    .filter((after) => after.documentId === documentId && after.status === "REJECTED" && after.voided);
}

const renew = (who: Seller, zatca = fakeZatca()) => connect(who, zatca, "SIMULATION", true);
const resume = (who: Seller, zatca = fakeZatca()) =>
  resumeOnboarding({ supplierKey: who.id, environment: "SIMULATION", actorId: who.ownerId }, { fetcher: zatca.fetcher });
/** The CSID token a call was authorised with. */
const tokenOf = (call: Sent) => Buffer.from(call.headers.Authorization!.slice(6), "base64").toString("utf8").split(":")[0];
const REPORTING = "/invoices/reporting/single";
const CHECKS = Array.from({ length: 6 }, () => "/compliance/invoices");
const NO_REPLACEMENT = {
  pendingStatus: null,
  pendingSealedKey: null,
  pendingCsr: null,
  pendingComplianceToken: null,
  pendingComplianceSecret: null,
  pendingCertificate: null,
  pendingToken: null,
  pendingSecret: null,
};
const current = ({ sealedKey, token, secret, certificate }: Awaited<ReturnType<typeof unitOf>>) => ({
  sealedKey,
  token,
  secret,
  certificate,
});

run("replacing an active unit", () => {
  it("keeps the current certificate in force while a check fails, then resumes and swaps", async () => {
    const who = await connected();
    const queued = await issued(who);
    const before = await unitOf(who.id);
    const oldToken = who.credentials.secrets[3];
    const zatca = fakeZatca((call, count) =>
      call.path === "/compliance/invoices" && count === 3 ? rejection("BR-KSA-37") : undefined,
    );

    const state = await renew(who, zatca);
    expect(state.status).toBe("ACTIVE");
    expect(state.renewal).toEqual({ status: "COMPLIANCE_ISSUED", unsent: 1 });
    expect(state.checks[0]).toMatchObject({ code: "BR-KSA-37" });
    expect(state.unit!.lastError).toContain("BR-KSA-37");
    expect(current(await unitOf(who.id))).toEqual(current(before));

    // The seller goes on issuing and sending as before.
    const more = await issued(who);
    expect((await documentOf(more.documentId)).icv).toBe(2);

    const stopped = zatca.calls.length;
    expect(await resume(who, zatca)).toMatchObject({ status: "ACTIVE", renewal: null, checks: [] });
    // What the current certificate signed goes out first, under it.
    expect(zatca.paths().slice(stopped)).toEqual([...CHECKS, REPORTING, REPORTING, "/production/csids"]);
    expect(zatca.calls.filter((call) => call.path === REPORTING).map(tokenOf)).toEqual([oldToken, oldToken]);
    const after = await unitOf(who.id);
    expect(after).toMatchObject({ ...NO_REPLACEMENT, activatedAt: before.activatedAt, lastIcv: 2, lastError: null });
    expect(after.sealedKey).not.toBe(before.sealedKey);
    expect(after.token).not.toBe(before.token);
    expect((await documentOf(queued.documentId)).status).toBe("REPORTED");
    const next = await issued(who);
    expect(await documentOf(next.documentId)).toMatchObject({ icv: 3, previousHash: after.lastHash });
  });

  it("keeps the current certificate when the new one is not issued, until disconnected", async () => {
    const who = await connected();
    const before = await unitOf(who.id);
    const state = await renew(
      who,
      fakeZatca((call) => (call.path === "/production/csids" ? { status: 500, body: "" } : undefined)),
    );
    expect(state).toMatchObject({ status: "ACTIVE", renewal: { status: "COMPLIANCE_PASSED", unsent: 0 } });
    expect(state.unit!.lastError).toBeTruthy();
    expect(current(await unitOf(who.id))).toEqual(current(before));
    const sold = await issued(who);
    expect(await send(sold.documentId)).toBe("REPORTED");

    await disconnectUnit({ supplierKey: who.id, environment: "SIMULATION", actorId: who.ownerId });
    expect(await unitOf(who.id)).toMatchObject({ ...NO_REPLACEMENT, sealedKey: "" });
    expect((await getOnboardingState(who.id, "SIMULATION")).renewal).toBeNull();
  });

  it("does not ask for the new certificate while a document cannot be sent", async () => {
    const who = await connected();
    await issued(who);
    const before = await unitOf(who.id);
    let down = true;
    const zatca = fakeZatca((call) => (down && call.path === REPORTING ? { status: 500, body: "" } : undefined));

    const state = await renew(who, zatca);
    expect(state).toMatchObject({ status: "ACTIVE", renewal: { status: "COMPLIANCE_PASSED", unsent: 1 } });
    expect(state.unit!.lastError).toContain("not been sent");
    expect(zatca.paths()).not.toContain("/production/csids");
    expect(current(await unitOf(who.id))).toEqual(current(before));

    down = false;
    const stopped = zatca.calls.length;
    expect(await resume(who, zatca)).toMatchObject({ status: "ACTIVE", renewal: null });
    expect(zatca.paths().slice(stopped)).toEqual([REPORTING, "/production/csids"]);
  });

  it("waits for a document signed while the new certificate was on its way; the daily run completes the swap", async () => {
    const who = await connected();
    const before = await unitOf(who.id);
    let late = "";
    const zatca = fakeZatca(async (call) => {
      if (call.path === "/production/csids") late = (await issued(who)).documentId;
      return call.path === REPORTING ? { status: 500, body: "" } : undefined;
    });

    const state = await renew(who, zatca);
    expect(state).toMatchObject({ status: "ACTIVE", renewal: { status: "CERTIFICATE_ISSUED", unsent: 1 } });
    expect(current(await unitOf(who.id))).toEqual(current(before));

    await db.zatcaDocument.update({ where: { id: late }, data: { nextAttemptAt: null } });
    const daily = fakeZatca();
    expect(await sweep(who, daily)).toEqual({ submitted: 1, failed: 0 });
    expect(daily.calls.map(tokenOf)).toEqual([who.credentials.secrets[3]]);
    const after = await unitOf(who.id);
    expect(after).toMatchObject(NO_REPLACEMENT);
    expect(after.sealedKey).not.toBe(before.sealedKey);
  });

  it("treats another VAT number as a new activation: nothing paid before it is signed under it", async () => {
    const who = await seller({ autoIssueSimplified: true });
    await connect(who);
    const setStatus = (status: "ACTIVE" | "SUSPENDED") =>
      db.zatcaUnit.update({ where: { supplierKey_environment: { supplierKey: who.id, environment: "SIMULATION" } }, data: { status } });
    // Paid under the old registration and never issued.
    await setStatus("SUSPENDED");
    const old = await paidOrder(who);
    await setStatus("ACTIVE");
    await saveTaxProfile(
      who.id,
      { ...completeProfile, autoIssueSimplified: true, thirdPartyAccepted: true, vatNumber: "311111111100003" },
      who.ownerId,
    );
    const before = await unitOf(who.id);

    expect(await renew(who)).toMatchObject({ status: "ACTIVE", renewal: null });
    const after = await unitOf(who.id);
    expect(after.activatedAt!.getTime()).toBeGreaterThan(before.activatedAt!.getTime());
    await sweep(who);
    expect(await documentsOf(old.id)).toEqual([]);
  });
});

run("documents made by a payment or a refund", () => {
  it("sends the invoice as soon as the payment is saved, without waiting long", async () => {
    const who = await seller({ autoIssueSimplified: true });
    await connect(who);
    const zatca = fakeZatca();
    vi.stubGlobal("fetch", zatca.fetcher);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const order = await paidOrder(who);
    expect(timeout.mock.calls).toEqual([[10_000]]);
    timeout.mockRestore();
    expect(zatca.paths()).toEqual([REPORTING]);
    expect((await documentsOf(order.id))[0]).toMatchObject({ status: "REPORTED" });
    expect(await invoiceOf(order.id)).toMatchObject({ submissionStatus: "REPORTED" });
  });

  it("keeps the payment when the send fails, and leaves the invoice for the daily run", async () => {
    const who = await seller({ autoIssueSimplified: true });
    await connect(who);
    const unreachable = await paidOrder(who);
    expect((await documentsOf(unreachable.id))[0]).toMatchObject({ status: "PENDING", attempts: 1 });

    // A failure that is not the authority's: the stored credential cannot be read.
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { token: "enc:v1:malformed" } });
    const broken = await quietly(() => paidOrder(who));
    expect(await db.order.findUniqueOrThrow({ where: { id: broken.id } })).toMatchObject({ paymentStatus: "PAID" });
    expect((await documentsOf(broken.id))[0]).toMatchObject({ status: "PENDING", attempts: 0 });
  });

  it("sends the credit note of a refund as soon as the refund is saved", async () => {
    const who = await connected();
    const sold = await issued(who);
    await send(sold.documentId);
    const zatca = fakeZatca();
    vi.stubGlobal("fetch", zatca.fetcher);
    await refund(sold.order.id, who, sold.order.items[0]!.id);
    expect(zatca.paths()).toEqual([REPORTING]);
    expect((await documentsOf(sold.order.id))[1]).toMatchObject({ typeCode: "381", status: "REPORTED" });
  });
});

run("notes voided with a rejected invoice", () => {
  it("audits a note found voided only when it is about to be sent", async () => {
    const who = await connected();
    const sold = await issued(who);
    await refund(sold.order.id, who, sold.order.items[0]!.id);
    const note = (await documentsOf(sold.order.id))[1]!;
    await db.zatcaDocument.update({ where: { id: sold.documentId }, data: { status: "REJECTED" } });
    expect(await send(note.id)).toBe("REJECTED");
    expect(await voidAudits(sold.invoice.id, note.id)).toHaveLength(1);
  });

  it("says so while a hand-made credit note that was voided has no replacement", async () => {
    const who = await connected();
    const sold = await issued(who);
    const credit = { ...request(who, sold.invoice.id), reason: "Goodwill", amount: "23.00" };
    const { documentId } = await issueCreditNote({ ...credit, sourceId: "goodwill" });
    const note = await documentOf(documentId);
    expect(await send(sold.documentId, fakeZatca(() => rejection("BR-01")))).toBe("REJECTED");
    expect((await invoiceOf(sold.order.id)).holdReason).toContain(note.number);
    // Printed, the note was never refused: it was set aside and never sent.
    const printed = (id: string) => getInvoiceView(sold.invoice.id, { supplierKey: who.id }, id);
    expect(await printed(documentId)).toMatchObject({ status: "REJECTED", voided: true });
    expect(await printed(sold.documentId)).toMatchObject({ status: "REJECTED", voided: false });

    // Issuing again does not bring the note back, so it is still said.
    await issueInvoice(request(who, sold.invoice.id));
    expect((await invoiceOf(sold.order.id)).holdReason).toContain(note.number);
    await issueCreditNote({ ...credit, sourceId: "goodwill-again" });
    expect((await invoiceOf(sold.order.id)).holdReason).toBeNull();
  });
});

run("the sweep's queue", () => {
  it("reaches a missed draft however many drafts stay held, older or newer", async () => {
    const who = await seller({ autoIssueSimplified: true });
    const abroad = () => paidOrder(who, { country: "AE" });
    // Held for the address and paid before any unit: nothing will ever rewrite these.
    await abroad();
    await abroad();
    await connect(who);
    const setStatus = (status: "ACTIVE" | "SUSPENDED") =>
      db.zatcaUnit.update({ where: { supplierKey_environment: { supplierKey: who.id, environment: "SIMULATION" } }, data: { status } });
    const missed = await paidOrder(who, { unpaid: true });
    await setStatus("SUSPENDED");
    await pay(missed.id);
    await setStatus("ACTIVE");
    // Newer than the missed one, and held too.
    await abroad();
    await abroad();

    for (let day = 0; day < 3; day++) {
      await submitDueDocuments(2, { fetcher: fakeZatca().fetcher, supplierKeys: [who.id] });
    }
    expect(await documentsOf(missed.id)).toHaveLength(1);
  });
});

/** A seller whose paid simplified orders are issued by themselves, with an active unit. */
async function automatic(profile: Partial<TaxProfileInput> = {}) {
  const who = await seller({ autoIssueSimplified: true, ...profile });
  await connect(who);
  const setStatus = (status: "ACTIVE" | "SUSPENDED") =>
    db.zatcaUnit.update({ where: { supplierKey_environment: { supplierKey: who.id, environment: "SIMULATION" } }, data: { status } });
  /** Paid while the unit could not sign, so nothing was issued at payment. */
  const missed = async () => {
    await setStatus("SUSPENDED");
    const order = await paidOrder(who);
    await setStatus("ACTIVE");
    return order;
  };
  /** Held for its own address. */
  const held = () => paidOrder(who, { country: "AE" });
  return { ...who, missed, held };
}

const daily = (limit: number, ...sellers: Seller[]) =>
  submitDueDocuments(limit, { fetcher: fakeZatca().fetcher, supplierKeys: sellers.map((who) => who.id) });
const touched = async (orderIds: string[]) =>
  (await db.taxInvoice.findMany({ where: { orderId: { in: orderIds } }, orderBy: { id: "asc" } })).map((row) => row.updatedAt);

run("the sweep's share of the limit", () => {
  it("issues a newly missed draft on the next run, with more held drafts than the limit", async () => {
    const who = await automatic();
    for (let n = 0; n < 5; n++) await who.held();
    const missed = await who.missed();
    for (let n = 0; n < 3; n++) await who.held();

    await daily(2, who);
    expect(await documentsOf(missed.id)).toHaveLength(1);
  });

  it("puts a draft that failed at payment among the newest, although longer untouched ones are held", async () => {
    const who = await automatic();
    for (let n = 0; n < 4; n++) await who.held();
    const missed = await who.missed();
    await db.taxInvoice.updateMany({ where: { orderId: missed.id }, data: { holdReason: AUTO_FAILED } });

    await daily(2, who);
    expect(await documentsOf(missed.id)).toHaveLength(1);
  });

  it("still reaches an old draft that failed for a passing reason, however many newer ones are held", async () => {
    const who = await automatic();
    const missed = await who.missed();
    await db.taxInvoice.updateMany({ where: { orderId: missed.id }, data: { holdReason: "A passing fault" } });
    for (let n = 0; n < 4; n++) await who.held();

    for (let day = 0; day < 4; day++) await daily(2, who);
    expect(await documentsOf(missed.id)).toHaveLength(1);
  });

  it("gives none of the limit to a seller who has not accepted platform invoicing", async () => {
    const refusing = await automatic({ thirdPartyAccepted: false });
    const waiting = [(await refusing.missed()).id, (await refusing.missed()).id];
    const before = await touched(waiting);
    const who = await automatic();
    const missed = await who.missed();

    await daily(1, refusing, who);
    expect(await documentsOf(missed.id)).toHaveLength(1);
    expect(await touched(waiting)).toEqual(before);
  });

  it("gives none of the limit to a seller with no unit that can sign here", async () => {
    const who = await automatic();
    const waiting = [(await who.missed()).id];
    const before = await touched(waiting);
    delete process.env.ZATCA_ALLOW_TEST_ISSUING;
    try {
      await daily(2, who);
    } finally {
      process.env.ZATCA_ALLOW_TEST_ISSUING = "1";
    }
    expect(await touched(waiting)).toEqual(before);
  });
});

run("the queue of documents due", () => {
  /** An authority that only ever answers "try later" for these documents. */
  const stuckOn = (documentIds: string[]) => async () => {
    const uuids = new Set((await db.zatcaDocument.findMany({ where: { id: { in: documentIds } } })).map((row) => row.uuid));
    return fakeZatca((call) => (uuids.has(call.body.uuid!) ? { status: 500, body: "" } : undefined));
  };
  const due = (documentIds: string[]) =>
    db.zatcaDocument.updateMany({ where: { id: { in: documentIds } }, data: { nextAttemptAt: new Date(Date.now() - 60_000) } });

  it("sends an invoice and a credit note never tried, although older documents only ever retry", async () => {
    const who = await connected();
    const sold = await issued(who);
    expect(await send(sold.documentId)).toBe("REPORTED");
    const stuck = [(await issued(who)).documentId, (await issued(who)).documentId];
    const zatca = await stuckOn(stuck)();
    for (const id of stuck) expect(await send(id, zatca)).toBe("PENDING");

    await due(stuck);
    const fresh = await issued(who);
    await submitDueDocuments(2, { fetcher: zatca.fetcher, supplierKeys: [who.id] });
    expect((await documentOf(fresh.documentId)).status).toBe("REPORTED");

    await due(stuck);
    const note = await issueCreditNote({ ...request(who, sold.invoice.id), reason: "Goodwill", amount: "23.00", sourceId: "goodwill" });
    await submitDueDocuments(2, { fetcher: zatca.fetcher, supplierKeys: [who.id] });
    expect((await documentOf(note.documentId)).status).toBe("REPORTED");
  });

  it("does not let documents that cannot be sent at all hold their places", async () => {
    const broken = await connected();
    await issued(broken);
    await issued(broken);
    await db.zatcaUnit.updateMany({ where: { supplierKey: broken.id }, data: { token: "enc:v1:malformed" } });
    const fine = await connected();
    const sold = await issued(fine);

    for (let day = 0; day < 2; day++) await quietly(() => daily(2, broken, fine));
    expect((await documentOf(sold.documentId)).status).toBe("REPORTED");
  });
});

run("a run with a deadline", () => {
  /** An authority that never answers: the call ends only when the client gives up. */
  const silent = () => {
    const calls: string[] = [];
    const fetcher = (async (url: unknown, init: RequestInit) => {
      calls.push(String(url));
      return new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("timed out"))));
    }) as unknown as typeof fetch;
    return { fetcher, calls };
  };

  /** An automatic seller's invoice, issued at payment, offline, and due again now. */
  async function due(who: Seller) {
    const [document] = await documentsOf((await paidOrder(who)).id);
    await db.zatcaDocument.update({ where: { id: document!.id }, data: { nextAttemptAt: null } });
    return document!.id;
  }

  it("ends the first sends about 15 seconds before it, so that the sweeps have time", async () => {
    const who = await automatic();
    const missed = await who.missed();
    await due(who);
    // The first call is never answered; the client gives up on it.
    const answered = fakeZatca();
    let calls = 0;
    const fetcher = (async (url: unknown, init: RequestInit) => {
      if (calls++) return answered.fetcher(url as string, init);
      return new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("timed out"))));
    }) as typeof fetch;

    await submitDueDocuments(100, { fetcher, supplierKeys: [who.id], deadline: Date.now() + 19_000 });

    expect(await documentsOf(missed.id)).toHaveLength(1);
  }, 60_000);

  it("gives up on a send that outlasts it and leaves nothing claimed or unsent behind it", async () => {
    const who = await connected();
    const first = await issued(who);
    const second = await issued(who);
    const zatca = silent();
    const started = Date.now();

    const result = await submitDueDocuments(100, { fetcher: zatca.fetcher, supplierKeys: [who.id], deadline: started + 4_500 });

    expect(Date.now() - started).toBeLessThan(8_000);
    expect(result).toEqual({ submitted: 0, failed: 1 });
    expect(zatca.calls).toHaveLength(1);
    expect(await documentOf(first.documentId)).toMatchObject({ status: "PENDING", leaseUntil: null, attempts: 1 });
    expect(await documentOf(second.documentId)).toMatchObject({ status: "PENDING", leaseUntil: null, attempts: 0 });
  }, 40_000);

  it("starts no send and no sweep item once it has passed", async () => {
    const who = await automatic();
    const missed = await who.missed();
    const waiting = await due(who);
    const zatca = silent();

    const result = await submitDueDocuments(100, { fetcher: zatca.fetcher, supplierKeys: [who.id], deadline: Date.now() - 1 });

    expect(result).toEqual({ submitted: 0, failed: 0 });
    expect(zatca.calls).toEqual([]);
    expect(await documentsOf(missed.id)).toEqual([]);
    expect(await documentOf(waiting)).toMatchObject({ status: "PENDING", attempts: 1 });
  }, 40_000);

  it("sends what is already due before it sweeps, and then what the sweep made", async () => {
    const who = await automatic();
    const missed = await who.missed();
    const waiting = await due(who);
    const answered = fakeZatca();
    const sweptAtSend: number[] = [];
    const fetcher = (async (url: unknown, init: RequestInit) => {
      sweptAtSend.push((await documentsOf(missed.id)).length);
      return answered.fetcher(url as string, init);
    }) as typeof fetch;

    const result = await submitDueDocuments(100, { fetcher, supplierKeys: [who.id], deadline: Date.now() + 40_000 });

    expect(result).toEqual({ submitted: 2, failed: 0 });
    expect(sweptAtSend).toEqual([0, 1]);
    expect((await documentOf(waiting)).status).toBe("REPORTED");
  }, 60_000);

  it.each([
    ["waiting", { status: "PENDING" as const }],
    ["abandoned by a sender that stopped", { status: "SUBMITTING" as const, leaseUntil: new Date(Date.now() - 60_000) }],
  ])("does not come straight back to a document it could not even open, %s", async (_, state) => {
    const who = await connected();
    const sold = await issued(who);
    await db.zatcaDocument.update({ where: { id: sold.documentId }, data: state });
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { token: "enc:v1:broken" } });

    expect(await quietly(() => sweep(who))).toEqual({ submitted: 0, failed: 1 });
    // The scheduled run calls again while a batch did something.
    expect(await quietly(() => sweep(who))).toEqual({ submitted: 0, failed: 0 });
  });
});

const CLEARANCE = "/invoices/clearance/single";
/** An answer that clears the invoice with a copy changed from what was sent. */
const clearedAs = (change: (xml: string) => string) =>
  fakeZatca((call) =>
    call.path === CLEARANCE
      ? {
          status: 200,
          body: {
            validationResults: PASS,
            clearanceStatus: "CLEARED",
            clearedInvoice: Buffer.from(change(xmlOf(call)), "utf8").toString("base64"),
          },
        }
      : undefined,
  );

run("a cleared copy that is not the invoice sent", () => {
  it.each([
    ["another UUID", (document: { uuid: string; number: string }) => [document.uuid, "0f8fad5b-d9cb-469f-a165-70867728950e"]],
    ["another number", (document: { uuid: string; number: string }) => [`>${document.number}<`, ">OTHER-1<"]],
  ] as const)("is not stored when it has %s, and waits for a person", async (_, swap) => {
    const who = await connected();
    const sold = await issued(who, { company: true });
    const [from, to] = swap(await documentOf(sold.documentId));
    const zatca = clearedAs((xml) => xml.replace(from!, to!));

    expect(await quietly(() => send(sold.documentId, zatca))).toBe("PENDING");

    const held = await documentOf(sold.documentId);
    expect(held).toMatchObject({ status: "PENDING", clearedXml: null, leaseUntil: null });
    expect(held.response).toMatchObject({ errors: [expect.objectContaining({ code: "CLEARED_COPY_MISMATCH" })] });
    expect((await invoiceOf(sold.order.id)).holdReason).toContain("cleared copy");
    expect((await invoiceOf(sold.order.id)).submissionStatus).not.toBe("CLEARED");

    // The daily run leaves it alone.
    const later = fakeZatca();
    expect(await sweep(who, later)).toEqual({ submitted: 0, failed: 0 });
    expect(later.calls).toEqual([]);

    // A person sends it again; a matching copy is stored and the reason goes.
    expect(await send(sold.documentId)).toBe("CLEARED");
    expect((await documentOf(sold.documentId)).clearedXml).toContain(held.uuid);
    expect((await invoiceOf(sold.order.id)).holdReason).toBeNull();
  });

  it("does not stop the documents queued after it from being sent", async () => {
    const who = await connected();
    const first = await issued(who, { company: true });
    const second = await issued(who);
    const zatca = clearedAs((xml) => xml.replace(/<cbc:UUID>/, "<cbc:UUID>0"));

    await quietly(async () => sendUnsent((await unitOf(who.id)).id, { fetcher: zatca.fetcher }));

    expect((await documentOf(first.documentId)).status).toBe("PENDING");
    expect((await documentOf(second.documentId)).status).toBe("REPORTED");
  });
});

run("a unit's credentials", () => {
  it("do not open when moved to another unit", async () => {
    const other = await connected();
    const who = await connected();
    const sold = await issued(who);
    const { token, secret } = await unitOf(other.id);
    await db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { token, secret } });
    const zatca = fakeZatca();

    await expect(send(sold.documentId, zatca)).rejects.toThrow();
    expect(zatca.calls).toEqual([]);
  });
});

run("resuming after the VAT number changed", () => {
  const change = (who: Seller) =>
    saveTaxProfile(who.id, { ...completeProfile, vatNumber: "311111111100003" }, who.ownerId);
  const suspend = (who: Seller) => db.zatcaUnit.updateMany({ where: { supplierKey: who.id }, data: { status: "SUSPENDED" } });

  it("leaves the unit suspended when nothing is waiting; a new code connects it", async () => {
    const who = await connected();
    await suspend(who);
    await change(who);

    await expect(resume(who)).rejects.toMatchObject({ code: "NOT_READY", message: expect.stringContaining("VAT number changed") });

    expect((await unitOf(who.id)).status).toBe("SUSPENDED");
    expect((await connect(who)).status).toBe("ACTIVE");
  });

  it("resumes only to send what is already signed, and says a new code is needed", async () => {
    const who = await connected();
    const sold = await issued(who);
    await suspend(who);
    await change(who);

    const state = await resume(who);

    expect(state.unit!.lastError).toContain("The VAT number changed");
    expect(await send(sold.documentId)).toBe("REPORTED");
    expect((await connect(who, fakeZatca(), "SIMULATION", true)).status).toBe("ACTIVE");
    expect((await unitOf(who.id)).vatNumber).toBe("311111111100003");
  });
});

run("signing-unit authority before an external request", () => {
  it("does not spend the one-time code after the owner is suspended", async () => {
    const who = await seller();
    await db.user.update({ where: { id: who.ownerId }, data: { status: "SUSPENDED" } });
    const zatca = fakeZatca();
    await expect(connect(who, zatca)).rejects.toThrow(/current seller authority/i);
    expect(zatca.calls).toEqual([]);
    expect(await db.zatcaUnit.count({ where: { supplierKey: who.id } })).toBe(0);
  });
});

run("the audit of a tax profile change", () => {
  it("records what changed, who had accepted before and both VAT numbers, never the bank details", async () => {
    const who = await seller();
    await saveTaxProfile(who.id, { ...completeProfile, bankDetails: "IBAN SA00 1111" }, who.ownerId);
    const before = await db.zatcaTaxProfile.findUniqueOrThrow({ where: { supplierKey: who.id } });

    await saveTaxProfile(
      who.id,
      { ...completeProfile, vatNumber: "311111111100003", bankDetails: "IBAN SA00 2222", thirdPartyAccepted: false },
      who.ownerId,
    );

    const rows = await db.auditLog.findMany({
      where: { entityType: "ZatcaTaxProfile", entityId: before.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const last = rows.at(-1)!;
    expect(last).toMatchObject({ actorId: who.ownerId, sellerId: who.id });
    expect(last.before).toMatchObject({
      vatNumber: VAT_NUMBER,
      thirdPartyAcceptedAt: before.thirdPartyAcceptedAt!.toISOString(),
      thirdPartyAcceptedById: who.ownerId,
    });
    expect(last.after).toMatchObject({
      vatNumber: "311111111100003",
      thirdPartyAcceptedAt: null,
      thirdPartyAcceptedById: null,
    });
    const { changed } = last.after as { changed: string[] };
    expect(changed).toEqual(expect.arrayContaining(["vatNumber", "bankDetails", "thirdPartyAcceptedAt"]));
    expect(changed).not.toContain("legalNameEn");
    expect(JSON.stringify(rows)).not.toContain("IBAN");
  });
});
