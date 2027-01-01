/**
 * Issuing: a paid order's draft becomes a signed, numbered document in its
 * supplier's hash chain, and is corrected only by a credit note.
 *
 * The number, the previous hash and the signature are taken in one transaction
 * that holds the unit's row, so a failure uses up no number. Nothing is sent to
 * ZATCA here. Callers authorise the actor for the supplier key they pass; an
 * invoice of another supplier reads as not found.
 */
import { randomUUID } from "node:crypto";
import { Prisma, type ZatcaTaxProfile, type ZatcaUnit } from "@prisma/client";
import { db } from "../client";
import type { InvoiceView, InvoiceViewAddress, InvoiceViewLine, InvoiceViewParty, InvoiceViewTotals } from "@avenick/utils/invoice-view";
import { openSigner } from "../zatca/keys";
import {
  FIRST_PREVIOUS_HASH,
  computeTotals,
  riyadhDateTime,
  validateModel,
  type ZatcaAddress,
  type ZatcaDocumentModel,
  type ZatcaIdScheme,
  type ZatcaLine,
  type ZatcaParty,
  type ZatcaTotals,
} from "../zatca/model";
import { divideHalfUp, formatAmount, toHalalas, type Halalas } from "../zatca/money";
import { qrFromXml, signInvoice } from "../zatca/sign";
import { acceptedBeforeDocuments } from "./accepted-before-documents";
import { readableOrderScope } from "./order-scope";
import {
  itemHoldReasons,
  orderHoldReasons,
  redraftOrder,
  supplierHoldReason,
  type InvoiceSnapshotDelivery,
  type InvoiceSnapshotLine,
} from "./zatca-invoices";
import { PLATFORM_SUPPLIER_KEY, ZatcaError, errorTag, hasArabic, issuerKey, lateSupplyKey, profileIssues } from "./zatca-profile";
import { requireCurrentAdminActor, requireCurrentSellerActor } from "./checkout-invariants";

export type { ZatcaParty };

type Tx = Prisma.TransactionClient;
type Decimalish = string | number | { toString(): string };

const TX_OPTIONS = { timeout: 20_000, maxWait: 20_000 } as const;
const DELIVERY_LINE_NAME = "Delivery / التوصيل";
const REFUND_LINE_NAME = "Refund / استرداد مبلغ";
/** A unit outside production signs test documents, numbered apart from real ones. */
const NUMBER_PREFIX = { PRODUCTION: "", SIMULATION: "SIM-", SANDBOX: "SBX-" } as const;
/** The start of the hold reason an invoice shows while one of its credit notes is missing or refused. */
export const CREDIT_HOLD = "A credit note could not be issued";
/** In the hold reason of an invoice whose credit note the authority refused. */
export const REFUSED_NOTE = "the tax authority rejected credit note";
/** Reasons saved on a draft are these or a ZatcaError's own words, never a system error. */
export const AUTO_FAILED = "The invoice could not be issued automatically; issue it by hand to see why";
const CREDIT_FAILED = "an unexpected error occurred; create it by hand";
const LEGACY_DRAFT = "This draft was written before the current invoicing rules";
export const PAID_BEFORE_UNIT = "Paid before the signing unit was activated; issue it by hand";
const ACCEPT_INVOICE = "Accept platform invoicing in the tax settings, or issue this invoice yourself";
const ACCEPT_CREDIT = "Accept platform invoicing in the tax settings so this credit note can be issued";

/**
 * A saved order line as document money, in halalas: what was paid is the net,
 * and anything between it and quantity times unit price is the line's discount.
 */
export function invoiceLineMoney(line: {
  quantity: number;
  unitPrice: Decimalish;
  vatAmount: Decimalish;
  total: Decimalish;
}): { quantity: number; unitPrice: Halalas; discount: Halalas; net: Halalas } {
  const net = toHalalas(line.total) - toHalalas(line.vatAmount);
  const quantity = BigInt(line.quantity);
  // Rounded up, so that a unit price rounded down never leaves a negative discount.
  const atLeast = Number((BigInt(net) + quantity - 1n) / quantity);
  const unitPrice = Math.max(toHalalas(line.unitPrice), atLeast);
  return { quantity: line.quantity, unitPrice, discount: line.quantity * unitPrice - net, net };
}

const invoiceInclude = {
  order: {
    include: {
      items: true,
      user: { select: { firstName: true, lastName: true } },
      company: { select: { nameEn: true, nameAr: true, vatNumber: true, crNumber: true } },
    },
  },
  zatcaDocuments: true,
} satisfies Prisma.TaxInvoiceInclude;
type LockedInvoice = Prisma.TaxInvoiceGetPayload<{ include: typeof invoiceInclude }>;
type Document = LockedInvoice["zatcaDocuments"][number];

/** Rows written before supplier keys existed belong to their seller, or to the platform. */
const supplierKeyOf = (invoice: { supplierKey: string | null; sellerId: string | null }) =>
  invoice.supplierKey ?? invoice.sellerId ?? PLATFORM_SUPPLIER_KEY;

/** Who signs for this row: its supplier, or the platform for a late supply. */
const issuerOf = (invoice: { supplierKey: string | null; sellerId: string | null }) => issuerKey(supplierKeyOf(invoice));

const isCancelled = (status: string) => status === "CANCELLED" || status === "REFUNDED";

/** Holds the invoice row until the transaction ends. */
async function lockInvoice(tx: Tx, taxInvoiceId: string, supplierKey: string): Promise<LockedInvoice> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "TaxInvoice" WHERE id = ${taxInvoiceId} FOR UPDATE`);
  const invoice = await tx.taxInvoice.findUnique({ where: { id: taxInvoiceId }, include: invoiceInclude });
  // Another supplier's invoice is not told apart from one that does not exist.
  if (!invoice || issuerOf(invoice) !== issuerKey(supplierKey)) throw new ZatcaError("NOT_FOUND", "Invoice not found");
  return invoice;
}

/**
 * The documents that are the invoice itself, oldest issue first. Ordered by the key and not by the
 * counter, which belongs to one unit: a later issue signed by another unit starts lower.
 */
export const invoiceDocuments = <D extends { documentKey: string }>(invoice: { zatcaDocuments: D[] }) =>
  invoice.zatcaDocuments
    .filter((document) => document.documentKey.startsWith("INVOICE:"))
    .sort((a, b) => Number(a.documentKey.slice(8)) - Number(b.documentKey.slice(8)));

const VOIDED_NOTE = "A credit note made by hand was voided with the rejected invoice";

/** Names hand-made notes voided with a refused invoice and not made again since: nothing else makes them. */
export function voidedNoteHold(
  documents: Pick<Document, "documentKey" | "status" | "response" | "number" | "totalAmount" | "issuedAt">[],
): string | null {
  const byHand = documents.filter((document) => document.documentKey.startsWith("CREDIT:manual-"));
  const lost = byHand.filter(
    (voided) =>
      voided.status === "REJECTED" &&
      (voided.response as { voided?: boolean } | null)?.voided &&
      !byHand.some((other) => other.status !== "REJECTED" && other.issuedAt > voided.issuedAt),
  );
  if (!lost.length) return null;
  const names = lost.map((note) => `${note.number} (${note.totalAmount.toFixed(2)})`).join(", ");
  return `${VOIDED_NOTE}: ${names}; make it again if it is still owed`;
}

/** The signed invoice that stands now: the latest one, unless ZATCA rejected it. */
function standingDocument<D extends { documentKey: string; status: string }>(invoice: { zatcaDocuments: D[] }): D | null {
  const latest = invoiceDocuments(invoice).at(-1);
  return latest && latest.status !== "REJECTED" ? latest : null;
}

/** Issued and not rejected: nothing on it may change. */
const isLocked = (invoice: { issuedAt: Date | null; zatcaDocuments: { documentKey: string; status: string }[] }) =>
  invoice.issuedAt !== null && invoiceDocuments(invoice).at(-1)?.status !== "REJECTED";

/** The credit note a correction made is still unanswered, so no new invoice is issued yet. */
const correctionPending = (invoice: { zatcaDocuments: { documentKey: string; status: string }[] }) =>
  invoice.zatcaDocuments.some(
    (document) =>
      document.documentKey.startsWith("CREDIT:correction-") &&
      (document.status === "PENDING" || document.status === "SUBMITTING"),
  );

async function lockUnit(tx: Tx, unitId: string): Promise<ZatcaUnit & { certificate: string }> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "ZatcaUnit" WHERE id = ${unitId} FOR UPDATE`);
  // Read again under the lock: the counter may have moved while this waited.
  const unit = await tx.zatcaUnit.findUniqueOrThrow({ where: { id: unitId } });
  if (unit.status !== "ACTIVE" || !unit.certificate) throw noUnit();
  if (unit.environment !== "PRODUCTION" && !testIssuingAllowed()) throw noUnit();
  return { ...unit, certificate: unit.certificate };
}

/** Whether units outside production may sign here. */
export const testIssuingAllowed = () => process.env.ZATCA_ALLOW_TEST_ISSUING === "1";

export const NO_UNIT = "The supplier has no active signing unit";

function noUnit() {
  const message = NO_UNIT;
  return new ZatcaError("NOT_READY", message, [{ field: "unit", message }]);
}

/** The unit that would sign for this supplier now. */
async function signingUnit(client: Pick<Tx, "zatcaUnit">, supplierKey: string) {
  return preferred(await client.zatcaUnit.findMany({ where: { supplierKey, status: "ACTIVE" } }));
}

/** Of one supplier's active units, the one that signs here. */
function preferred<T extends { environment: string }>(units: T[]): T | undefined {
  const environments = testIssuingAllowed() ? ["PRODUCTION", "SIMULATION", "SANDBOX"] : ["PRODUCTION"];
  return environments.map((name) => units.find((row) => row.environment === name)).find(Boolean);
}

/** The suppliers whose paid simplified drafts could be issued without a person, as things stand. */
export async function autoIssueSuppliers(scope?: string[]): Promise<string[]> {
  const units = await db.zatcaUnit.findMany({
    where: { status: "ACTIVE", certificate: { not: null }, ...(scope ? { supplierKey: { in: scope } } : {}) },
    select: { supplierKey: true, environment: true, vatNumber: true },
  });
  const profiles = await db.zatcaTaxProfile.findMany({
    where: { supplierKey: { in: units.map((unit) => unit.supplierKey) }, autoIssueSimplified: true },
  });
  return profiles
    .filter((profile) => {
      const { supplierKey } = profile;
      const unit = preferred(units.filter((row) => row.supplierKey === supplierKey));
      return (
        unit?.vatNumber === profile.vatNumber &&
        !supplierHoldReason(supplierKey, profile) &&
        (supplierKey === PLATFORM_SUPPLIER_KEY || !!profile.thirdPartyAcceptedAt)
      );
    })
    .map((profile) => profile.supplierKey);
}

async function issuingUnit(tx: Tx, supplierKey: string) {
  const unit = await signingUnit(tx, supplierKey);
  if (!unit) throw noUnit();
  return lockUnit(tx, unit.id);
}

function requireSameVatNumber(unit: ZatcaUnit, vatNumber: string | undefined | null) {
  if (unit.vatNumber !== vatNumber) {
    throw new ZatcaError("NOT_READY", "The signing unit belongs to another VAT number", [
      { field: "vatNumber", message: "Differs from the signing unit's VAT number" },
    ]);
  }
}

/** Printed beside the signed content and frozen with it; no part of the XML. */
type PrintExtras = {
  sellerNameEn: string;
  sellerAddressEn: InvoiceViewAddress;
  buyerNameEn: string | null;
  paymentTerms: string | null;
  bankDetails: string | null;
  footerNote: string | null;
};
type StoredModel = ZatcaDocumentModel & { print?: PrintExtras };

const englishAddress = (profile: ZatcaTaxProfile): InvoiceViewAddress => ({
  street: profile.streetEn,
  additionalStreet: profile.additionalStreet,
  buildingNumber: profile.buildingNumber,
  plotIdentification: profile.plotIdentification,
  district: profile.districtEn,
  city: profile.cityEn,
  postalZone: profile.postalZone,
  region: profile.region,
  countryCode: profile.countryCode,
});

/** The English name of a company buyer taken from its account, unless the supplier typed another name or number. */
function buyerEnglishName(invoice: {
  buyerDetails: Prisma.JsonValue;
  order: { company: { nameEn: string; nameAr: string | null; vatNumber: string | null; crNumber: string | null } | null };
}) {
  const { company } = invoice.order;
  if (!company) return null;
  // Saved corrections keep the account's name when only other details were changed.
  const saved = invoice.buyerDetails as ZatcaParty | null;
  if (!saved) return company.nameEn;
  const differs = (typed: string | undefined, account: string | null) => !!typed && !!account && typed !== account;
  const other =
    saved.name !== (company.nameAr?.trim() || company.nameEn) ||
    differs(saved.vatNumber, company.vatNumber) ||
    differs(saved.id?.value, company.crNumber);
  return other ? null : company.nameEn;
}

function printExtras(profile: ZatcaTaxProfile, invoice: LockedInvoice): PrintExtras {
  return {
    sellerNameEn: profile.legalNameEn,
    sellerAddressEn: englishAddress(profile),
    buyerNameEn: buyerEnglishName(invoice),
    paymentTerms: invoice.paymentTerms ?? profile.paymentTerms,
    bankDetails: profile.bankDetails,
    footerNote: profile.footerNote,
  };
}

/** Takes the next number on the locked unit's chain, signs, stores and advances the chain. */
async function signAndStore(
  tx: Tx,
  input: {
    unit: ZatcaUnit & { certificate: string };
    invoice: LockedInvoice;
    model: Omit<ZatcaDocumentModel, "number" | "icv" | "previousHash" | "issueDate" | "issueTime">;
    documentKey: string;
    originalDocumentId?: string;
    reason?: string;
    actorId: string | null;
    print?: PrintExtras;
  },
) {
  const { unit, invoice } = input;
  const supplierKey = issuerOf(invoice);
  // Nothing in the database ties a document's unit, invoice and supplier together.
  if (unit.supplierKey !== supplierKey) throw new ZatcaError("CONFLICT", "The signing unit belongs to another supplier");

  const now = new Date();
  const { date, time } = riyadhDateTime(now);
  const icv = unit.lastIcv + 1;
  const kind = input.model.kind === "381" ? "CRN" : "INV";
  const model: ZatcaDocumentModel = {
    ...input.model,
    number: `${NUMBER_PREFIX[unit.environment]}${kind}-${String(icv).padStart(6, "0")}`,
    issueDate: date,
    issueTime: time,
    icv,
    previousHash: unit.lastHash ?? FIRST_PREVIOUS_HASH,
  };
  const issues = validateModel(model);
  if (issues.length) {
    const summary = issues.map((issue) => `${issue.field}: ${issue.message}`).join("; ");
    throw new ZatcaError("NOT_READY", `The document is missing details. ${summary}`, issues);
  }

  let signed: ReturnType<typeof signInvoice>;
  try {
    const signer = openSigner(unit.sealedKey, { supplierKey, environment: unit.environment });
    signed = signInvoice(model, { certificate: unit.certificate, signSha256: signer.signSha256 }, now);
  } catch (error) {
    console.error(`[zatca] signing failed for unit ${unit.id}: ${errorTag(error)}`);
    throw new ZatcaError("NOT_READY", "The document could not be signed; check the signing unit");
  }

  const amount = (value: Halalas) => new Prisma.Decimal(formatAmount(value));
  const document = await tx.zatcaDocument.create({
    data: {
      unitId: unit.id,
      taxInvoiceId: invoice.id,
      supplierKey,
      documentKey: input.documentKey,
      typeCode: model.kind,
      profile: model.profile,
      number: model.number,
      uuid: model.uuid,
      icv,
      previousHash: model.previousHash,
      hash: signed.hash,
      signedXml: signed.xml,
      qrCode: signed.qr,
      model: { ...model, print: input.print } as unknown as Prisma.InputJsonValue,
      netAmount: amount(signed.totals.taxExclusive),
      vatAmount: amount(signed.totals.tax),
      totalAmount: amount(signed.totals.payable),
      originalDocumentId: input.originalDocumentId,
      reason: input.reason,
      isTest: unit.environment !== "PRODUCTION",
      issuedById: input.actorId,
      issuedAt: now,
    },
  });
  await tx.zatcaUnit.update({ where: { id: unit.id }, data: { lastIcv: icv, lastHash: signed.hash } });
  await audit(tx, invoice, input.actorId, "CREATE", { documentId: document.id, number: model.number, typeCode: model.kind, icv });
  return document;
}

async function audit(
  tx: Tx,
  invoice: LockedInvoice,
  actorId: string | null,
  action: "CREATE" | "UPDATE",
  after: Prisma.InputJsonObject,
) {
  await tx.auditLog.create({
    data: { actorId, sellerId: invoice.sellerId, entityType: "TaxInvoice", entityId: invoice.id, action, after },
  });
}

export function sellerParty(profile: ZatcaTaxProfile): ZatcaDocumentModel["seller"] {
  // Complete: the caller has checked profileIssues.
  return {
    name: profile.legalNameAr,
    vatNumber: profile.vatNumber!,
    id: { scheme: profile.idScheme as ZatcaIdScheme, value: profile.idNumber! },
    address: {
      street: profile.streetAr!,
      additionalStreet: profile.additionalStreet ?? undefined,
      buildingNumber: profile.buildingNumber,
      plotIdentification: profile.plotIdentification!,
      district: profile.districtAr!,
      city: profile.cityAr!,
      postalZone: profile.postalZone,
      region: profile.region ?? undefined,
      countryCode: profile.countryCode,
    },
  };
}

/** What the supplier entered; otherwise only what the account holds, never an invented field. */
function buyerParty(invoice: LockedInvoice): ZatcaParty | undefined {
  if (invoice.buyerDetails) return invoice.buyerDetails as unknown as ZatcaParty;
  const { company, user } = invoice.order;
  if (company) {
    const crNumber = company.crNumber && /^\d{10}$/.test(company.crNumber) ? company.crNumber : null;
    return {
      name: company.nameAr?.trim() || company.nameEn,
      vatNumber: company.vatNumber || undefined,
      id: crNumber ? { scheme: "CRN", value: crNumber } : undefined,
    };
  }
  const name = `${user.firstName} ${user.lastName}`.trim().slice(0, 127);
  return name ? { name } : undefined;
}

/** Re-proves that a named person currently owns this supplier, or is a current platform admin. */
async function requireInvoiceActor(tx: Tx, supplierKey: string, actorId: string | null) {
  // A null actor is the existing unattended path. issueInvoice separately
  // enforces the seller's third-party consent before signing in that case.
  if (actorId === null) return;
  if (supplierKey === PLATFORM_SUPPLIER_KEY) {
    await requireCurrentAdminActor(tx, actorId);
    return;
  }
  await requireCurrentSellerActor(tx, actorId, supplierKey, "settings.manage");
}

function invoiceLines(invoice: LockedInvoice): { lines: ZatcaLine[]; chargedTotal: Halalas } {
  const snapshot = invoice.sellerSnapshot as {
    lines?: InvoiceSnapshotLine[];
    delivery?: InvoiceSnapshotDelivery;
  };
  const saved = snapshot.lines ?? [];
  const lines: ZatcaLine[] = saved.map((line) => {
    const { quantity, unitPrice, discount } = invoiceLineMoney(line);
    return { name: line.nameAr, quantity, unitPrice, discount, vatRate: 15 };
  });
  if (snapshot.delivery) {
    lines.push({ name: DELIVERY_LINE_NAME, quantity: 1, unitPrice: toHalalas(snapshot.delivery.amount), discount: 0, vatRate: 15 });
  }
  const rows = [...saved, ...(snapshot.delivery ? [snapshot.delivery] : [])];
  return { lines, chargedTotal: rows.reduce((sum, row) => sum + toHalalas(row.total), 0) };
}

const PAYMENT_MEANS: Partial<Record<string, ZatcaDocumentModel["paymentMeansCode"]>> = {
  BANK_TRANSFER: "30",
  MADA: "48",
  CREDIT_CARD: "48",
  APPLE_PAY: "48",
};

export async function issueInvoice(input: {
  taxInvoiceId: string;
  supplierKey: string;
  actorId: string | null;
}): Promise<{ documentId: string }> {
  const { actorId } = input;
  const supplierKey = issuerKey(input.supplierKey);
  const made = await db.$transaction(async (tx) => {
    const invoice = await lockInvoice(tx, input.taxInvoiceId, supplierKey);
    await requireInvoiceActor(tx, supplierKey, actorId);
    if (isLocked(invoice)) throw new ZatcaError("CONFLICT", "The invoice has already been issued");
    if (invoice.order.status === "CANCELLED") throw new ZatcaError("NOT_READY", "A cancelled order is not invoiced");
    // Should the authority refuse that note, the previous invoice stands again and a new one would bill twice.
    if (correctionPending(invoice)) {
      throw new ZatcaError(
        "NOT_READY",
        "The credit note for the previous invoice has not been accepted yet; issue the new invoice after that",
      );
    }

    // Such a draft has no delivery row and no line ids, so it is never signed.
    if (!invoice.supplierKey && !invoice.zatcaDocuments.length) return { legacy: true as const, orderId: invoice.orderId };

    // Checked again now: the profile may have changed since payment.
    const profile = await tx.zatcaTaxProfile.findUnique({ where: { supplierKey } });
    const supplierHold = supplierHoldReason(supplierKey, profile);
    const holds = [
      ...orderHoldReasons(invoice.order),
      // The lines being signed are the ones saved on the draft.
      ...itemHoldReasons((invoice.sellerSnapshot as { lines?: InvoiceSnapshotLine[] }).lines ?? []),
      ...(supplierHold ? [supplierHold] : []),
    ];
    // Without a person, the platform signs in a seller's name only if the seller agreed to that.
    if (actorId === null && supplierKey !== PLATFORM_SUPPLIER_KEY && !profile?.thirdPartyAcceptedAt) {
      holds.push(ACCEPT_INVOICE);
    }
    if (holds.length) {
      throw new ZatcaError("NOT_READY", holds.join("; "), [
        ...holds.map((message) => ({ field: "invoice", message })),
        ...(supplierHold ? profileIssues(profile) : []),
      ]);
    }
    const supplier = profile!;
    const unit = await issuingUnit(tx, supplierKey);
    requireSameVatNumber(unit, supplier.vatNumber);

    const buyer = buyerParty(invoice);
    const standard = !!invoice.order.companyId || !!buyer?.vatNumber;
    const previous = invoiceDocuments(invoice).length;
    const document = await signAndStore(tx, {
      unit,
      invoice,
      actorId,
      documentKey: `INVOICE:${previous + 1}`,
      print: printExtras(supplier, invoice),
      model: {
        kind: "388",
        profile: standard ? "STANDARD" : "SIMPLIFIED",
        uuid: previous ? randomUUID() : invoice.invoiceUuid,
        seller: sellerParty(supplier),
        buyer,
        thirdParty: supplierKey !== PLATFORM_SUPPLIER_KEY && !!supplier.thirdPartyAcceptedAt,
        supplyDate: invoice.supplyDate ? riyadhDateTime(invoice.supplyDate).date : undefined,
        paymentMeansCode: PAYMENT_MEANS[invoice.order.paymentMethod ?? ""] ?? "1",
        note: invoice.notes ?? undefined,
        orderReference: invoice.purchaseOrderRef ?? undefined,
        ...invoiceLines(invoice),
      },
    });
    await tx.taxInvoice.update({
      where: { id: invoice.id },
      data: {
        invoiceNo: document.number,
        invoiceUuid: document.uuid,
        invoiceType: document.profile,
        // What was signed: VAT is rounded once per document, not line by line as on the draft.
        totalAmount: document.totalAmount,
        vatAmount: document.vatAmount,
        netAmount: document.netAmount,
        signedXml: document.signedXml,
        qrCode: document.qrCode,
        invoiceHash: document.hash,
        icv: document.icv,
        previousInvoiceHash: document.previousHash,
        issuedAt: document.issuedAt,
        submissionStatus: "READY",
        holdReason: voidedNoteHold(invoice.zatcaDocuments),
      },
    });
    return { legacy: false as const, documentId: document.id, orderId: invoice.orderId };
  }, TX_OPTIONS);

  if (made.legacy) return refuseLegacyDraft(input.taxInvoiceId, made.orderId);
  // A refund made before the invoice existed is credited as soon as it does. An
  // administrator issuing for the platform leaves every seller's invoice as it is.
  await reconcileCreditNotes(made.orderId, actorId === null ? undefined : { supplierKey, actorId }, {
    ownOnly: actorId !== null && issuerKey(supplierKey) === PLATFORM_SUPPLIER_KEY,
  });
  return { documentId: made.documentId };
}

/** Holds an old draft, groups its order again, and says so. */
async function refuseLegacyDraft(taxInvoiceId: string, orderId: string): Promise<never> {
  await db.taxInvoice.updateMany({ where: { id: taxInvoiceId, supplierKey: null }, data: { holdReason: LEGACY_DRAFT } });
  let outcome = "it has been drafted again, so check it and issue it";
  try {
    await redraftOrder(orderId);
  } catch (error) {
    console.error(`[zatca] order ${orderId} was not redrafted: ${errorTag(error)}`);
    outcome = "it could not be drafted again";
  }
  throw new ZatcaError("NOT_READY", `${LEGACY_DRAFT}; ${outcome}`);
}

/** When the order was first paid for, if a payment says. */
async function firstPaidAt(orderId: string): Promise<Date | null> {
  const payment = await db.payment.findFirst({
    where: { orderId, paidAt: { not: null } },
    orderBy: { paidAt: "asc" },
    select: { paidAt: true },
  });
  return payment?.paidAt ?? null;
}

/**
 * After payment: issues the simplified invoices that need nothing from anyone.
 * A sale paid before its unit was activated is left for a person, so turning a
 * unit on, or retrying later, never signs old orders by itself.
 */
export async function autoIssueForOrder(orderId: string): Promise<string[]> {
  const issued: string[] = [];
  try {
    const legacy = await db.taxInvoice.findFirst({
      where: { orderId, supplierKey: null, issuedAt: null, zatcaDocuments: { none: {} } },
      select: { id: true },
    });
    if (legacy) await redraftOrder(orderId);
    const paidAt = await firstPaidAt(orderId);
    const drafts = await db.taxInvoice.findMany({
      // An invoice with a document has been issued before; a person decides what happens next.
      where: { orderId, issuedAt: null, invoiceType: "SIMPLIFIED", zatcaDocuments: { none: {} } },
      orderBy: { createdAt: "asc" },
    });
    for (const draft of drafts) {
      const supplierKey = issuerOf(draft);
      try {
        const profile = await db.zatcaTaxProfile.findUnique({ where: { supplierKey } });
        if (profile && !profile.autoIssueSimplified) continue;
        const unit = await signingUnit(db, supplierKey);
        if (unit && !(paidAt && unit.activatedAt && paidAt >= unit.activatedAt)) {
          // Say so, without hiding another reason already on the draft.
          await db.taxInvoice.updateMany({
            where: { id: draft.id, issuedAt: null, OR: [{ holdReason: null }, { holdReason: noUnit().message }] },
            data: { holdReason: PAID_BEFORE_UNIT },
          });
          continue;
        }
        issued.push((await issueInvoice({ taxInvoiceId: draft.id, supplierKey, actorId: null })).documentId);
      } catch (error) {
        if (error instanceof ZatcaError && error.code === "CONFLICT") continue;
        if (!(error instanceof ZatcaError)) console.error(`[zatca] invoice ${draft.id} was not issued: ${errorTag(error)}`);
        await db.taxInvoice.updateMany({
          where: { id: draft.id, issuedAt: null },
          data: { holdReason: error instanceof ZatcaError ? error.message : AUTO_FAILED },
        });
      }
    }
  } catch (error) {
    console.error(`[zatca] automatic issuing failed for order ${orderId}: ${errorTag(error)}`);
  }
  return issued;
}

/** Trimmed text, null when blank; refused when longer than the document can carry. */
function optionalText(field: string, value: string | null | undefined, max: number): string | null {
  const text = value?.trim() ?? "";
  if (text.length > max) {
    throw new ZatcaError("INVALID", `${field} is too long`, [{ field, message: `Must be at most ${max} characters` }]);
  }
  return text || null;
}

/** Only the party fields a document carries, trimmed. Formats are checked when issuing. */
function cleanBuyer(details: ZatcaParty): ZatcaParty {
  const text = (field: string, value: string | undefined) => optionalText(`buyerDetails.${field}`, value, 127) ?? undefined;
  const { address, id } = details;
  return {
    name: text("name", details.name) ?? "",
    vatNumber: text("vatNumber", details.vatNumber),
    id: id && text("id.value", id.value) ? { scheme: id.scheme, value: text("id.value", id.value)! } : undefined,
    address: address && {
      street: text("address.street", address.street) ?? "",
      additionalStreet: text("address.additionalStreet", address.additionalStreet),
      buildingNumber: text("address.buildingNumber", address.buildingNumber) ?? "",
      plotIdentification: text("address.plotIdentification", address.plotIdentification),
      district: text("address.district", address.district) ?? "",
      city: text("address.city", address.city) ?? "",
      postalZone: text("address.postalZone", address.postalZone) ?? "",
      region: text("address.region", address.region),
      countryCode: (text("address.countryCode", address.countryCode) ?? "").toUpperCase(),
    },
  };
}

export async function updateInvoiceDraft(input: {
  taxInvoiceId: string;
  supplierKey: string;
  actorId: string;
  patch: {
    supplyDate?: Date | null;
    purchaseOrderRef?: string | null;
    paymentTerms?: string | null;
    notes?: string | null;
    buyerDetails?: ZatcaParty | null;
  };
}): Promise<void> {
  const { patch } = input;
  const data: Prisma.TaxInvoiceUpdateInput = {};
  if (patch.supplyDate !== undefined) {
    if (patch.supplyDate && Number.isNaN(patch.supplyDate.getTime())) {
      throw new ZatcaError("INVALID", "The supply date is not a date", [{ field: "supplyDate", message: "Not a date" }]);
    }
    data.supplyDate = patch.supplyDate;
  }
  if (patch.purchaseOrderRef !== undefined) {
    data.purchaseOrderRef = optionalText("purchaseOrderRef", patch.purchaseOrderRef, 127);
  }
  if (patch.paymentTerms !== undefined) data.paymentTerms = optionalText("paymentTerms", patch.paymentTerms, 1000);
  if (patch.notes !== undefined) data.notes = optionalText("notes", patch.notes, 1000);
  const buyer = patch.buyerDetails && cleanBuyer(patch.buyerDetails);
  if (patch.buyerDetails !== undefined) {
    data.buyerDetails = buyer ? (buyer as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
  }

  await db.$transaction(async (tx) => {
    const invoice = await lockInvoice(tx, input.taxInvoiceId, input.supplierKey);
    await requireInvoiceActor(tx, issuerKey(input.supplierKey), input.actorId);
    if (isLocked(invoice)) {
      throw new ZatcaError("CONFLICT", "An issued invoice cannot be edited; correct it with a credit note");
    }
    const details = patch.buyerDetails === undefined ? (invoice.buyerDetails as ZatcaParty | null) : buyer;
    data.invoiceType = invoice.order.companyId || details?.vatNumber ? "STANDARD" : "SIMPLIFIED";
    await tx.taxInvoice.update({ where: { id: invoice.id }, data });
    await audit(tx, invoice, input.actorId, "UPDATE", { fields: Object.keys(data) });
  }, TX_OPTIONS);
}

function requireReason(reason: string): string {
  const text = reason?.trim() ?? "";
  if (!text || text.length > 127) {
    throw new ZatcaError("INVALID", "A reason of up to 127 characters is required", [
      { field: "reason", message: "1 to 127 characters" },
    ]);
  }
  return text;
}

function invalidAmount(message: string) {
  return new ZatcaError("INVALID", message, [{ field: "amount", message }]);
}

/** The amount in halalas, or undefined for everything not yet credited. */
function creditAmount(amount: string | undefined): Halalas | undefined {
  if (amount === undefined) return undefined;
  let halalas = 0;
  try {
    halalas = toHalalas(amount.trim());
  } catch {
    throw invalidAmount("The amount is not a number");
  }
  if (halalas <= 0) throw invalidAmount("The amount must be above zero");
  return halalas;
}

/** A credit note against a locked, issued invoice; the same source gives the same note. */
async function creditNote(
  tx: Tx,
  invoice: LockedInvoice,
  input: {
    sourceId: string;
    reason: string;
    amount?: Halalas;
    capToRemaining?: boolean;
    actorId: string | null;
    byHand?: boolean;
  },
): Promise<string> {
  const original = standingDocument(invoice);
  if (!invoice.issuedAt || !original) throw new ZatcaError("NOT_READY", "Only an issued invoice can be credited");

  const prefix = `CREDIT:${input.sourceId}:`;
  const live = invoice.zatcaDocuments.filter(
    (document) => document.originalDocumentId === original.id && document.status !== "REJECTED",
  );
  const already = live.find((document) => document.documentKey.startsWith(prefix));
  if (already) return already.id;

  const total = toHalalas(original.totalAmount);
  const remaining = total - live.reduce((sum, document) => sum + toHalalas(document.totalAmount), 0);
  if (remaining <= 0) throw new ZatcaError("CONFLICT", "The invoice has already been credited in full");
  if (input.byHand) await requireRefundsCredited(tx, invoice, live);
  let amount = input.amount ?? remaining;
  if (amount > remaining) {
    if (!input.capToRemaining) throw invalidAmount("The amount is more than is left to credit on this invoice");
    amount = remaining;
  }

  // The callers pass an actor for a seller's invoice only when it is that seller's own user.
  const supplierKey = issuerOf(invoice);
  if (input.actorId === null && supplierKey !== PLATFORM_SUPPLIER_KEY) {
    const profile = await tx.zatcaTaxProfile.findUnique({ where: { supplierKey } });
    if (!profile?.thirdPartyAcceptedAt) throw new ZatcaError("NOT_READY", ACCEPT_CREDIT);
  }

  // The note stays with whoever issued the original, on the same unit and chain.
  const unit = await lockUnit(tx, original.unitId);
  const source = original.model as unknown as ZatcaDocumentModel;
  requireSameVatNumber(unit, source.seller.vatNumber);
  const body: Pick<ZatcaDocumentModel, "lines" | "chargedTotal"> =
    amount === total
      ? { lines: source.lines, chargedTotal: source.chargedTotal }
      : {
          lines: [
            {
              name: REFUND_LINE_NAME,
              quantity: 1,
              unitPrice: Number(divideHalfUp(BigInt(amount) * 100n, 115n)),
              discount: 0,
              vatRate: 15,
            },
          ],
          chargedTotal: amount,
        };
  const earlier = invoice.zatcaDocuments.filter((document) => document.documentKey.startsWith(prefix)).length;
  const note = await signAndStore(tx, {
    unit,
    invoice,
    actorId: input.actorId,
    documentKey: `${prefix}${earlier + 1}`,
    originalDocumentId: original.id,
    reason: input.reason,
    print: (original.model as unknown as StoredModel).print,
    model: {
      kind: "381",
      profile: original.profile,
      uuid: randomUUID(),
      seller: source.seller,
      buyer: source.buyer,
      thirdParty: source.thirdParty,
      supplyDate: source.supplyDate,
      paymentMeansCode: source.paymentMeansCode,
      orderReference: source.orderReference,
      reference: { number: original.number, issueDate: source.issueDate, reason: input.reason },
      ...body,
    },
  });
  return note.id;
}

const refundSelect = {
  id: true,
  amount: true,
  returnRequest: { select: { sellerId: true, items: { select: { orderItemId: true } } } },
} satisfies Prisma.RefundSelect;
type CompletedRefund = Prisma.RefundGetPayload<{ select: typeof refundSelect }>;

/** The invoice a refund is credited against; undefined when that cannot be told. */
function invoiceForRefund<T extends { supplierKey: string | null; sellerId: string | null; sellerSnapshot: Prisma.JsonValue }>(
  refund: CompletedRefund,
  invoices: T[],
): T | undefined {
  const returned = refund.returnRequest;
  if (!returned) return invoices.length === 1 ? invoices[0] : undefined;
  const itemIds = new Set(returned.items.map((item) => item.orderItemId));
  return (
    invoices.find((row) =>
      (row.sellerSnapshot as { lines?: InvoiceSnapshotLine[] }).lines?.some((line) => itemIds.has(line.orderItemId)),
    ) ??
    invoices.find((row) => row.sellerId === returned.sellerId || row.supplierKey === lateSupplyKey(returned.sellerId))
  );
}

/** A note made by hand must not stand in for one a refund is still owed: the refund would be credited twice. */
async function requireRefundsCredited(tx: Tx, invoice: LockedInvoice, live: Document[]) {
  if (isCancelled(invoice.order.status)) return;
  if (await refundOwed(tx, invoice, live)) {
    throw new ZatcaError("CONFLICT", "A completed refund on this invoice has no credit note yet; make that one first");
  }
}

/** A completed refund that falls to this invoice and has no credit note of its own. */
async function refundOwed(
  client: Pick<Tx, "order">,
  invoice: { id: string; orderId: string },
  live: { documentKey: string }[],
): Promise<boolean> {
  const order = await client.order.findUniqueOrThrow({
    where: { id: invoice.orderId },
    select: {
      refunds: { where: { status: "COMPLETED" }, select: refundSelect },
      taxInvoices: { select: { id: true, supplierKey: true, sellerId: true, sellerSnapshot: true } },
    },
  });
  return order.refunds.some(
    (refund) =>
      invoiceForRefund(refund, order.taxInvoices)?.id === invoice.id &&
      !live.some((document) => document.documentKey.startsWith(`CREDIT:${refund.id}:`)),
  );
}

export async function issueCreditNote(input: {
  taxInvoiceId: string;
  supplierKey: string;
  sourceId: string;
  reason: string;
  /** Gross, VAT included; omitted credits everything not yet credited. */
  amount?: string;
  actorId: string | null;
}): Promise<{ documentId: string }> {
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(input.sourceId)) {
    throw new ZatcaError("INVALID", "The credit note needs a source id of letters, digits, dots and dashes");
  }
  // The automatic notes use these; a manual one that took their shape would pre-empt them.
  if (/^(correction|order)-/i.test(input.sourceId)) {
    throw new ZatcaError("INVALID", "A source id may not start with \"correction-\" or \"order-\"");
  }
  const sourceId = `manual-${input.sourceId}`;
  const reason = requireReason(input.reason);
  const amount = creditAmount(input.amount);
  return db.$transaction(async (tx) => {
    const invoice = await lockInvoice(tx, input.taxInvoiceId, input.supplierKey);
    await requireInvoiceActor(tx, issuerKey(input.supplierKey), input.actorId);
    const note = { sourceId, reason, amount, actorId: input.actorId, byHand: true };
    const documentId = await creditNote(tx, invoice, note);
    if (invoice.holdReason?.startsWith(VOIDED_NOTE)) {
      await tx.taxInvoice.update({ where: { id: invoice.id }, data: { holdReason: null } });
    }
    return { documentId };
  }, TX_OPTIONS);
}

/** The authority has refused this source's note against the invoice that stands now. */
function wasRefused(invoice: LockedInvoice, sourceId: string): boolean {
  const original = standingDocument(invoice);
  return invoice.zatcaDocuments.some(
    (document) =>
      document.status === "REJECTED" &&
      document.originalDocumentId === original?.id &&
      document.documentKey.startsWith(`CREDIT:${sourceId}:`),
  );
}

/**
 * Makes the credit notes an order's refunds and cancellation call for. Safe to
 * repeat: each source is credited once. An invoice not yet issued is left for
 * issueInvoice, which calls this.
 *
 * A seller's note is signed without a person only if the seller accepted
 * platform invoicing. `person` signs the invoices of their own supplier: a
 * non-null actorId with a seller's supplierKey means that seller's own user, so
 * pass it from the seller's session only, never for an administrator.
 *
 * `unattended` (the scheduled sweep) does not sign again a note the authority
 * refused: it would be refused again, every day.
 *
 * `ownOnly` leaves every invoice that is not `person`'s as it is: no note and no
 * reason to hold. An administrator acts with it, for the platform.
 */
export async function reconcileCreditNotes(
  orderId: string,
  person?: { supplierKey: string; actorId: string },
  options: { retry?: boolean; ownOnly?: boolean } = {},
): Promise<string[]> {
  const notes: string[] = [];
  const isOwn = (invoice: { supplierKey: string | null; sellerId: string | null }) =>
    !!person && issuerKey(person.supplierKey) === issuerOf(invoice);
  try {
    const order = await db.order.findUnique({
      where: { id: orderId },
      select: {
        status: true,
        refunds: { where: { status: "COMPLETED" }, orderBy: { createdAt: "asc" }, select: refundSelect },
        taxInvoices: {
          select: { id: true, supplierKey: true, sellerId: true, issuedAt: true, sellerSnapshot: true },
        },
      },
    });
    if (!order) return notes;

    type Invoice = (typeof order.taxInvoices)[number];
    type Credit = { invoice: Invoice; sourceId: string; reason: string; amount?: Halalas };
    const credits: Credit[] = [];
    const unmatched: string[] = [];
    if (isCancelled(order.status)) {
      for (const invoice of order.taxInvoices) {
        credits.push({ invoice, sourceId: `order-${orderId}`, reason: "Order cancelled" });
      }
    } else {
      for (const refund of order.refunds) {
        const invoice = invoiceForRefund(refund, order.taxInvoices);
        if (!invoice) {
          unmatched.push(refund.id);
          continue;
        }
        credits.push({ invoice, sourceId: refund.id, reason: "Goods returned and refunded", amount: toHalalas(refund.amount) });
      }
    }

    for (const { invoice, sourceId, reason, amount } of credits) {
      const own = isOwn(invoice);
      if (!invoice.issuedAt || (options.ownOnly && !own)) continue;
      // A note the authority refused is signed again only when its own supplier asks for that.
      const again = !!options.retry && own;
      const actorId = own ? person!.actorId : null;
      try {
        const noteId = await db.$transaction(async (tx) => {
          const locked = await lockInvoice(tx, invoice.id, supplierKeyOf(invoice));
          if (!again && wasRefused(locked, sourceId)) return null;
          return creditNote(tx, locked, { sourceId, reason, amount, capToRemaining: true, actorId });
        }, TX_OPTIONS);
        if (!noteId) continue;
        notes.push(noteId);
        await db.taxInvoice.updateMany({
          where: {
            id: invoice.id,
            holdReason: { startsWith: CREDIT_HOLD },
            // A refusal stays shown: another source's note existing does not answer it.
            ...(again ? {} : { NOT: { holdReason: { contains: REFUSED_NOTE } } }),
          },
          data: { holdReason: null },
        });
      } catch (error) {
        if (error instanceof ZatcaError && error.code === "CONFLICT") continue;
        console.error(`[zatca] credit note for invoice ${invoice.id} was not issued: ${errorTag(error)}`);
        await db.taxInvoice.updateMany({
          where: { id: invoice.id },
          data: { holdReason: `${CREDIT_HOLD}: ${error instanceof ZatcaError ? error.message : CREDIT_FAILED}` },
        });
      }
    }
    // Last, so that a note issued above does not clear it.
    const only = options.ownOnly ? order.taxInvoices.filter(isOwn).map((invoice) => invoice.id) : undefined;
    for (const refundId of unmatched) await holdUnmatchedRefund(orderId, refundId, only);
  } catch (error) {
    console.error(`[zatca] credit notes could not be reconciled for order ${orderId}: ${errorTag(error)}`);
  }
  return notes;
}

/** Makes the notes that waited for a seller's consent and returns their ids, so they can be sent. Never throws. */
export async function reconcileSellerCreditNotes(sellerId: string): Promise<string[]> {
  const notes: string[] = [];
  try {
    const rows = await db.taxInvoice.findMany({
      where: {
        sellerId,
        issuedAt: { not: null },
        order: { OR: [{ status: { in: ["CANCELLED", "REFUNDED"] } }, { refunds: { some: { status: "COMPLETED" } } }] },
      },
      distinct: ["orderId"],
      select: { orderId: true },
    });
    for (const { orderId } of rows) notes.push(...(await reconcileCreditNotes(orderId)));
  } catch (error) {
    console.error(`[zatca] credit notes of seller ${sellerId} were not reconciled: ${errorTag(error)}`);
  }
  return notes;
}

/** A refund no invoice can be picked for is shown on all of the order's invoices. */
async function holdUnmatchedRefund(orderId: string, refundId: string, only?: string[]) {
  console.error(`[zatca] no invoice matches refund ${refundId}; no credit note`);
  const text = `${CREDIT_HOLD}: refund ${refundId} could not be matched to an invoice; credit it by hand`;
  const rows = await db.taxInvoice.findMany({
    where: { orderId, ...(only ? { id: { in: only } } : {}) },
    select: { id: true, holdReason: true },
  });
  for (const row of rows) {
    if (row.holdReason?.includes(text)) continue;
    await db.taxInvoice.update({
      where: { id: row.id },
      data: { holdReason: [row.holdReason, text].filter(Boolean).join("; ") },
    });
  }
}

/**
 * Credits the standing invoice in full and reopens the draft, so that a corrected
 * invoice can be issued in its place. Refunds are credited again against the new
 * one when it is issued.
 */
export async function correctInvoice(input: {
  taxInvoiceId: string;
  supplierKey: string;
  reason: string;
  actorId: string;
}): Promise<{ documentId: string }> {
  const reason = requireReason(input.reason);
  return db.$transaction(async (tx) => {
    const invoice = await lockInvoice(tx, input.taxInvoiceId, input.supplierKey);
    await requireInvoiceActor(tx, issuerKey(input.supplierKey), input.actorId);
    const original = standingDocument(invoice);
    if (!invoice.issuedAt || !original) throw new ZatcaError("NOT_READY", "Only an issued invoice can be corrected");
    if (isCancelled(invoice.order.status)) {
      throw new ZatcaError("CONFLICT", "A cancelled order is not invoiced again");
    }
    const source = { sourceId: `correction-${original.id}`, reason, actorId: input.actorId };
    const documentId = await creditNote(tx, invoice, source);
    await tx.taxInvoice.update({
      where: { id: invoice.id },
      data: {
        invoiceNo: null,
        issuedAt: null,
        signedXml: null,
        qrCode: null,
        invoiceHash: null,
        previousInvoiceHash: null,
        icv: null,
        submissionStatus: "DRAFT",
        holdReason: voidedNoteHold(invoice.zatcaDocuments),
        zatcaRequestId: null,
        zatcaStatusCode: null,
        zatcaResponse: Prisma.DbNull,
        submittedAt: null,
        acceptedAt: null,
      },
    });
    await audit(tx, invoice, input.actorId, "UPDATE", { corrected: original.number, reason });
    return { documentId };
  }, TX_OPTIONS);
}

// ---------------------------------------------------------------------------
// Reading: what one supplier's invoice pages show, and what a buyer is given.
// Callers authorise the actor for the supplier key, as above.

export type InvoiceViewScope = { supplierKey: string };

/** The signed-in buyer, from the session: `companyId` only from a durable membership, never from the request. */
export type InvoiceBuyer = { userId: string; companyId?: string | null };

const viewInclude = {
  ...invoiceInclude,
  zatcaDocuments: { include: { unit: { select: { environment: true } } } },
} satisfies Prisma.TaxInvoiceInclude;
type ReadInvoice = Prisma.TaxInvoiceGetPayload<{ include: typeof viewInclude }>;
type ReadDocument = ReadInvoice["zatcaDocuments"][number];

const invoiceNotFound = () => new ZatcaError("NOT_FOUND", "Invoice not found");

/**
 * What a buyer may be given: a standard document once ZATCA has cleared it and
 * the cleared XML is held, a simplified one once issued, and never a rejected or
 * voided one. A standard document is REPORTED only when clearance answered 303,
 * switched off (see `send` in zatca-submission): it is then accepted as it is,
 * with our XML and QR.
 */
export const BUYER_DOCUMENTS = {
  OR: [
    { profile: "STANDARD", status: "CLEARED", clearedXml: { not: null } },
    { profile: "STANDARD", status: "REPORTED", isTest: false },
    { profile: "SIMPLIFIED", status: { not: "REJECTED" } },
  ],
} satisfies Prisma.ZatcaDocumentWhereInput;

/** The orders this buyer owns, narrowed to what a page is showing. */
function buyerOrders({ userId, companyId }: InvoiceBuyer, narrow: Prisma.OrderWhereInput = {}): Prisma.OrderWhereInput {
  // Prisma drops an undefined filter, which would match everybody's orders.
  if (!userId) return { id: { in: [] } };
  return { AND: [readableOrderScope(userId, companyId), narrow] };
}

/** The buyer's invoice, and the document asked for (else the standing one) if they may have it. */
async function readForBuyer(taxInvoiceId: string, buyer: InvoiceBuyer, documentId?: string) {
  const invoice = await db.taxInvoice.findFirst({
    where: { id: taxInvoiceId, order: buyerOrders(buyer) },
    include: viewInclude,
  });
  if (!invoice) return null;
  const wanted = documentId ?? standingDocument(invoice)?.id;
  // The row served is the one the rule passed: a clearance recorded since the
  // invoice was read must not leave the XML and QR from before it.
  const document = wanted
    ? await db.zatcaDocument.findFirst({
        where: { id: wanted, taxInvoiceId, ...BUYER_DOCUMENTS },
        include: viewInclude.zatcaDocuments.include,
      })
    : null;
  return { invoice, document: document ?? undefined };
}

/**
 * The XML a buyer downloads: ZATCA's cleared XML where it cleared the document,
 * ours where it was reported or is still on its way. Null when they may not have it.
 */
export async function getBuyerInvoiceXml(
  taxInvoiceId: string,
  buyer: InvoiceBuyer,
  documentId?: string,
): Promise<{ number: string; supplierVatNumber?: string; xml: string } | null> {
  const found = await readForBuyer(taxInvoiceId, buyer, documentId);
  if (!found) return null;
  const { invoice, document } = found;
  if (document) {
    return {
      number: document.number,
      supplierVatNumber: (document.model as unknown as StoredModel).seller.vatNumber,
      xml: document.status === "CLEARED" ? document.clearedXml! : document.signedXml,
    };
  }
  if (documentId || !acceptedBeforeDocuments(invoice, invoice.zatcaDocuments.length)) return null;
  return { number: invoice.invoiceNo ?? invoice.id, xml: invoice.signedXml! };
}

export type BuyerDocument = {
  id: string;
  taxInvoiceId: string;
  number: string;
  kind: "INVOICE" | "CREDIT_NOTE";
  total: string;
  currency: string;
  issuedAt: Date;
  isTest: boolean;
  /** Numbers repeat between suppliers, so each document says whose it is. */
  supplierNameEn: string;
  supplierNameAr: string;
};

/** Every invoice and credit note the buyer may see on the orders matched, oldest first. */
export async function listBuyerDocuments(buyer: InvoiceBuyer, orders: Prisma.OrderWhereInput = {}): Promise<BuyerDocument[]> {
  const rows = await db.zatcaDocument.findMany({
    where: { ...BUYER_DOCUMENTS, taxInvoice: { order: buyerOrders(buyer, orders) } },
    select: {
      id: true,
      taxInvoiceId: true,
      number: true,
      typeCode: true,
      totalAmount: true,
      issuedAt: true,
      isTest: true,
      model: true,
      taxInvoice: { select: { currency: true } },
    },
    orderBy: [{ issuedAt: "asc" }, { icv: "asc" }],
  });
  return rows.map(({ typeCode, totalAmount, taxInvoice, model, ...row }) => {
    const { seller, print } = model as unknown as StoredModel;
    return {
      ...row,
      kind: typeCode === "388" ? ("INVOICE" as const) : ("CREDIT_NOTE" as const),
      total: totalAmount.toFixed(2),
      currency: taxInvoice.currency,
      supplierNameEn: print?.sellerNameEn ?? seller.name,
      supplierNameAr: seller.name,
    };
  });
}

async function readInvoice(taxInvoiceId: string, scope: InvoiceViewScope): Promise<ReadInvoice> {
  const invoice = await db.taxInvoice.findUnique({ where: { id: taxInvoiceId }, include: viewInclude });
  if (!invoice || issuerOf(invoice) !== issuerKey(scope.supplierKey)) throw invoiceNotFound();
  return invoice;
}

/** The names of the two lines the platform writes itself. */
const FIXED_LINE_NAMES: Record<string, { en: string; ar: string }> = {
  [DELIVERY_LINE_NAME]: { en: "Delivery", ar: "التوصيل" },
  [REFUND_LINE_NAME]: { en: "Refund", ar: "استرداد مبلغ" },
};

const savedLines = (invoice: ReadInvoice) => (invoice.sellerSnapshot as { lines?: InvoiceSnapshotLine[] }).lines ?? [];

function viewLines(lines: ZatcaLine[], totals: ZatcaTotals, saved: InvoiceSnapshotLine[]): InvoiceViewLine[] {
  return lines.map((line, index) => {
    const fixed = FIXED_LINE_NAMES[line.name];
    // The saved line holds the English name and the code the signed one does not.
    const row = saved[index]?.nameAr === line.name ? saved[index] : undefined;
    const money = totals.lines[index]!;
    return {
      nameEn: fixed?.en ?? row?.nameEn ?? null,
      nameAr: fixed?.ar ?? line.name,
      sku: row?.sku ?? null,
      quantity: line.quantity,
      unitPrice: formatAmount(line.unitPrice),
      discount: formatAmount(money.discount),
      taxable: formatAmount(money.net),
      vatRate: String(line.vatRate),
      vatAmount: formatAmount(money.tax),
      total: formatAmount(money.gross),
    };
  });
}

const viewTotals = (totals: ZatcaTotals): InvoiceViewTotals => ({
  beforeDiscount: formatAmount(totals.lineExtension),
  discount: formatAmount(totals.allowance),
  taxable: formatAmount(totals.taxExclusive),
  vat: formatAmount(totals.tax),
  total: formatAmount(totals.payable),
  rounding: formatAmount(totals.rounding),
});

function viewAddress(address: Partial<ZatcaAddress> | InvoiceViewAddress | null | undefined): InvoiceViewAddress | null {
  if (!address) return null;
  return {
    street: address.street || null,
    additionalStreet: address.additionalStreet || null,
    buildingNumber: address.buildingNumber || null,
    plotIdentification: address.plotIdentification || null,
    district: address.district || null,
    city: address.city || null,
    postalZone: address.postalZone || null,
    region: address.region || null,
    countryCode: address.countryCode || null,
  };
}

function viewBuyer(buyer: ZatcaParty | undefined, englishName: string | null): InvoiceViewParty | null {
  if (!buyer) return null;
  const arabic = hasArabic(buyer.name);
  return {
    nameEn: englishName || (arabic ? null : buyer.name) || null,
    nameAr: arabic ? buyer.name : null,
    vatNumber: buyer.vatNumber || null,
    id: buyer.id ?? null,
    address: viewAddress(buyer.address),
    addressEn: null,
  };
}

/** A signed document exactly as it was signed. */
function signedView(invoice: ReadInvoice, document: ReadDocument, profile: ZatcaTaxProfile | null): InvoiceView {
  const model = document.model as unknown as StoredModel;
  const { print, seller } = model;
  const totals = computeTotals(model);
  // ZATCA stamps a cleared invoice with its own QR, and ours must not stand in for it.
  const stamped = document.status === "CLEARED" && !!document.clearedXml;
  return {
    id: invoice.id,
    documentId: document.id,
    kind: document.typeCode === "388" ? "INVOICE" : "CREDIT_NOTE",
    profile: document.profile,
    status: document.status,
    voided: !!(document.response as { voided?: boolean } | null)?.voided,
    locked: true,
    isTest: document.isTest,
    environment: document.unit.environment,
    number: document.number,
    uuid: document.uuid,
    orderId: invoice.orderId,
    orderNumber: invoice.order.orderNumber,
    issueDate: model.issueDate,
    issueTime: model.issueTime,
    supplyDate: model.supplyDate ?? null,
    currency: invoice.currency,
    paymentMeans: model.paymentMeansCode,
    purchaseOrderRef: model.orderReference ?? null,
    notes: model.note ?? null,
    paymentTerms: print ? print.paymentTerms : (invoice.paymentTerms ?? profile?.paymentTerms ?? null),
    bankDetails: print ? print.bankDetails : (profile?.bankDetails ?? null),
    footerNote: print ? print.footerNote : (profile?.footerNote ?? null),
    seller: {
      nameEn: print?.sellerNameEn ?? profile?.legalNameEn ?? null,
      nameAr: seller.name,
      vatNumber: seller.vatNumber,
      id: seller.id,
      address: viewAddress(seller.address),
      addressEn: viewAddress(print?.sellerAddressEn ?? (profile && englishAddress(profile))),
    },
    buyer: viewBuyer(model.buyer, print?.buyerNameEn ?? null),
    thirdParty: !!model.thirdParty,
    reference: model.reference ?? null,
    lines: viewLines(model.lines, totals, savedLines(invoice)),
    totals: viewTotals(totals),
    qr: stamped ? qrFromXml(document.clearedXml!) : document.qrCode,
  };
}

/** A draft as it would be signed now; also a row issued before documents existed. */
function unsignedView(invoice: ReadInvoice, profile: ZatcaTaxProfile | null): InvoiceView {
  const locked = isLocked(invoice);
  const saved = savedLines(invoice);
  // The oldest drafts hold no line amounts, so only their own totals can be shown.
  const delivery = (invoice.sellerSnapshot as { delivery?: InvoiceSnapshotDelivery }).delivery;
  const priced =
    (saved.length > 0 || !!delivery) && saved.every((line) => line.total != null && line.vatAmount != null && line.unitPrice != null);
  let lines: InvoiceViewLine[] = [];
  let totals: InvoiceViewTotals = {
    beforeDiscount: invoice.netAmount.toFixed(2),
    discount: "0.00",
    taxable: invoice.netAmount.toFixed(2),
    vat: invoice.vatAmount.toFixed(2),
    total: invoice.totalAmount.toFixed(2),
    rounding: "0.00",
  };
  if (priced) {
    const body = invoiceLines(invoice);
    const computed = computeTotals(body);
    lines = viewLines(body.lines, computed, saved);
    totals = viewTotals(computed);
  }
  const accepted = invoice.submissionStatus === "REPORTED" || invoice.submissionStatus === "CLEARED";
  return {
    id: invoice.id,
    documentId: null,
    kind: "INVOICE",
    profile: invoice.invoiceType,
    status: !locked ? "DRAFT" : accepted ? (invoice.submissionStatus as "REPORTED" | "CLEARED") : "PENDING",
    locked,
    isTest: false,
    environment: null,
    number: locked ? invoice.invoiceNo : null,
    uuid: locked ? invoice.invoiceUuid : null,
    orderId: invoice.orderId,
    orderNumber: invoice.order.orderNumber,
    issueDate: invoice.issuedAt ? riyadhDateTime(invoice.issuedAt).date : null,
    issueTime: invoice.issuedAt ? riyadhDateTime(invoice.issuedAt).time : null,
    supplyDate: invoice.supplyDate ? riyadhDateTime(invoice.supplyDate).date : null,
    currency: invoice.currency,
    paymentMeans: PAYMENT_MEANS[invoice.order.paymentMethod ?? ""] ?? "1",
    purchaseOrderRef: invoice.purchaseOrderRef,
    notes: invoice.notes,
    paymentTerms: invoice.paymentTerms ?? profile?.paymentTerms ?? null,
    bankDetails: profile?.bankDetails ?? null,
    footerNote: profile?.footerNote ?? null,
    seller: {
      nameEn: profile?.legalNameEn ?? null,
      nameAr: profile?.legalNameAr ?? null,
      vatNumber: profile?.vatNumber ?? null,
      id: profile?.idScheme && profile.idNumber ? { scheme: profile.idScheme, value: profile.idNumber } : null,
      address: profile
        ? viewAddress({ ...englishAddress(profile), street: profile.streetAr, district: profile.districtAr, city: profile.cityAr })
        : null,
      addressEn: viewAddress(profile && englishAddress(profile)),
    },
    buyer: viewBuyer(buyerParty(invoice), buyerEnglishName(invoice)),
    thirdParty: issuerOf(invoice) !== PLATFORM_SUPPLIER_KEY && !!profile?.thirdPartyAcceptedAt,
    reference: null,
    lines,
    totals,
    qr: null,
  };
}

/**
 * What a print page shows. A supplier sees the standing document, else the
 * draft; a buyer sees only a document they may be given. `documentId` picks one
 * of this invoice's documents, such as a credit note.
 */
export async function getInvoiceView(
  taxInvoiceId: string,
  scope: InvoiceViewScope | { buyer: InvoiceBuyer },
  documentId?: string,
): Promise<InvoiceView> {
  if ("buyer" in scope) {
    const found = await readForBuyer(taxInvoiceId, scope.buyer, documentId);
    if (!found?.document) throw invoiceNotFound();
    const profile = await db.zatcaTaxProfile.findUnique({ where: { supplierKey: issuerOf(found.invoice) } });
    return signedView(found.invoice, found.document, profile);
  }
  const invoice = await readInvoice(taxInvoiceId, scope);
  const document = documentId
    ? invoice.zatcaDocuments.find((row) => row.id === documentId)
    : isLocked(invoice)
      ? standingDocument(invoice)
      : null;
  if (documentId && !document) throw invoiceNotFound();
  const profile = await db.zatcaTaxProfile.findUnique({ where: { supplierKey: issuerOf(invoice) } });
  return document ? signedView(invoice, document, profile) : unsignedView(invoice, profile);
}

export type InvoiceDetail = {
  orderId: string;
  orderNumber: string;
  locked: boolean;
  /** Written before supplier keys existed and never signed. */
  legacy: boolean;
  holdReason: string | null;
  cancelled: boolean;
  correctionPending: boolean;
  /** The fields a draft lets the supplier edit. The date is Asia/Riyadh, yyyy-MM-dd. */
  draft: {
    supplyDate: string | null;
    purchaseOrderRef: string | null;
    paymentTerms: string | null;
    notes: string | null;
    buyerDetails: ZatcaParty | null;
  };
  documents: {
    id: string;
    number: string;
    kind: "INVOICE" | "CREDIT_NOTE";
    status: ReadDocument["status"];
    total: string;
    issuedAt: Date;
    isTest: boolean;
    /** There is XML to download: a cleared document only with ZATCA's cleared copy, which the sandbox never returns. */
    hasXml: boolean;
    /** Set aside with a rejected invoice, never refused by ZATCA itself. */
    voided: boolean;
    errors: { code: string; message: string }[];
  }[];
  /** A refund on this invoice still has no credit note; the system makes that one. */
  refundOwed: boolean;
  /**
   * The order was cancelled or refunded, part of the invoice is still not credited and no note is on
   * its way: the supplier can have the system make the note as themselves.
   */
  cancellationOwed: boolean;
  /** False whenever a note made by hand could credit what the system credits itself. */
  canCreditByHand: boolean;
  /** What the standing invoice has left to credit. */
  remaining: string | null;
};

const OPEN_RETURNS = ["REQUESTED", "APPROVED", "IN_TRANSIT", "RECEIVED"] as const;

export async function getInvoiceDetail(taxInvoiceId: string, scope: InvoiceViewScope): Promise<InvoiceDetail> {
  const invoice = await readInvoice(taxInvoiceId, scope);
  const locked = isLocked(invoice);
  const standing = locked ? standingDocument(invoice) : null;
  const cancelled = isCancelled(invoice.order.status);
  const live = standing
    ? invoice.zatcaDocuments.filter((document) => document.originalDocumentId === standing.id && document.status !== "REJECTED")
    : [];
  const remaining = standing
    ? toHalalas(standing.totalAmount) - live.reduce((sum, document) => sum + toHalalas(document.totalAmount), 0)
    : null;
  const owed = !!standing && !cancelled && (await refundOwed(db, invoice, live));
  const openReturns =
    !!standing &&
    !cancelled &&
    (await db.returnRequest.count({
      where: {
        orderId: invoice.orderId,
        status: { in: [...OPEN_RETURNS] },
        ...(invoice.sellerId ? { sellerId: invoice.sellerId } : {}),
      },
    })) > 0;

  return {
    orderId: invoice.orderId,
    orderNumber: invoice.order.orderNumber,
    locked,
    legacy: !invoice.supplierKey && !invoice.zatcaDocuments.length,
    holdReason: invoice.holdReason,
    cancelled,
    correctionPending: correctionPending(invoice),
    draft: {
      supplyDate: invoice.supplyDate ? riyadhDateTime(invoice.supplyDate).date : null,
      purchaseOrderRef: invoice.purchaseOrderRef,
      paymentTerms: invoice.paymentTerms,
      notes: invoice.notes,
      buyerDetails: invoice.buyerDetails as ZatcaParty | null,
    },
    documents: [...invoice.zatcaDocuments]
      .sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || a.icv - b.icv)
      .map((document) => {
        const response = document.response as { voided?: boolean; errors?: { code: string; message: string }[] } | null;
        return {
          id: document.id,
          number: document.number,
          kind: document.typeCode === "388" ? ("INVOICE" as const) : ("CREDIT_NOTE" as const),
          status: document.status,
          total: document.totalAmount.toFixed(2),
          issuedAt: document.issuedAt,
          isTest: document.isTest,
          hasXml: document.status === "REPORTED" || (document.status === "CLEARED" && !!document.clearedXml),
          voided: !!response?.voided,
          errors: response?.errors ?? [],
        };
      }),
    refundOwed: owed,
    cancellationOwed:
      cancelled && !!remaining && remaining > 0 && !live.some((d) => d.status === "PENDING" || d.status === "SUBMITTING"),
    canCreditByHand: !!remaining && remaining > 0 && !cancelled && !owed && !openReturns,
    remaining: remaining === null ? null : formatAmount(remaining),
  };
}
